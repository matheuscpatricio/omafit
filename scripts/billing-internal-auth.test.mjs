/* eslint-env node */
import assert from "node:assert/strict";
import {
  MAX_BILLING_IMAGES_PER_CALL,
  buildUsageIdempotencyKey,
  parseBillingUsageRequest,
  secretsMatch,
  verifyBillingInternalRequest,
} from "../app/billing-internal-auth.server.js";
import { createUsageChargeIfNeeded } from "../app/billing-usage.server.js";

const SECRET = "test-billing-secret-not-a-real-value";

function requestWith(headers) {
  return new Request("https://app.example/api/billing/usage", {
    method: "POST",
    headers,
  });
}

const previous = process.env.BILLING_INTERNAL_SECRET;
const previousService = process.env.SUPABASE_SERVICE_ROLE_KEY;

try {
  delete process.env.BILLING_INTERNAL_SECRET;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-must-not-unlock-billing";
  const open = verifyBillingInternalRequest(
    requestWith({ Authorization: "Bearer service-role-must-not-unlock-billing" }),
  );
  assert.equal(open.ok, false);
  assert.equal(open.status, 503);
  assert.equal(open.error, "billing_not_configured");

  process.env.BILLING_INTERNAL_SECRET = SECRET;

  const missing = verifyBillingInternalRequest(requestWith({}));
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 401);

  const serviceRole = verifyBillingInternalRequest(
    requestWith({ Authorization: "Bearer service-role-must-not-unlock-billing" }),
  );
  assert.equal(serviceRole.ok, false);
  assert.equal(serviceRole.status, 401);

  const bearer = verifyBillingInternalRequest(
    requestWith({ Authorization: `Bearer ${SECRET}` }),
  );
  assert.equal(bearer.ok, true);

  const header = verifyBillingInternalRequest(
    requestWith({ "x-omafit-billing-secret": SECRET }),
  );
  assert.equal(header.ok, true);

  const wrong = verifyBillingInternalRequest(
    requestWith({ "x-omafit-billing-secret": `${SECRET}x` }),
  );
  assert.equal(wrong.ok, false);

  assert.equal(secretsMatch(SECRET, SECRET), true);
  assert.equal(secretsMatch(SECRET, `${SECRET}-other`), false);
  assert.equal(secretsMatch("", SECRET), false);

  const omitted = parseBillingUsageRequest({ shopDomain: "Loja.MyShopify.com" });
  assert.equal(omitted.ok, true);
  assert.equal(omitted.shopDomain, "loja.myshopify.com");
  assert.equal(omitted.imagesCount, 1);

  const capped = parseBillingUsageRequest({
    shopDomain: "loja.myshopify.com",
    imagesCount: 40,
    imagesUsed: 9999,
    planLimit: 0,
    pricePerExtra: 50,
  });
  assert.equal(capped.ok, false);
  assert.equal(capped.error, "images_count_exceeds_cap");

  const one = parseBillingUsageRequest({
    shop_domain: "loja.myshopify.com",
    images_count: 1,
    pricePerExtra: 99,
  });
  assert.equal(one.ok, true);
  assert.equal(one.imagesCount, MAX_BILLING_IMAGES_PER_CALL);

  const badShop = parseBillingUsageRequest({ shopDomain: "not a shop" });
  assert.equal(badShop.ok, false);

  const key = buildUsageIdempotencyKey("Loja.MyShopify.com", 12);
  assert.equal(key, "omafit-usage:loja.myshopify.com:12");

  const noKey = await createUsageChargeIfNeeded({}, 10, 0, 0.18, "USD", 1, null);
  assert.equal(noKey.created, false);
  assert.equal(noKey.error, "missing_server_idempotency_key");

  const clientKey = await createUsageChargeIfNeeded(
    {},
    10,
    0,
    50,
    "USD",
    1,
    "client-picked-key",
  );
  assert.equal(clientKey.created, false);
  assert.equal(clientKey.error, "missing_server_idempotency_key");

  console.log("billing internal auth ok");
} finally {
  if (previous == null) delete process.env.BILLING_INTERNAL_SECRET;
  else process.env.BILLING_INTERNAL_SECRET = previous;
  if (previousService == null) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = previousService;
}
