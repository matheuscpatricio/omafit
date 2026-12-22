import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import {
  maskEmail,
  maskPhone,
  buildWhatsAppManualUrl,
  renderReengagementTemplate,
  evaluateReengagementEligibility,
  deriveLatestConsentStatus,
  isContactUnsubscribed,
  matchShopperByDeviceTimestamp,
  deduplicateReengagementItems,
  DEFAULT_REENGAGEMENT_SETTINGS,
} from "../app/reengagement-utils.js";
import {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
  decryptPiiNode,
  hashContactValue,
} from "../app/reengagement-crypto.server.js";

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

test("masks email and phone cleanly (AC-6a)", () => {
  assert.equal(maskEmail("matheus@gmail.com"), "ma***@gmail.com");
  assert.equal(maskEmail("a@omafit.co"), "a***@omafit.co");
  assert.equal(maskPhone("+5573999991234"), "+55 ** ****-1234");
  assert.equal(maskPhone("+14155551234"), "+14 ** ****-1234");
});

test("decrypts enc:v1 AES-256-GCM phone payload compatible with pii-crypto.ts", () => {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update("+5573999991234", "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packed = Buffer.concat([iv, enc, tag]).toString("base64");
  const plaintext = decryptPiiNode(`enc:v1:${packed}`, key.toString("base64"));
  assert.equal(plaintext, "+5573999991234");
  assert.equal(decryptPiiNode(`enc:v1:${packed}`, crypto.randomBytes(32).toString("base64")), null);
});

test("builds official wa.me URL with encoded text (no unofficial lib)", () => {
  const url = buildWhatsAppManualUrl("+55 (73) 99999-1234", "Oi! Cupom VOLTA10");
  assert.equal(url, "https://wa.me/5573999991234?text=Oi!%20Cupom%20VOLTA10");
  assert.equal(buildWhatsAppManualUrl("123", "hi"), "");
});

test("renders template variables safely", () => {
  const out = renderReengagementTemplate(
    "Oi! Você provou {{produto}} ({{tamanho}}). {{cupom}}Volte na {{loja}}.",
    { product: "Sobretudo Maroni", size: "G", coupon: "VOLTA10", shop: "maroni.myshopify.com" },
  );
  assert.equal(
    out,
    "Oi! Você provou Sobretudo Maroni (G). Use o cupom VOLTA10. Volte na maroni.myshopify.com.",
  );
});

test("creates and verifies signed unsubscribe tokens and rejects tampering", () => {
  const secret = "test-secret-key";
  const token = createUnsubscribeToken(
    { shopperId: "s-1", channel: "email", scope: "shop", shopDomain: "maroni.myshopify.com" },
    secret,
  );
  const decoded = verifyUnsubscribeToken(token, secret);
  assert.equal(decoded.shopperId, "s-1");
  assert.equal(decoded.shopDomain, "maroni.myshopify.com");
  assert.equal(verifyUnsubscribeToken(`${token}x`, secret), null);
  assert.equal(verifyUnsubscribeToken(token, "wrong-secret"), null);
});

test("enforces opt-in, unsubscribe (shop vs global), recovery, and frequency limits (AC-5, AC-6b)", () => {
  // No opt-in -> blocked
  const noOpt = evaluateReengagementEligibility({
    status: "abandoned",
    channel: "email",
    hasContact: true,
    hasOptIn: false,
  });
  assert.equal(noOpt.eligible, false);
  assert.equal(noOpt.reason, "no_opt_in");

  // Recovered -> blocked
  const rec = evaluateReengagementEligibility({
    status: "recovered",
    channel: "email",
    hasContact: true,
    hasOptIn: true,
  });
  assert.equal(rec.eligible, false);
  assert.equal(rec.reason, "recovered");

  // Already sent -> requires resend confirm when under 7d cap
  const already = evaluateReengagementEligibility({
    status: "abandoned",
    channel: "email",
    hasContact: true,
    hasOptIn: true,
    sendsForAbandonment: [{ channel: "email", status: "sent", sent_at: "2026-12-20T12:00:00Z" }],
    sendsLast7d: 1,
    sendsLast30d: 1,
    settings: { maxPer7d: 2, maxPer30d: 3 },
    confirmResend: false,
  });
  assert.equal(already.eligible, false);
  assert.equal(already.canResendWithConfirm, true);
  assert.equal(already.reason, "already_sent");

  // Confirmed resend under 7d cap -> allowed
  const confirmed = evaluateReengagementEligibility({
    status: "abandoned",
    channel: "email",
    hasContact: true,
    hasOptIn: true,
    sendsForAbandonment: [{ channel: "email", status: "sent", sent_at: "2026-12-20T12:00:00Z" }],
    sendsLast7d: 1,
    sendsLast30d: 1,
    settings: { maxPer7d: 2, maxPer30d: 3 },
    confirmResend: true,
  });
  assert.equal(confirmed.eligible, true);

  // 7d cap hit -> blocked even with confirmResend
  const cap7d = evaluateReengagementEligibility({
    status: "abandoned",
    channel: "email",
    hasContact: true,
    hasOptIn: true,
    sendsLast7d: 1,
    sendsLast30d: 1,
    settings: { maxPer7d: 1, maxPer30d: 3 },
    confirmResend: true,
  });
  assert.equal(cap7d.eligible, false);
  assert.equal(cap7d.reason, "frequency_limit_7d");

  // Failed sends do NOT count as sent (AC-6b)
  const failedOnly = evaluateReengagementEligibility({
    status: "abandoned",
    channel: "email",
    hasContact: true,
    hasOptIn: true,
    sendsForAbandonment: [{ channel: "email", status: "failed", sent_at: "2026-12-20T12:00:00Z" }],
    sendsLast7d: 0,
    sendsLast30d: 0,
  });
  assert.equal(failedOnly.eligible, true);
  assert.equal(failedOnly.alreadySentAt, null);
});

test("derives per-shop consent and per-shop vs global unsubscribe accurately", () => {
  const consents = [
    { shopper_id: "s1", scope: "merchant_reengagement_email", status: "granted", shop_domain: "loja-a.myshopify.com", created_at: "2026-12-20T10:00:00Z" },
    { shopper_id: "s1", scope: "merchant_reengagement_email", status: "revoked", shop_domain: "loja-a.myshopify.com", created_at: "2026-12-21T10:00:00Z" },
    { shopper_id: "s1", scope: "merchant_reengagement_email", status: "granted", shop_domain: "loja-b.myshopify.com", created_at: "2026-12-21T11:00:00Z" },
  ];
  assert.equal(deriveLatestConsentStatus(consents, "s1", "merchant_reengagement_email", "loja-a.myshopify.com"), false);
  assert.equal(deriveLatestConsentStatus(consents, "s1", "merchant_reengagement_email", "loja-b.myshopify.com"), true);

  const emailHash = hashContactValue("user@example.com", "sec");
  const unsubsShopOnly = [
    { shopper_id: "s1", contact_email_hash: emailHash, channel: "email", scope: "shop", shop_domain: "loja-a.myshopify.com" },
  ];
  assert.equal(
    isContactUnsubscribed(unsubsShopOnly, { shopperId: "s1", emailHash, shopDomain: "loja-a.myshopify.com", channel: "email" }),
    true,
  );
  assert.equal(
    isContactUnsubscribed(unsubsShopOnly, { shopperId: "s1", emailHash, shopDomain: "loja-b.myshopify.com", channel: "email" }),
    false,
  );

  const unsubsGlobal = [
    { shopper_id: "s1", contact_email_hash: emailHash, channel: "all", scope: "global", shop_domain: null },
  ];
  assert.equal(
    isContactUnsubscribed(unsubsGlobal, { shopperId: "s1", emailHash, shopDomain: "loja-b.myshopify.com", channel: "whatsapp" }),
    true,
  );
});

test("matches shopper_id via shopper_devices linked_at within tolerance and defaults window to 1h", () => {
  assert.equal(DEFAULT_REENGAGEMENT_SETTINGS.abandonmentWindowHours, 1);
  const devices = [
    { shopper_id: "shopper-a", linked_at: "2026-12-21T12:41:06.736Z" },
    { shopper_id: "shopper-b", linked_at: "2026-12-21T10:00:00.000Z" },
  ];
  assert.equal(matchShopperByDeviceTimestamp("2026-12-21T12:41:04.398Z", devices), "shopper-a");
  assert.equal(matchShopperByDeviceTimestamp("2026-12-21T18:00:00.000Z", devices), null);
});

test("deduplicates contacts keeping newest try-on, counting extra sessions, and enforcing strictest unsubscribe", () => {
  const deduped = deduplicateReengagementItems([
    {
      id: "row-old",
      contactKey: "hash-a",
      contactMasked: "mp***@gmail.com",
      productTitle: "Jaqueta Antiga",
      productUrl: "https://shop.test/old",
      recommendedSize: "M",
      tryonAt: "2026-12-21T10:00:00.000Z",
      status: "unsubscribed",
      isUnsubscribed: true,
      lastSentAt: "2026-12-21T11:00:00.000Z",
      eligible: false,
      canResendWithConfirm: false,
      blockReason: "unsubscribed",
    },
    {
      id: "row-new",
      contactKey: "hash-a",
      contactMasked: "mp***@gmail.com",
      productTitle: "Sobretudo Maroni Preto",
      productUrl: "https://shop.test/new",
      recommendedSize: "G",
      tryonAt: "2026-12-21T12:41:00.000Z",
      status: "abandoned",
      isUnsubscribed: false,
      lastSentAt: null,
      eligible: true,
      canResendWithConfirm: false,
      blockReason: null,
    },
    {
      id: "row-other",
      contactKey: "hash-b",
      contactMasked: "jo***@gmail.com",
      productTitle: "Calça Alfaiataria",
      productUrl: "",
      recommendedSize: "42",
      tryonAt: "2026-12-21T12:00:00.000Z",
      status: "abandoned",
      isUnsubscribed: false,
      lastSentAt: null,
      eligible: true,
      canResendWithConfirm: false,
      blockReason: null,
    },
  ]);

  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].id, "row-new");
  assert.equal(deduped[0].productTitle, "Sobretudo Maroni Preto");
  assert.equal(deduped[0].recommendedSize, "G");
  assert.equal(deduped[0].sessionCount, 2);
  assert.equal(deduped[0].status, "unsubscribed");
  assert.equal(deduped[0].isUnsubscribed, true);
  assert.equal(deduped[0].eligible, false);
  assert.equal(deduped[0].blockReason, "unsubscribed");
  assert.equal(deduped[0].lastSentAt, "2026-12-21T11:00:00.000Z");

  assert.equal(deduped[1].id, "row-other");
  assert.equal(deduped[1].sessionCount, 1);
  assert.equal(deduped[1].eligible, true);
});

console.log(`\nAll ${passed} reengagement tests passed.`);
