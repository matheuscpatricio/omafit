/* eslint-env node */
import assert from "node:assert/strict";
import { adminAuthFailureResponse } from "../app/admin-auth-response.server.js";
import {
  clampSignedUrlExpiry,
  objectPathForSessionShop,
  SIGNED_URL_MAX_SECONDS,
} from "../app/storage-signed-path.server.js";
import { securityHeadersForPath } from "../app/security-headers.js";

process.env.PARTNERS_DASHBOARD_SECRET = "partners-password-for-test";
process.env.PARTNERS_COOKIE_SECRET = "partners-cookie-secret-for-test";
const partners = await import("../app/partners-auth.server.js");

assert.equal(partners.safePartnersRedirect("/partners"), "/partners");
assert.equal(partners.safePartnersRedirect("/partners/expenses"), "/partners/expenses");
assert.equal(partners.safePartnersRedirect("https://evil.example"), "/partners");
assert.equal(partners.safePartnersRedirect("//evil.example"), "/partners");
assert.equal(partners.safePartnersRedirect("/partners.evil"), "/partners");
assert.equal(partners.safePartnersRedirect("/partners/login"), "/partners");

assert.equal(await partners.verifyPartnersPassword("partners-password-for-test"), true);
assert.equal(await partners.verifyPartnersPassword("partners-password-for-test-x"), false);
assert.equal(await partners.verifyPartnersPassword("short"), false);

partners.resetPartnersFailuresForTests();
const ip = "203.0.113.5";
for (let i = 0; i < 8; i += 1) partners.registerPartnersFailure(ip, 1_000);
assert.equal(partners.partnersLoginBlocked(ip, 1_001), true);
assert.equal(partners.partnersLoginBlocked(ip, 1_000 + 16 * 60 * 1000), false);

assert.equal(
  objectPathForSessionShop("loja.myshopify.com/sessao/foto.png", "Loja.myshopify.com"),
  "loja.myshopify.com/sessao/foto.png",
);
assert.equal(objectPathForSessionShop("outra.myshopify.com/foto.png", "loja.myshopify.com"), null);
assert.equal(objectPathForSessionShop("../foto.png", "loja.myshopify.com"), null);
assert.equal(clampSignedUrlExpiry(604800), SIGNED_URL_MAX_SECONDS);
assert.equal(SIGNED_URL_MAX_SECONDS, 300);

const redirect = adminAuthFailureResponse(new Response(null, { status: 302, headers: { Location: "/auth" } }));
assert.equal(redirect.status, 302);
const denied = adminAuthFailureResponse(new Response("nope", { status: 500 }));
assert.equal(denied.status, 401);
assert.equal(await denied.text(), "");
assert.equal(adminAuthFailureResponse(new Error("x")), null);

const partnersHeaders = securityHeadersForPath("/partners");
assert.match(partnersHeaders["Content-Security-Policy"], /frame-ancestors 'none'/);
assert.equal(partnersHeaders["X-Frame-Options"], "DENY");
const appHeaders = securityHeadersForPath("/app");
assert.match(appHeaders["Content-Security-Policy"], /admin\.shopify\.com/);
assert.equal(appHeaders["X-Frame-Options"], undefined);
assert.equal(appHeaders["X-Content-Type-Options"], "nosniff");

console.log("server security ok");
