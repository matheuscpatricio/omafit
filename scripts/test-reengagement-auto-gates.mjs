import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import process from "node:process";
import {
  saveReengagementSettings,
  runAutoWhatsappReengagement,
  parseAutoAllowlist,
  isPhoneAllowedByAutoAllowlist,
} from "../app/reengagement.server.js";
import { handleAutoDispatchRequest } from "../app/reengagement-dispatch.server.js";

const TEST_PII_KEY = crypto.randomBytes(32);
process.env.SUPABASE_URL = "https://mock.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
process.env.OMAFIT_PII_ENCRYPTION_KEY = TEST_PII_KEY.toString("base64");
process.env.PII_ENCRYPTION_KEY_B64 = TEST_PII_KEY.toString("base64");
process.env.WHATSAPP_PII_ENCRYPTION_KEY_B64 = TEST_PII_KEY.toString("base64");

function encryptPii(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", TEST_PII_KEY, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${Buffer.concat([iv, enc, tag]).toString("base64")}`;
}

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createMockEnv({
  settingsRows = [],
  abandonedRows = [],
  shopper = null,
  consents = [],
  unsubscribes = [],
  profiles = [],
  priorSends = [],
  claimConflict = false,
  metaOk = true,
} = {}) {
  const calls = {
    meta: [],
    claims: [],
    patches: [],
    settingsUpserts: [],
  };

  const fetchImpl = async (urlStr, opts = {}) => {
    const url = String(urlStr);
    const method = String(opts.method || "GET").toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : null;

    if (url.includes("graph.facebook.com")) {
      calls.meta.push({ url, method, body });
      if (!metaOk) {
        return jsonResp({ error: { message: "Meta send error", code: 131030 } }, 400);
      }
      return jsonResp({ messages: [{ id: "wamid.mock.123" }] }, 200);
    }

    if (url.includes("/rest/v1/reengagement_settings")) {
      if (method === "POST") {
        calls.settingsUpserts.push({ url, body });
        return jsonResp([body], 201);
      }
      return jsonResp(settingsRows, 200);
    }

    if (url.includes("/rest/v1/shop_whatsapp_connections")) {
      return jsonResp([
        {
          id: "conn-1",
          store_platform: "shopify",
          store_key: "loja.myshopify.com",
          phone_number_id: "123456789",
          waba_id: "waba-1",
          display_phone: "+1 555-0000",
          access_token: encryptPii("meta-access-token-secret"),
          connected_at: "2026-12-27T05:00:00Z",
        },
      ]);
    }

    if (url.includes("/rest/v1/whatsapp_templates")) {
      return jsonResp([
        {
          name: "omafit_tryon_recovery_v1",
          language: "pt_BR",
          status: "APPROVED",
          synced_at: "2026-12-28T04:00:00Z",
        },
      ]);
    }

    if (url.includes("/rest/v1/abandoned_tryons")) {
      return jsonResp(abandonedRows);
    }

    if (url.includes("/rest/v1/shoppers")) {
      return jsonResp(shopper ? [shopper] : []);
    }

    if (url.includes("/rest/v1/shopper_consents")) {
      return jsonResp(consents);
    }

    if (url.includes("/rest/v1/reengagement_unsubscribes")) {
      return jsonResp(unsubscribes);
    }

    if (url.includes("/rest/v1/shopper_shop_profiles")) {
      return jsonResp(profiles);
    }

    if (url.includes("/rest/v1/reengagement_sends")) {
      if (method === "GET") {
        return jsonResp(priorSends);
      }
      if (method === "POST") {
        calls.claims.push(body);
        if (claimConflict) {
          return jsonResp({ code: "23505", message: "duplicate key value violates unique constraint" }, 409);
        }
        return jsonResp([{ ...body, id: "claim-uuid-1" }], 201);
      }
      if (method === "PATCH") {
        calls.patches.push({ url, body });
        return jsonResp([{ id: "claim-uuid-1", ...body }], 200);
      }
    }

    return jsonResp([], 200);
  };

  return { fetchImpl, calls };
}

const BASE_ABANDONED = {
  id: "ab-1",
  shop_domain: "loja.myshopify.com",
  shopper_id: "shopper-1",
  status: "abandoned",
  phone_masked: "+55 ** ****-1471",
  contact_phone_hash: "hash-phone-1",
  product_title: "Jaqueta Jeans",
  product_handle: "jaqueta-jeans",
  product_url: "https://loja.myshopify.com/products/jaqueta-jeans",
  recommended_size: "M",
  tryon_at: "2026-12-30T10:00:00Z",
};

const BASE_SHOPPER = {
  id: "shopper-1",
  email: "cliente@example.com",
  phone_e164_encrypted: encryptPii("+5571999991471"),
  phone_masked: "+55 ** ****-1471",
};

