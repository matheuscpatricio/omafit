/* eslint-env node */
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
process.env.OMAFIT_EDGE_SECRET = "hash-secret-test";

const calls = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), method: init.method || "GET" });
  if (String(url).includes("/rest/v1/shoppers?")) {
    return new Response(JSON.stringify([{ id: "11111111-1111-4111-8111-111111111111" }]), { status: 200 });
  }
  if (String(url).includes("/rest/v1/shopper_shop_profiles?") && (init.method || "GET") === "GET") {
    return new Response(JSON.stringify([]), { status: 200 });
  }
  return new Response(JSON.stringify([]), { status: 200 });
};

const { deleteCustomerData, deleteShopData } = await import("../app/privacy-erasure.server.js");

await deleteCustomerData("loja.myshopify.com", {
  email: "pessoa@example.com",
  phone: "+5511999999999",
  id: "55",
});

const deleted = calls.filter((call) => call.method === "DELETE").map((call) => call.url);
for (const table of [
  "shopper_sessions",
  "shopper_devices",
  "shopper_consents",
  "shopper_shop_profiles",
  "abandoned_tryons",
  "reengagement_sends",
  "reengagement_unsubscribes",
]) {
  assert.equal(deleted.some((url) => url.includes(`/rest/v1/${table}?`)), true, table);
}
assert.equal(deleted.some((url) => url.includes("shop_domain=eq.loja.myshopify.com")), true);

calls.length = 0;
await deleteShopData("loja.myshopify.com");
const shopDeletes = calls.filter((call) => call.method === "DELETE").map((call) => call.url);
assert.equal(shopDeletes.some((url) => url.includes("/rest/v1/abandoned_tryons?")), true);
assert.equal(shopDeletes.some((url) => url.includes("/rest/v1/shopper_shop_profiles?")), true);

console.log("privacy-erasure.test.mjs: OK");
