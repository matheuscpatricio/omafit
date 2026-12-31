import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import process from "node:process";
import {
  saveReengagementSettings,
  sendManualReengagement,
  runAutoWhatsappReengagement,
  parseAutoAllowlist,
  isPhoneAllowedByAutoAllowlist,
} from "../app/reengagement.server.js";
import { handleAutoDispatchRequest } from "../app/reengagement-dispatch.server.js";
import { readFileSync } from "node:fs";
import {
  normalizeShopDomain,
  isShopifyShopDomain,
  deriveLatestConsentStatus,
} from "../app/reengagement-utils.js";

const eq = assert.deepEqual;

const TEST_PII_KEY = crypto.randomBytes(32);
process.env.SUPABASE_URL = "https://mock.supabase.local";
process.env.SUPABASE_SERVICE_ROLE_KEY = "mock-service-role-key";
process.env.OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST = "+5571999991471";
delete process.env.OMAFIT_REENGAGEMENT_AUTO_OPEN;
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


const LISTED = "+15550000001";
const UNLISTED = "+15550000002";
const NO_CONSENT = "+15550000003";

async function withGateEnv(values, fn) {
  const saved = new Map();
  for (const key of [
    "OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST",
    "OMAFIT_REENGAGEMENT_AUTO_OPEN",
    "OMAFIT_REENGAGEMENT_CRON_SECRET",
    "OMAFIT_WHATSAPP_PROXY_SECRET",
  ]) saved.set(key, process.env[key]);
  const originalInfo = console.info;
  const logs = [];
  console.info = (...args) => logs.push(args);
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await fn(logs);
  } finally {
    console.info = originalInfo;
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function multiCandidateEnv() {
  const phones = [LISTED, UNLISTED, NO_CONSENT];
  const abandoned = phones.map((_, i) => ({
    ...BASE_ABANDONED,
    id: "multi-ab-" + i,
    shopper_id: "multi-shopper-" + i,
  }));
  const shoppers = phones.map((phone, i) => ({
    ...BASE_SHOPPER,
    id: "multi-shopper-" + i,
    email: "candidate" + i + "@example.com",
    phone_e164_encrypted: encryptPii(phone),
  }));
  const consents = phones.slice(0, 2).map((_, i) => ({
    ...GRANTED_CONSENT[0],
    shopper_id: "multi-shopper-" + i,
  }));
  const mock = createMockEnv({
    settingsRows: [{
      shop_domain: BASE_ABANDONED.shop_domain,
      enabled: true,
      whatsapp_auto_enabled: true,
      abandonment_window_minutes: 60,
    }],
    abandonedRows: abandoned,
    consents,
  });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(String(url));
    if (u.pathname === "/rest/v1/abandoned_tryons" && u.searchParams.has("id")) {
      const id = u.searchParams.get("id").slice(3);
      return jsonResp(abandoned.filter((row) => row.id === id));
    }
    if (u.pathname === "/rest/v1/shoppers") {
      const id = u.searchParams.get("id").slice(3);
      return jsonResp(shoppers.filter((row) => row.id === id));
    }
    if (u.pathname === "/rest/v1/shopper_consents") {
      const id = u.searchParams.get("shopper_id").slice(3);
      return jsonResp(consents.filter((row) => row.shopper_id === id));
    }
    return mock.fetchImpl(url, opts);
  };
  return { fetchImpl, calls: mock.calls };
}