const GRANTED_CONSENT = [
  {
    shopper_id: "shopper-1",
    scope: "merchant_reengagement_whatsapp",
    status: "granted",
    shop_domain: "loja.myshopify.com",
    created_at: "2026-12-24T21:12:44Z",
  },
];

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

await test("saveReengagementSettings upserts on shop_domain and defaults enabled=true when whatsappAutoEnabled=true", async () => {
  const { fetchImpl, calls } = createMockEnv();
  const res = await saveReengagementSettings(
    "loja.myshopify.com",
    { whatsappAutoEnabled: true, abandonmentWindowMinutes: 15 },
    { fetchImpl },
  );
  assert.equal(res.ok, true);
  assert.equal(calls.settingsUpserts.length, 1);
  assert.ok(calls.settingsUpserts[0].url.includes("on_conflict=shop_domain"));
  assert.equal(calls.settingsUpserts[0].body.enabled, true);
  assert.equal(calls.settingsUpserts[0].body.whatsapp_auto_enabled, true);
  assert.equal(calls.settingsUpserts[0].body.abandonment_window_minutes, 15);
  assert.equal(calls.settingsUpserts[0].body.abandonment_window_hours, 1);
});

await test("shop gate: requires BOTH enabled=true AND whatsapp_auto_enabled=true", async () => {
  for (const row of [
    { shop_domain: "loja.myshopify.com", enabled: false, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 },
    { shop_domain: "loja.myshopify.com", enabled: true, whatsapp_auto_enabled: false, abandonment_window_minutes: 60 },
  ]) {
    const { fetchImpl, calls } = createMockEnv({
      settingsRows: [row],
      abandonedRows: [BASE_ABANDONED],
      shopper: BASE_SHOPPER,
      consents: GRANTED_CONSENT,
    });
    const res = await runAutoWhatsappReengagement({
      shopDomain: "loja.myshopify.com",
      skipSync: true,
      fetchImpl,
    });
    assert.equal(res.ok, true);
    assert.equal(res.shopsChecked, 0);
    assert.equal(res.sent, 0);
    assert.equal(calls.meta.length, 0);
  }
});

await test("consent & opt-out gate: skips missing/revoked consent and shopper_shop_profiles WhatsApp opt-out", async () => {
  const settingsRows = [{ shop_domain: "loja.myshopify.com", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 }];

  // 1. Revoked consent
  {
    const { fetchImpl, calls } = createMockEnv({
      settingsRows,
      abandonedRows: [BASE_ABANDONED],
      shopper: BASE_SHOPPER,
      consents: [
        ...GRANTED_CONSENT,
        { shopper_id: "shopper-1", scope: "merchant_reengagement_whatsapp", status: "revoked", shop_domain: "loja.myshopify.com", created_at: "2026-12-25T10:00:00Z" },
      ],
    });
    const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
    assert.equal(res.sent, 0);
    assert.equal(res.skipped, 1);
    assert.equal(calls.meta.length, 0);
  }

  // 2. Profile-level WhatsApp opt-out (marketing_whatsapp_revoked_at set by whatsapp-opt-out)
  {
    const { fetchImpl, calls } = createMockEnv({
      settingsRows,
      abandonedRows: [BASE_ABANDONED],
      shopper: BASE_SHOPPER,
      consents: GRANTED_CONSENT,
      profiles: [{ id: "prof-1", marketing_whatsapp_revoked_at: "2026-12-29T12:00:00Z", consent_revoked_at: null }],
    });
    const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
    assert.equal(res.sent, 0);
    assert.equal(res.skipped, 1);
    assert.equal(calls.meta.length, 0);
  }
});

await test("idempotency gate: skips when prior manual send exists for abandoned_tryon_id", async () => {
  const { fetchImpl, calls } = createMockEnv({
    settingsRows: [{ shop_domain: "loja.myshopify.com", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 }],
    abandonedRows: [BASE_ABANDONED],
    shopper: BASE_SHOPPER,
    consents: GRANTED_CONSENT,
    priorSends: [{ id: "send-1", abandoned_tryon_id: "ab-1", channel: "whatsapp", mode: "manual", status: "sent", sent_at: "2026-12-28T10:24:26Z" }],
  });
  const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
  assert.equal(res.sent, 0);
  assert.equal(res.skipped, 1);
  assert.equal(calls.claims.length, 0);
  assert.equal(calls.meta.length, 0);
});

