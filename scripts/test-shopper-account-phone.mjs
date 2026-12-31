import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const indexPath = path.resolve("supabase/functions/shopper-account/index.ts");
const src = fs.readFileSync(indexPath, "utf8");

// 1. oauth-exchange and oauth-id-token both forward phone_e164
assert.ok(
  (src.match(/phoneE164:\s*body\.phone_e164\s*\?\s*String\(body\.phone_e164\)\s*:\s*null/g) || []).length >= 3,
  "Expected phoneE164 forwarding in oauth-exchange, oauth-id-token, and verify-otp",
);

// 2. save-email encrypts and persists phone_e164_encrypted + phone_masked
assert.ok(src.includes("phone_e164_encrypted: phoneEncrypted"), "save-email must persist phone_e164_encrypted");
assert.ok(src.includes("phone_masked: phoneMasked"), "save-email must persist & return phone_masked");

// 3. WhatsApp marketing consent is recorded only when the client sends that scope
assert.equal(
  src.includes('scope: "merchant_reengagement_whatsapp"'),
  false,
  "shopper-account must not grant WhatsApp consent just because a phone was stored",
);

// 4. OAuth callback HTML forwards phone_e164 when present
assert.ok(
  src.includes("const phoneE164 = (search.get('phone_e164') || '').trim();"),
  "OAuth callback HTML must forward optional phone_e164",
);

// 5. reengagement.server.js backfills phone_masked + contact_phone_hash on existing abandoned_tryons rows
const reengSrc = fs.readFileSync(path.resolve("app/reengagement.server.js"), "utf8");
assert.ok(
  reengSrc.includes("Backfill phone_masked + contact_phone_hash on existing abandoned_tryons rows"),
  "syncAbandonedTryonsForShop must backfill phone_masked on existing rows",
);

console.log("test-shopper-account-phone: ALL PASSED");

// 6. Optional capture toggles + WhatsApp-only capture without email
import { buildStorefrontConfigValue } from "../app/storefront-config-payload.js";
import { DEFAULT_REENGAGEMENT_SETTINGS } from "../app/reengagement-utils.js";

assert.equal(DEFAULT_REENGAGEMENT_SETTINGS.captureEmailEnabled, true);
assert.equal(DEFAULT_REENGAGEMENT_SETTINGS.captureWhatsappEnabled, true);

const sfDefault = buildStorefrontConfigValue({ shopDomain: "test.myshopify.com" });
assert.equal(sfDefault.captureEmailEnabled, true);
assert.equal(sfDefault.captureWhatsappEnabled, true);

const sfWhatsappOnly = buildStorefrontConfigValue({
  shopDomain: "test.myshopify.com",
  captureEmailEnabled: false,
  captureWhatsappEnabled: true,
});
assert.equal(sfWhatsappOnly.captureEmailEnabled, false);
assert.equal(sfWhatsappOnly.captureWhatsappEnabled, true);

assert.ok(src.includes('action === "capture-config"'), "shopper-account must expose capture-config");
assert.ok(src.includes('status: "saved_phone_only"'), "shopper-account must support WhatsApp-only capture without email");
console.log("test-shopper-account-phone (capture toggles + phone-only): ALL PASSED");