async function checkDispatchMode({ allowlist, open, mode, expected }) {
  await withGateEnv({
    OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST: allowlist,
    OMAFIT_REENGAGEMENT_AUTO_OPEN: open,
  }, async (logs) => {
    const nowMs = Date.parse("2026-12-31T10:00:00Z");
    const dry = multiCandidateEnv();
    const dryRes = await runAutoWhatsappReengagement({
      skipSync: true, dryRun: true, nowMs, fetchImpl: dry.fetchImpl,
    });
    eq(dryRes.ok, true);
    eq(dryRes.allowlistMode, mode);
    eq(dryRes.wouldSend, expected.length);
    eq(dry.calls.claims.length, 0);
    eq(dry.calls.meta.length, 0);
    const emptyDry = await runAutoWhatsappReengagement({
      skipSync: true, dryRun: true, nowMs, fetchImpl: createMockEnv().fetchImpl,
    });
    eq(emptyDry.allowlistMode, mode);

    const live = multiCandidateEnv();
    const res = await runAutoWhatsappReengagement({
      skipSync: true, nowMs, fetchImpl: live.fetchImpl,
    });
    eq(res.ok, true);
    eq(res.allowlistMode, mode);
    eq(res.sent, expected.length);
    eq(live.calls.meta.map((call) => call.body.to), expected.map((phone) => phone.slice(1)));
    eq(live.calls.claims.length, expected.length);
    if (mode === "closed") {
      eq(res.skipped, 3);
      const closedLogs = logs.filter((args) => args[1]?.reason === "allowlist_empty_closed");
      eq(closedLogs.length, 6);
      const direct = multiCandidateEnv();
      const skipped = await sendManualReengagement({
        shopDomain: BASE_ABANDONED.shop_domain,
        abandonedTryonId: "multi-ab-0",
        channel: "whatsapp",
        deliveryMode: "meta",
        mode: "auto",
        fetchImpl: direct.fetchImpl,
      });
      eq(skipped.error, "allowlist_empty_closed");
      eq(skipped.skipped, true);
      eq(direct.calls.claims.length, 0);
      eq(direct.calls.meta.length, 0);
    }
  });
}

await test("fail-closed: empty, unset, or invalid allowlist sends nothing", async () => {
  eq(isPhoneAllowedByAutoAllowlist(LISTED, parseAutoAllowlist("")), false);
  for (const allowlist of [undefined, "", "   ", " , ; ", "invalid"]) {
    await checkDispatchMode({ allowlist, open: undefined, mode: "closed", expected: [] });
  }
});

await test("allowlist set: sends only to listed numbers", async () => {
  await checkDispatchMode({
    allowlist: LISTED, open: undefined, mode: "allowlist", expected: [LISTED],
  });
  await checkDispatchMode({
    allowlist: LISTED, open: "false", mode: "allowlist", expected: [LISTED],
  });
});

await test("OPEN=true: sends to all eligible shoppers and preserves consent checks", async () => {
  for (const open of ["true", "TRUE", "True"]) {
    for (const allowlist of [undefined, LISTED]) {
      await checkDispatchMode({
        allowlist, open, mode: "open", expected: [LISTED, UNLISTED],
      });
    }
  }
});

await test("OPEN=false or garbage with no allowlist remains closed", async () => {
  for (const open of ["false", "", "1", "yes", "on", "garbage", " true", "true "]) {
    await checkDispatchMode({ allowlist: undefined, open, mode: "closed", expected: [] });
  }
});

await test("auto-dispatch rejects requests when cron and fallback secrets are not configured", async () => {
  const missing = [undefined, "", "   "];
  for (const primary of missing) {
    for (const fallback of missing) {
      await withGateEnv({
        OMAFIT_REENGAGEMENT_CRON_SECRET: primary,
        OMAFIT_WHATSAPP_PROXY_SECRET: fallback,
        OMAFIT_REENGAGEMENT_AUTO_OPEN: "true",
      }, async () => {
        const live = multiCandidateEnv();
        const originalFetch = global.fetch;
        let fetchCalls = 0;
        global.fetch = async (url, opts) => {
          fetchCalls += 1;
          return live.fetchImpl(url, opts);
        };
        try {
          for (const dry of [false, true]) {
            for (const headers of [
              {},
              { "X-Omafit-Cron-Secret": "" },
              { "X-Omafit-Cron-Secret": "anything" },
              { Authorization: "Bearer anything" },
            ]) {
              let runnerCalls = 0;
              const response = await callRoute({ dry, headers, onRun: () => { runnerCalls += 1; } });
              eq(response.status, 503);
              eq(response.body.error, "cron_secret_not_configured");
              eq(runnerCalls, 0);
            }
            const defaultResponse = await callDefaultRoute(dry);
            eq(defaultResponse.status, 503);
            eq(defaultResponse.body.error, "cron_secret_not_configured");
          }
          eq(fetchCalls, 0);
          eq(live.calls.meta.length, 0);
          eq(live.calls.claims.length, 0);
        } finally {
          global.fetch = originalFetch;
        }
      });
    }
  }
});

