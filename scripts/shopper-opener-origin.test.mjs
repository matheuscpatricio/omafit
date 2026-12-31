/* eslint-env node */
import assert from "node:assert/strict";
import {
  normalizeShopperOrigin,
  originMatchesShopDomain,
  signShopperOpenerOrigin,
  verifyShopperOpenerOrigin,
} from "../app/shopper-opener-origin.server.js";

process.env.SHOPIFY_API_SECRET = "test-shopify-secret";

assert.equal(normalizeShopperOrigin("https://loja.myshopify.com/path"), "https://loja.myshopify.com");
assert.equal(normalizeShopperOrigin("http://evil.example"), null);
assert.equal(normalizeShopperOrigin("javascript:alert(1)"), null);
assert.equal(originMatchesShopDomain("https://loja.myshopify.com", "loja.myshopify.com"), true);
assert.equal(originMatchesShopDomain("https://outra.myshopify.com", "loja.myshopify.com"), false);
assert.equal(originMatchesShopDomain("https://www.maroni.com.br", "maroni.com.br"), true);

const nonce = "0123456789abcdef";
const signed = signShopperOpenerOrigin({
  shopDomain: "loja.myshopify.com",
  origin: "https://www.maroni.com.br",
  nonce,
});
assert.ok(signed?.signature);
assert.equal(
  verifyShopperOpenerOrigin({
    shopDomain: "loja.myshopify.com",
    origin: "https://www.maroni.com.br",
    nonce,
    signature: signed.signature,
  }),
  true,
);
assert.equal(
  verifyShopperOpenerOrigin({
    shopDomain: "loja.myshopify.com",
    origin: "https://attacker.example",
    nonce,
    signature: signed.signature,
  }),
  false,
);
assert.equal(
  verifyShopperOpenerOrigin({
    shopDomain: "outra.myshopify.com",
    origin: "https://www.maroni.com.br",
    nonce,
    signature: signed.signature,
  }),
  false,
);

const callback = await import("node:fs").then((fs) =>
  fs.readFileSync(new URL("../app/routes/oauth.shopper-callback.jsx", import.meta.url), "utf8"),
);
assert.match(callback, /verifyShopperOpenerOrigin/);
assert.doesNotMatch(callback, /agentic/);
assert.doesNotMatch(callback, /phone_e164/);

const popup = await import("node:fs").then((fs) =>
  fs.readFileSync(new URL("../storefront-widget/src/utils/shopperAccount.ts", import.meta.url), "utf8"),
);
assert.doesNotMatch(popup, /phone_e164', params\.phoneE164/);
assert.match(popup, /opener_sig/);

console.log("shopper-opener-origin.test.mjs: OK");