await test("atomic claim gate: 409/23505 on pending insert skips without calling Meta; success claims pending then patches sent", async () => {
  const settingsRows = [{ shop_domain: "loja.myshopify.com", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 }];

  // Concurrent conflict
  {
    const { fetchImpl, calls } = createMockEnv({
      settingsRows,
      abandonedRows: [BASE_ABANDONED],
      shopper: BASE_SHOPPER,
      consents: GRANTED_CONSENT,
      claimConflict: true,
    });
    const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
    assert.equal(res.sent, 0);
    assert.equal(res.skipped, 1);
    assert.equal(calls.claims.length, 1);
    assert.equal(calls.claims[0].status, "pending");
    assert.equal(calls.meta.length, 0);
  }

  // Happy path
  {
    const { fetchImpl, calls } = createMockEnv({
      settingsRows,
      abandonedRows: [BASE_ABANDONED],
      shopper: BASE_SHOPPER,
      consents: GRANTED_CONSENT,
    });
    const res = await runAutoWhatsappReengagement({ skipSync: true, fetchImpl });
    assert.equal(res.sent, 1);
    assert.equal(calls.claims.length, 1);
    assert.equal(calls.claims[0].status, "pending");
    assert.equal(calls.meta.length, 1);
    assert.equal(calls.patches.length, 1);
    assert.equal(calls.patches[0].body.status, "sent");
    assert.equal(calls.patches[0].body.provider_message_id, "wamid.mock.123");
  }
});

await test("allowlist gate: sends only to allowlisted E.164 numbers and skips others", async () => {
  assert.equal(isPhoneAllowedByAutoAllowlist("+5571999991471", parseAutoAllowlist("+5571999991471, +5511999990000")), true);
  assert.equal(isPhoneAllowedByAutoAllowlist("+5571999990000", parseAutoAllowlist("+5571999991471")), false);

  const settingsRows = [{ shop_domain: "loja.myshopify.com", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 }];
  {
    const { fetchImpl, calls } = createMockEnv({
      settingsRows,
      abandonedRows: [BASE_ABANDONED],
      shopper: BASE_SHOPPER,
      consents: GRANTED_CONSENT,
    });
    const res = await runAutoWhatsappReengagement({
      skipSync: true,
      allowlist: "+5511999990000",
      fetchImpl,
    });
    assert.equal(res.sent, 0);
    assert.equal(res.skipped, 1);
    assert.equal(calls.claims.length, 0);
    assert.equal(calls.meta.length, 0);
  }

  {
    const { fetchImpl, calls } = createMockEnv({
      settingsRows,
      abandonedRows: [BASE_ABANDONED],
      shopper: BASE_SHOPPER,
      consents: GRANTED_CONSENT,
    });
    const res = await runAutoWhatsappReengagement({
      skipSync: true,
      allowlist: "+5571999991471",
      fetchImpl,
    });
    assert.equal(res.sent, 1);
    assert.equal(calls.meta.length, 1);
  }
});

await test("dryRun returns candidates without claiming or calling Meta", async () => {
  const { fetchImpl, calls } = createMockEnv({
    settingsRows: [{ shop_domain: "loja.myshopify.com", enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60 }],
    abandonedRows: [BASE_ABANDONED],
    shopper: BASE_SHOPPER,
    consents: GRANTED_CONSENT,
  });
  const res = await runAutoWhatsappReengagement({
    skipSync: true,
    dryRun: true,
    fetchImpl,
  });
  assert.equal(res.ok, true);
  assert.equal(res.dryRun, true);
  assert.equal(res.sent, 0);
  assert.equal(res.wouldSend, 1);
  assert.equal(res.candidates.length, 1);
  assert.equal(res.candidates[0].abandonedTryonId, "ab-1");
  assert.equal(calls.claims.length, 0);
  assert.equal(calls.meta.length, 0);
});

await test("auto-dispatch route verifies OMAFIT_REENGAGEMENT_CRON_SECRET via X-Omafit-Cron-Secret and supports ?dry_run=1", async () => {
  process.env.OMAFIT_REENGAGEMENT_CRON_SECRET = "super-secret-cron-token";
  const badReq = new Request("https://omafit-production.up.railway.app/api/reengagement/auto-dispatch?dry_run=1", {
    method: "POST",
    headers: { "X-Omafit-Cron-Secret": "wrong-secret" },
    body: "{}",
  });
  const badRes = await handleAutoDispatchRequest(badReq);
  assert.equal(badRes.status, 401);

  const origFetch = global.fetch;
  global.fetch = async () => jsonResp([], 200);
  try {
    const okReq = new Request("https://omafit-production.up.railway.app/api/reengagement/auto-dispatch?dry_run=1", {
      method: "POST",
      headers: { "X-Omafit-Cron-Secret": "super-secret-cron-token" },
      body: "{}",
    });
    const okRes = await handleAutoDispatchRequest(okReq);
    assert.equal(okRes.status, 200);
    const json = await okRes.json();
    assert.equal(json.ok, true);
    assert.equal(json.dryRun, true);
    assert.deepEqual(json.candidates, []);
  } finally {
    global.fetch = origFetch;
  }
});

console.log(`\nAll ${passed} reengagement auto-gate tests passed.`);