await test("auto-dispatch accepts configured primary or fallback secret and rejects invalid credentials", async () => {
  const configs = [
    { primary: "primary-secret", fallback: undefined },
    { primary: "primary-secret", fallback: "fallback-secret" },
    { primary: undefined, fallback: "fallback-secret" },
    { primary: "", fallback: "fallback-secret" },
    { primary: "   ", fallback: "fallback-secret" },
  ];
  for (const config of configs) {
    await withGateEnv({
      OMAFIT_REENGAGEMENT_CRON_SECRET: config.primary,
      OMAFIT_WHATSAPP_PROXY_SECRET: config.fallback,
    }, async () => {
      const secret = (config.primary || "").trim() || config.fallback;
      for (const headers of [
        { "X-Omafit-Cron-Secret": secret },
        { Authorization: "Bearer " + secret },
      ]) {
        let runs = 0;
        const response = await callRoute({ dry: true, headers, onRun: () => { runs += 1; } });
        eq(response.status, 200);
        eq(runs, 1);
      }
      for (const headers of [{}, { "X-Omafit-Cron-Secret": "wrong" }, { "X-Omafit-Cron-Secret": "x".repeat(secret.length) }]) {
        let runs = 0;
        const response = await callRoute({ dry: false, headers, onRun: () => { runs += 1; } });
        eq(response.status, 401);
        eq(runs, 0);
      }
    });
  }
});



function gateRequest(dry, headers) {
  return new Request(
    "https://example.com/api/reengagement/auto-dispatch" + (dry ? "?dry_run=1" : ""),
    { method: "POST", headers, body: "{}" },
  );
}

async function callRoute({ dry, headers, onRun }) {
  const response = await handleAutoDispatchRequest(gateRequest(dry, headers), {
    runner: async () => { onRun(); return { ok: true }; },
  });
  return { status: response.status, body: await response.json() };
}

async function callDefaultRoute(dry) {
  const route = readFileSync(new URL("../app/routes/api.reengagement.auto-dispatch.jsx", import.meta.url), "utf8");
  assert.match(route, /return handleAutoDispatchRequest[(]request[)];/);
  const response = await handleAutoDispatchRequest(gateRequest(dry, {}));
  return { status: response.status, body: await response.json() };
}


await test("normalizeShopDomain preserves Nuvemshop store IDs and existing Shopify normalization", async () => {
  assert.equal(normalizeShopDomain("nuvemshop/6994912"), "nuvemshop/6994912");
  assert.equal(normalizeShopDomain(" NUVEMSHOP/6994912/products/x "), "nuvemshop/6994912");
  assert.equal(normalizeShopDomain("https://nuvemshop/6994912"), "nuvemshop/6994912");
  assert.equal(normalizeShopDomain("nuvemshop/"), "nuvemshop");
  assert.equal(normalizeShopDomain("https://LOJA.myshopify.com/products/x"), "loja.myshopify.com");
  assert.equal(normalizeShopDomain(null), "");
  assert.equal(isShopifyShopDomain("loja.myshopify.com"), true);
  for (const value of [
    "nuvemshop/6994912", "nuvemshop", "myshopify.com", ".myshopify.com",
    "loja.myshopify.com.evil.com", "evil.com/loja.myshopify.com", "loja.example.com", "", null,
  ]) {
    assert.equal(isShopifyShopDomain(value), false, String(value));
  }
  assert.equal(deriveLatestConsentStatus(
    [{ shopper_id: "s1", scope: "merchant_reengagement_whatsapp", status: "granted", shop_domain: "nuvemshop/1", created_at: "2026-12-30T00:00:00Z" }],
    "s1", "merchant_reengagement_whatsapp", "nuvemshop/2",
  ), false);
});

