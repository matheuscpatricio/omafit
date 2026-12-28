import assert from "node:assert/strict";
import {
  DEFAULT_RECOVERY_TEMPLATE_NAME,
  buildRecoveryTemplateComponents,
  extractProductUrlSuffix,
  getMetaEmbeddedSignupEnv,
  normalizeTemplateStatus,
  sendMetaRecoveryTemplate,
} from "../app/utils/meta-whatsapp-recovery.server.js";

// 1. Product URL suffix extraction for Meta dynamic URL button
assert.equal(
  extractProductUrlSuffix("https://minhaloja.com.br/products/vestido-midi?variant=123", "vestido-midi"),
  "products/vestido-midi?variant=123",
);
assert.equal(extractProductUrlSuffix("", "camiseta-basica"), "products/camiseta-basica");
assert.equal(extractProductUrlSuffix("", ""), "");

// 2. Recovery template components with coupon
const withCoupon = buildRecoveryTemplateComponents({
  productTitle: "Jaqueta Jeans",
  recommendedSize: "G",
  couponCode: "VOLTE10",
  productUrl: "https://loja.com/products/jaqueta-jeans",
});
assert.equal(withCoupon.length, 2);
assert.equal(withCoupon[0].type, "body");
assert.equal(withCoupon[0].parameters[0].text, "Jaqueta Jeans");
assert.equal(withCoupon[0].parameters[1].text, "G");
assert.ok(withCoupon[0].parameters[2].text.includes("VOLTE10"));
assert.equal(withCoupon[1].type, "button");
assert.equal(withCoupon[1].sub_type, "url");
assert.equal(withCoupon[1].parameters[0].text, "products/jaqueta-jeans");

// 3. Recovery template components without coupon or URL
const noCoupon = buildRecoveryTemplateComponents({
  productTitle: "Calça Alfaiataria",
  recommendedSize: "M",
});
assert.equal(noCoupon.length, 2);
assert.ok(!noCoupon[0].parameters[2].text.includes("cupom"));

// 3b. Missing product URL and handle still emits the dynamic URL button with a catalog fallback
for (const missing of [
  {},
  { productUrl: null, productHandle: null },
  { productUrl: "", productHandle: "" },
  { productUrl: "   ", productHandle: "  " },
]) {
  const comps = buildRecoveryTemplateComponents({
    productTitle: "Camisa",
    recommendedSize: "M",
    ...missing,
  });
  const button = comps.find((c) => c.type === "button");
  assert.ok(button, "dynamic URL button component must always be present");
  assert.equal(button.sub_type, "url");
  assert.equal(button.index, "0");
  assert.deepEqual(button.parameters, [{ type: "text", text: "collections/all" }]);
}

// 3c. Handle-only leads keep the product path
{
  const comps = buildRecoveryTemplateComponents({ productHandle: "camiseta-basica" });
  assert.equal(comps.find((c) => c.type === "button").parameters[0].text, "products/camiseta-basica");
}

// 4. Template status normalization
assert.equal(normalizeTemplateStatus("approved"), "APPROVED");
assert.equal(normalizeTemplateStatus(""), "NOT_CREATED");
assert.equal(normalizeTemplateStatus(null), "NOT_CREATED");

// 5. Embedded signup env readiness
const prevApp = process.env.META_APP_ID;
const prevSecret = process.env.META_APP_SECRET;
const prevCfg = process.env.META_EMBEDDED_SIGNUP_CONFIG_ID;
try {
  delete process.env.META_APP_ID;
  delete process.env.META_APP_SECRET;
  delete process.env.META_EMBEDDED_SIGNUP_CONFIG_ID;
  assert.equal(getMetaEmbeddedSignupEnv().embeddedSignupReady, false);

  process.env.META_APP_ID = "111";
  process.env.META_APP_SECRET = "222";
  process.env.META_EMBEDDED_SIGNUP_CONFIG_ID = "333";
  const cfg = getMetaEmbeddedSignupEnv();
  assert.equal(cfg.embeddedSignupReady, true);
  assert.equal(cfg.metaAppId, "111");
  assert.equal(cfg.metaConfigId, "333");
} finally {
  if (prevApp !== undefined) process.env.META_APP_ID = prevApp;
  else delete process.env.META_APP_ID;
  if (prevSecret !== undefined) process.env.META_APP_SECRET = prevSecret;
  else delete process.env.META_APP_SECRET;
  if (prevCfg !== undefined) process.env.META_EMBEDDED_SIGNUP_CONFIG_ID = prevCfg;
  else delete process.env.META_EMBEDDED_SIGNUP_CONFIG_ID;
}

// 6. Meta Graph API template send (success + error)
let capturedUrl = "";
let capturedBody = null;
const okRes = await sendMetaRecoveryTemplate({
  phoneNumberId: "999888",
  accessToken: "tok_test",
  toE164: "+5511999998888",
  components: withCoupon,
  fetchImpl: async (url, init) => {
    capturedUrl = url;
    capturedBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ messages: [{ id: "wamid.HBgMNTUxMTk5OTk5ODg4OBUC" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  },
});
assert.equal(okRes.ok, true);
assert.equal(okRes.wamid, "wamid.HBgMNTUxMTk5OTk5ODg4OBUC");
assert.ok(capturedUrl.endsWith("/999888/messages"));
assert.equal(capturedBody.template.name, DEFAULT_RECOVERY_TEMPLATE_NAME);
assert.equal(capturedBody.to, "5511999998888");

const failRes = await sendMetaRecoveryTemplate({
  phoneNumberId: "999888",
  accessToken: "tok_test",
  toE164: "+5511999998888",
  components: withCoupon,
  fetchImpl: async () =>
    new Response(JSON.stringify({ error: { message: "Template paused" } }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    }),
});
assert.equal(failRes.ok, false);
assert.equal(failRes.error, "meta_send_failed");
assert.ok(failRes.detail.includes("Template paused"));

console.log("test-whatsapp-meta-backend: ALL PASSED");

// 7. Minute-level abandonment window normalization & legacy fallback
import {
  ALLOWED_WINDOW_MINUTES,
  normalizeAbandonmentWindowMinutes,
  toLegacyAbandonmentWindowHours,
} from "../app/reengagement-utils.js";

assert.deepEqual(ALLOWED_WINDOW_MINUTES, [5, 15, 30, 60, 120, 360, 1440]);
assert.equal(normalizeAbandonmentWindowMinutes(5, 1), 5);
assert.equal(normalizeAbandonmentWindowMinutes(15, 24), 15);
assert.equal(normalizeAbandonmentWindowMinutes(30, null), 30);
assert.equal(normalizeAbandonmentWindowMinutes(null, 1), 60);
assert.equal(normalizeAbandonmentWindowMinutes(null, 24), 1440);
assert.equal(normalizeAbandonmentWindowMinutes(null, 72), 1440);
assert.equal(normalizeAbandonmentWindowMinutes(undefined, undefined), 60);
assert.equal(toLegacyAbandonmentWindowHours(5), 1);
assert.equal(toLegacyAbandonmentWindowHours(360), 1);
assert.equal(toLegacyAbandonmentWindowHours(1440), 24);
console.log("test-whatsapp-meta-backend (window minutes): ALL PASSED");
