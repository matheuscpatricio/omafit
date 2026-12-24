/* eslint-env node */
import assert from "node:assert/strict";
import {
  extractEmbeddedSignupSessionInfo,
  getWhatsappRecoveryMode,
  normalizeDeliveryStatus,
  normalizeWhatsappConnectionStatus,
} from "../app/utils/whatsapp-embedded-signup.js";

// 1. Normalizes new camelCase contract
{
  const status = normalizeWhatsappConnectionStatus({
    connected: true,
    displayPhone: "+55 73 99999-0000",
    wabaId: "12345",
    templateStatus: "approved",
    embeddedSignupReady: true,
    metaAppId: "999",
    metaConfigId: "888",
  });
  assert.equal(status.connected, true);
  assert.equal(status.displayPhone, "+55 73 99999-0000");
  assert.equal(status.wabaId, "12345");
  assert.equal(status.templateStatus, "approved");
  assert.equal(status.embeddedSignupReady, true);
  assert.equal(getWhatsappRecoveryMode(status), "meta");
}

// 2. Supports legacy snake_case payload & defaults to manual mode until template is approved
{
  const status = normalizeWhatsappConnectionStatus({
    connected: true,
    display_phone: "+55 11 98888-7777",
    waba_id: "54321",
    template_status: "PENDING",
  });
  assert.equal(status.displayPhone, "+55 11 98888-7777");
  assert.equal(status.wabaId, "54321");
  assert.equal(status.templateStatus, "pending");
  assert.equal(status.embeddedSignupReady, false);
  assert.equal(getWhatsappRecoveryMode(status), "manual");
}

// 3. Normalizes delivery statuses
{
  assert.deepEqual(normalizeDeliveryStatus("sent"), { key: "sent", tone: "info" });
  assert.deepEqual(normalizeDeliveryStatus("delivered"), { key: "delivered", tone: "success" });
  assert.deepEqual(normalizeDeliveryStatus("read"), { key: "read", tone: "success" });
  assert.deepEqual(normalizeDeliveryStatus("failed"), { key: "failed", tone: "critical" });
  assert.equal(normalizeDeliveryStatus(null), null);
}

// 4. Parses Meta Embedded Signup postMessage safely and rejects non-Facebook origins
{
  const ok = extractEmbeddedSignupSessionInfo(
    "https://www.facebook.com",
    JSON.stringify({
      type: "WA_EMBEDDED_SIGNUP",
      event: "FINISH",
      data: { waba_id: "waba_1", phone_number_id: "phone_2" },
    }),
  );
  assert.deepEqual(ok, { waba_id: "waba_1", phone_number_id: "phone_2" });

  const badOrigin = extractEmbeddedSignupSessionInfo(
    "https://evil.example.com",
    JSON.stringify({
      type: "WA_EMBEDDED_SIGNUP",
      event: "FINISH",
      data: { waba_id: "waba_1", phone_number_id: "phone_2" },
    }),
  );
  assert.equal(badOrigin, null);
}

console.log("whatsapp embedded signup helpers ok");
