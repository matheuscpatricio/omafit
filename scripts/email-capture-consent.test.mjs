import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { captureWidgetEmail } from "../app/shop-klaviyo.server.js";

const widget = readFileSync(new URL("../extensions/omafit-theme/assets/omafit-widget.js", import.meta.url), "utf8");

test("post-try-on form requires an explicit consent checkbox with the existing sentence", () => {
  assert.match(widget, /consentBox\.type = 'checkbox'/);
  assert.match(widget, /consentBox\.required = true/);
  assert.match(widget, /consentText\.textContent = copy\.consent/);
  assert.match(widget, /Ao salvar, você aceita receber e-mails da loja sobre esta peça\./);
  assert.match(widget, /if \(!consentBox\.checked\)/);
  assert.match(widget, /consent: consentBox\.checked === true/);
});

test("server rejects email capture without explicit consent", async () => {
  const missing = await captureWidgetEmail({
    shopDomain: "example.myshopify.com",
    email: "cliente@example.com",
    productHandle: "camisa",
  });
  assert.deepEqual(missing, { ok: false, error: "consent_required" });

  const denied = await captureWidgetEmail({
    shopDomain: "example.myshopify.com",
    email: "cliente@example.com",
    productHandle: "camisa",
    consent: false,
  });
  assert.deepEqual(denied, { ok: false, error: "consent_required" });
});
