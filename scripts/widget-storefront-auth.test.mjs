/* eslint-env node */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildAppProxyMessage,
  verifyShopifyAppProxy,
  legacyStorefrontAuthEnabled,
} from "../app/widget-app-proxy.server.js";
import { resolveWidgetCorsOrigin } from "../app/widget-catalog-auth.server.js";
import {
  consumeRateLimit,
  resetRateLimitsForTests,
} from "../app/widget-rate-limit.server.js";
import {
  bundleStillHasBakedSecret,
  stripStorefrontWidgetSecret,
} from "./strip-storefront-widget-secret.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const widgetPage = path.join(
  here,
  "../extensions/omafit-theme/assets/omafit-storefront-WidgetPage.js",
);

const previousSecret = process.env.SHOPIFY_API_SECRET;
const previousCors = process.env.WIDGET_CATALOG_CORS_MODE;
const previousLegacy = process.env.WIDGET_STOREFRONT_LEGACY_AUTH;

function signedProxyRequest({ shop, secret, extra = "" }) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const params = new URLSearchParams(extra);
  params.set("shop", shop);
  params.set("path_prefix", "/apps/omafit");
  params.set("timestamp", timestamp);
  params.set("logged_in_customer_id", "");
  const signature = crypto
    .createHmac("sha256", secret)
    .update(buildAppProxyMessage(params), "utf8")
    .digest("hex");
  params.set("signature", signature);
  return new Request(`https://omafit-production.up.railway.app/apps/omafit/api/widget/catalog-search?${params}`);
}

try {
  const secret = "app-secret-for-test-only";
  process.env.SHOPIFY_API_SECRET = secret;
  const ok = verifyShopifyAppProxy(
    signedProxyRequest({ shop: "Loja.myshopify.com", secret }),
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.shop, "loja.myshopify.com");

  const bad = verifyShopifyAppProxy(
    signedProxyRequest({ shop: "loja.myshopify.com", secret: "other-secret" }),
  );
  assert.equal(bad.ok, false);

  delete process.env.SHOPIFY_API_SECRET;
  const unconfigured = verifyShopifyAppProxy(
    signedProxyRequest({ shop: "loja.myshopify.com", secret }),
  );
  assert.equal(unconfigured.ok, false);

  process.env.WIDGET_CATALOG_CORS_MODE = "strict";
  assert.equal(resolveWidgetCorsOrigin("https://evil.example"), "");
  assert.equal(
    resolveWidgetCorsOrigin("https://loja.myshopify.com"),
    "https://loja.myshopify.com",
  );
  assert.equal(resolveWidgetCorsOrigin("*"), "");

  process.env.WIDGET_CATALOG_CORS_MODE = "legacy";
  assert.equal(
    resolveWidgetCorsOrigin("https://loja.com.br"),
    "https://loja.com.br",
  );
  assert.equal(resolveWidgetCorsOrigin("http://evil.example"), "");

  process.env.WIDGET_STOREFRONT_LEGACY_AUTH = "off";
  assert.equal(legacyStorefrontAuthEnabled(), false);
  delete process.env.WIDGET_STOREFRONT_LEGACY_AUTH;
  assert.equal(legacyStorefrontAuthEnabled(), true);

  resetRateLimitsForTests();
  assert.equal(consumeRateLimit({ key: "shop", limit: 2, windowMs: 1000, now: 1000 }).ok, true);
  assert.equal(consumeRateLimit({ key: "shop", limit: 2, windowMs: 1000, now: 1001 }).ok, true);
  const blocked = consumeRateLimit({ key: "shop", limit: 2, windowMs: 1000, now: 1002 });
  assert.equal(blocked.ok, false);
  assert.equal(consumeRateLimit({ key: "shop", limit: 2, windowMs: 1000, now: 2500 }).ok, true);

  const baked =
    'function Io(){const e="https://omafit-production.up.railway.app".trim().replace(/\\/$/,""),t="not-a-production-secret".trim();return{baseUrl:e,secret:t,isReady:!!(e&&t)}}';
  const stripped = stripStorefrontWidgetSecret(baked);
  assert.equal(bundleStillHasBakedSecret(stripped), false);
  assert.match(stripped, /__OMAFIT_WIDGET_API_BASE__/);
  assert.equal(stripped.includes("not-a-production-secret"), false);

  const published = fs.readFileSync(widgetPage, "utf8");
  assert.equal(bundleStillHasBakedSecret(published), false);
  const assetDir = path.join(here, "../extensions/omafit-theme/assets");
  const publishedBundle = fs
    .readdirSync(assetDir)
    .filter((name) => name.startsWith("omafit-storefront") && name.endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(assetDir, name), "utf8"))
    .join("\n");
  assert.equal(bundleStillHasBakedSecret(publishedBundle), false);
  assert.match(publishedBundle, /__OMAFIT_WIDGET_API_BASE__/);

  console.log("widget storefront auth ok");
} finally {
  if (previousSecret == null) delete process.env.SHOPIFY_API_SECRET;
  else process.env.SHOPIFY_API_SECRET = previousSecret;
  if (previousCors == null) delete process.env.WIDGET_CATALOG_CORS_MODE;
  else process.env.WIDGET_CATALOG_CORS_MODE = previousCors;
  if (previousLegacy == null) delete process.env.WIDGET_STOREFRONT_LEGACY_AUTH;
  else process.env.WIDGET_STOREFRONT_LEGACY_AUTH = previousLegacy;
  resetRateLimitsForTests();
}
