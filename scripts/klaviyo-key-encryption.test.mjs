
/* eslint-env node */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { decryptPiiNode, encryptPiiNode } from "../app/reengagement-crypto.server.js";

const key = crypto.randomBytes(32).toString("base64");
process.env.OMAFIT_PII_ENCRYPTION_KEY = key;
process.env.SUPABASE_URL = "https://mock.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";

const secret = "pk_test_private_key_1234";
const encrypted = encryptPiiNode(secret);
assert.equal(encrypted.split(":").length, 3);
assert.ok(encrypted.startsWith("enc:v1:"));
assert.equal(decryptPiiNode(encrypted), secret);
assert.notEqual(encrypted, secret);

const {
  getKlaviyoAdminState,
  saveKlaviyoSettings,
  testStoredOrNewKlaviyo,
} = await import("../app/shop-klaviyo.server.js");

const connections = new Map();
const writes = [];
const klaviyoAuth = [];

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const body = init.body ? JSON.parse(init.body) : undefined;
  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  if (url.origin === "https://a.klaviyo.com") {
    klaviyoAuth.push(init.headers?.Authorization || "");
    if (url.pathname === "/api/accounts/") {
      return json({ data: [{ attributes: { contact_information: { organization_name: "Loja" } } }] });
    }
    return json({ data: {} });
  }
  if (url.origin !== "https://mock.supabase.local") throw new Error("unexpected " + url.origin);
  const shop = String(url.searchParams.get("shop_domain") || "").replace(/^eq\./, "");
  if (url.pathname === "/rest/v1/shop_klaviyo_connections") {
    if (init.method === "POST") {
      writes.push(body);
      connections.set(body.shop_domain, body);
      return new Response(null, { status: 204 });
    }
    return json(connections.has(shop) ? [connections.get(shop)] : []);
  }
  if (url.pathname === "/rest/v1/widget_email_leads") return json([]);
  throw new Error("unexpected path " + url.pathname);
};

const saved = await saveKlaviyoSettings("loja.myshopify.com", {
  apiKey: secret,
  listId: "ABC123",
  enabled: true,
});
assert.equal(saved.ok, true);
const stored = connections.get("loja.myshopify.com").private_api_key;
assert.ok(String(stored).startsWith("enc:v1:"));
assert.equal(String(stored).split(":").length, 3);
assert.equal(decryptPiiNode(stored), secret);
assert.equal(JSON.stringify(saved).includes(secret), false);
assert.equal(JSON.stringify(writes).includes(secret), false);

const state = await getKlaviyoAdminState("loja.myshopify.com");
assert.equal(state.settings.keyLast4, "1234");
assert.equal(JSON.stringify(state).includes(secret), false);
assert.equal(JSON.stringify(state).includes(stored), false);
assert.equal("private_api_key" in state.settings, false);

klaviyoAuth.length = 0;
const tested = await testStoredOrNewKlaviyo("loja.myshopify.com", { apiKey: "", listId: "ABC123" });
assert.equal(tested.ok, true);
assert.equal(klaviyoAuth[0], "Klaviyo-API-Key " + secret);

const previous = stored;
const again = await saveKlaviyoSettings("loja.myshopify.com", {
  apiKey: "",
  listId: "ABC123",
  enabled: false,
});
assert.equal(again.ok, true);
assert.equal(connections.get("loja.myshopify.com").private_api_key, previous);

const sql = fs.readFileSync(
  new URL("../supabase/migrations/20261231130000_shop_klaviyo_connections.sql", import.meta.url),
  "utf8",
);
assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.shop_klaviyo_connections/);
assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.widget_email_leads/);
assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
assert.match(sql, /REVOKE ALL ON TABLE public\.shop_klaviyo_connections FROM PUBLIC, anon, authenticated/);
assert.match(sql, /REVOKE ALL ON TABLE public\.widget_email_leads FROM PUBLIC, anon, authenticated/);
assert.match(sql, /GRANT ALL ON TABLE public\.shop_klaviyo_connections TO service_role/);
assert.doesNotMatch(sql, /TO anon/);

console.log("klaviyo key encryption ok");