await test("Shopify auto-dispatch only considers myshopify.com stores", async () => {
  const excluded = [
    "nuvemshop/6994912",
    "nuvemshop/123",
    "nuvemshop",
    "wix/site-1",
    "loja.example.com",
    "evil.myshopify.com.example.com",
  ];
  const settings = (shop_domain) => ({
    shop_domain, enabled: true, whatsapp_auto_enabled: true, abandonment_window_minutes: 60,
  });

  await withGateEnv({
    OMAFIT_REENGAGEMENT_AUTO_ALLOWLIST: "+5571999991471",
    OMAFIT_REENGAGEMENT_AUTO_OPEN: undefined,
  }, async () => {
    for (const dryRun of [true, false]) {
      const mock = createMockEnv({
        settingsRows: [...excluded, "loja.myshopify.com"].map(settings),
        abandonedRows: [BASE_ABANDONED],
        shopper: BASE_SHOPPER,
        consents: GRANTED_CONSENT,
      });
      const requests = [];
      const fetchImpl = async (url, opts = {}) => {
        requests.push(new URL(String(url)));
        // Return every settings row to verify the code-level filter as well.
        return mock.fetchImpl(url, opts);
      };
      const res = await runAutoWhatsappReengagement({
        skipSync: true,
        dryRun,
        nowMs: Date.parse("2026-12-31T10:00:00Z"),
        fetchImpl,
      });
      assert.equal(res.ok, true);
      assert.equal(res.shopsChecked, 1);
      assert.equal(res.attempted, 1);
      assert.equal(res.skipped, 0);
      assert.equal(res.wouldSend, dryRun ? 1 : 0);
      assert.equal(res.sent, dryRun ? 0 : 1);
      assert.equal(mock.calls.meta.length, dryRun ? 0 : 1);

      const query = requests.find((u) => u.pathname === "/rest/v1/reengagement_settings");
      assert.ok(query.searchParams.getAll("shop_domain").includes("like.*.myshopify.com"));
      assert.equal(query.searchParams.get("enabled"), "eq.true");
      assert.equal(query.searchParams.get("whatsapp_auto_enabled"), "eq.true");
      const connections = requests.filter((u) => u.pathname === "/rest/v1/shop_whatsapp_connections");
      assert.ok(connections.length > 0);
      for (const u of connections) {
        assert.ok(u.search.includes("loja.myshopify.com"), u.search);
      }
      for (const claim of mock.calls.claims) {
        assert.equal(claim.shop_domain, "loja.myshopify.com");
      }
    }

    const mock = createMockEnv({
      settingsRows: [settings("nuvemshop/6994912")],
      abandonedRows: [BASE_ABANDONED],
      shopper: BASE_SHOPPER,
      consents: GRANTED_CONSENT,
    });
    const requests = [];
    const res = await runAutoWhatsappReengagement({
      shopDomain: "nuvemshop/6994912",
      skipSync: true,
      dryRun: true,
      fetchImpl: async (url, opts) => {
        requests.push(new URL(String(url)));
        return mock.fetchImpl(url, opts);
      },
    });
    assert.equal(res.shopsChecked, 0);
    assert.equal(res.wouldSend, 0);
    assert.equal(mock.calls.meta.length, 0);
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].searchParams.getAll("shop_domain"), [
      "eq.nuvemshop/6994912",
      "like.*.myshopify.com",
    ]);
  });
});

console.log(`\nAll ${passed} reengagement auto-gate tests passed.`);
