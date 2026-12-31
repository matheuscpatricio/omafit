export { headers } from "../security-headers.js";
import { captureWidgetEmail, isWidgetEmailCaptureEnabled } from "../shop-klaviyo.server.js";
import { getWidgetCatalogCorsHeaders } from "../widget-catalog-auth.server";
import { legacyStorefrontAuthEnabled, proxyShopIfValid } from "../widget-app-proxy.server";
import { enforceWidgetRateLimit } from "../widget-rate-limit.server";

function json(data, request, status = 200) {
  const headers = new Headers(getWidgetCatalogCorsHeaders(request));
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(data), { status, headers });
}

function shopFromPayload(payload, request) {
  const urlShop = new URL(request.url).searchParams.get("shop_domain") || "";
  return String(payload?.shopDomain || payload?.shop_domain || urlShop || "").trim();
}

function authorizeEmailCapture(request, shopDomain) {
  const proxied = proxyShopIfValid(request, shopDomain);
  if (proxied?.mismatch) return { ok: false, status: 401, error: "shop_mismatch" };
  if (proxied?.shop) return { ok: true, shopDomain: proxied.shop };
  if (legacyStorefrontAuthEnabled() && shopDomain) return { ok: true, shopDomain };
  return { ok: false, status: 401, error: "unauthorized" };
}

export async function loader({ request }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: getWidgetCatalogCorsHeaders(request) });
  }
  const shopDomain = shopFromPayload({}, request);
  const limited = enforceWidgetRateLimit(request, "", {
    shopLimit: { scope: "email-read", limit: 30 },
    ipLimit: { scope: "email-read", limit: 60 },
  });
  if (!limited.ok) return json({ enabled: false, error: "rate_limited" }, request, 429);

  const auth = authorizeEmailCapture(request, shopDomain);
  if (!auth.ok) return json({ enabled: false, error: auth.error }, request, auth.status);
  const shopLimited = enforceWidgetRateLimit(request, auth.shopDomain, {
    shopLimit: { scope: "email-read", limit: 30 },
    ipLimit: { scope: "email-read-shop", limit: 1000 },
  });
  if (!shopLimited.ok) return json({ enabled: false, error: "rate_limited" }, request, 429);

  const enabled = await isWidgetEmailCaptureEnabled(auth.shopDomain);
  return json({ enabled: Boolean(enabled) }, request);
}

export async function action({ request }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: getWidgetCatalogCorsHeaders(request) });
  }
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, request, 405);

  let payload = {};
  try {
    payload = await request.json();
  } catch {
    return json({ ok: false, error: "invalid_body" }, request, 400);
  }

  const shopDomain = shopFromPayload(payload, request);
  const limited = enforceWidgetRateLimit(request, "", {
    shopLimit: { scope: "email", limit: 20 },
    ipLimit: { scope: "email", limit: 10 },
  });
  if (!limited.ok) return json({ ok: false, error: "rate_limited" }, request, 429);

  const auth = authorizeEmailCapture(request, shopDomain);
  if (!auth.ok) return json({ ok: false, error: auth.error }, request, auth.status);
  const shopLimited = enforceWidgetRateLimit(request, auth.shopDomain, {
    shopLimit: { scope: "email", limit: 20 },
    ipLimit: { scope: "email-shop", limit: 1000 },
  });
  if (!shopLimited.ok) return json({ ok: false, error: "rate_limited" }, request, 429);

  try {
    const result = await captureWidgetEmail({
      shopDomain: auth.shopDomain,
      email: payload.email,
      productTitle: payload.productTitle || payload.product_title,
      productHandle: payload.productHandle || payload.product_handle,
      productUrl: payload.productUrl || payload.product_url,
      company: payload.company,
      consent: payload.consent === true,
    });
    if (!result.ok) return json(result, request, result.error === "invalid_email" || result.error === "consent_required" ? 400 : 403);
    return json(result, request);
  } catch (error) {
    console.error("[api.widget.email-capture]", error?.message || error);
    return json({ ok: false, error: "save_failed" }, request, 500);
  }
}
