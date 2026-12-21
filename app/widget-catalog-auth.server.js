import crypto from "crypto";

const MAX_SKEW_SEC = 300;

/** Origens do iframe do provador (sempre permitidas além de WIDGET_CATALOG_CORS_ORIGINS). */
const BUILTIN_WIDGET_CORS_ORIGINS = [
  "https://omafit.netlify.app",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
];

function isAllowedWidgetCatalogOrigin(origin) {
  const o = String(origin || "").trim();
  if (!o) return false;
  if (BUILTIN_WIDGET_CORS_ORIGINS.includes(o)) return true;
  const fromEnv = (process.env.WIDGET_CATALOG_CORS_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (fromEnv.includes(o)) return true;
  try {
    const { hostname, protocol } = new URL(o);
    if (protocol !== "https:" && protocol !== "http:") return false;
    if (hostname === "omafit.netlify.app") return true;
    if (hostname.endsWith(".netlify.app") && hostname.includes("omafit")) return true;
    if (hostname === "localhost" || hostname === "127.0.0.1") return true;
  } catch {
    return false;
  }
  return false;
}

/**
 * CORS para o iframe do widget (Netlify / localhost).
 * - WIDGET_CATALOG_CORS_ORIGINS: origens extra separadas por vírgula
 * - Preflight OPTIONS deve responder 204 no loader da rota (não 405)
 * - WIDGET_CATALOG_HMAC_SECRET ou OMAFIT_WIDGET_HMAC_SECRET: assinatura dos pedidos do widget
 */
function legacyCorsReflectsHttps() {
  return String(process.env.WIDGET_CATALOG_CORS_MODE || "legacy").trim().toLowerCase() !== "strict";
}

/**
 * Nunca devolve Access-Control-Allow-Origin: *.
 * Modo legacy (padrão) reflete origem https para o tema antigo em domínio próprio
 * continuar chamando a Railway até o App Proxy entrar. Modo strict só reflete
 * a lista, localhost e *.myshopify.com.
 */
export function resolveWidgetCorsOrigin(origin) {
  const value = String(origin || "").trim();
  if (!value) return "";
  if (isAllowedWidgetCatalogOrigin(value)) return value;
  try {
    const url = new URL(value);
    const https = url.protocol === "https:";
    if (https && url.hostname.endsWith(".myshopify.com")) return value;
    if (legacyCorsReflectsHttps() && https) return value;
  } catch {
    return "";
  }
  return "";
}

export function getWidgetCatalogCorsHeaders(request) {
  const allowOrigin = resolveWidgetCorsOrigin(request.headers.get("Origin") || "");
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (allowOrigin) headers["Access-Control-Allow-Origin"] = allowOrigin;
  return headers;
}

export function jsonWithCors(data, request, init = {}) {
  const headers = new Headers(init.headers);
  const cors = getWidgetCatalogCorsHeaders(request);
  for (const [k, v] of Object.entries(cors)) {
    headers.set(k, v);
  }
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return new Response(JSON.stringify(data), { ...init, headers });
}

function timingSafeEqual(a, b) {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function hmacHex(secret, payload) {
  return crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
}

export function getWidgetCatalogSecret() {
  return (
    process.env.WIDGET_CATALOG_HMAC_SECRET ||
    process.env.OMAFIT_WIDGET_HMAC_SECRET ||
    ""
  ).trim();
}

/** Canonical HMAC catalog-search — manter em sync com omafit-widget `fetchOmafitCatalogSearch`. */
export function buildCatalogSearchCanonicalStrings(params, { shopDomain, publicId, timestamp }) {
  const collection_type = String(params.collection_type || "");
  const exclude_handle = String(params.exclude_handle || "");
  const product_name = String(params.product_name || "");
  const user_message = String(params.user_message || "");
  const shopper_gender = String(params.shopper_gender || "");
  const chart_gender_scope = String(params.chart_gender_scope || "");
  const collection_handles = String(params.collection_handles || "");

  const join = (pairs) => pairs.map(([k, v]) => `${k}=${v}`).join("|");

  const withGender = [
    ["collection_type", collection_type],
    ["exclude_handle", exclude_handle],
    ["product_name", product_name],
    ["public_id", publicId],
    ["shop_domain", shopDomain],
    ["timestamp", timestamp],
    ["user_message", user_message],
    ["shopper_gender", shopper_gender],
    ["chart_gender_scope", chart_gender_scope],
  ];

  const withCollections = [
    ["collection_handles", collection_handles],
    ...withGender,
  ];

  const legacy = [
    ["collection_type", collection_type],
    ["exclude_handle", exclude_handle],
    ["product_name", product_name],
    ["public_id", publicId],
    ["shop_domain", shopDomain],
    ["timestamp", timestamp],
    ["user_message", user_message],
  ];

  return [join(withCollections), join(withGender), join(legacy)];
}

/**
 * Verifica assinatura HMAC dos pedidos do widget.
 * Se WIDGET_CATALOG_HMAC_SECRET não estiver definido: em desenvolvimento aceita;
 * em produção rejeita.
 */
export function verifyCatalogSearchSignature(params) {
  const secret = getWidgetCatalogSecret();
  const isProd = process.env.NODE_ENV === "production";

  const shopDomain = String(params.shop_domain || "").trim();
  const publicId = String(params.public_id || "").trim();
  const timestamp = String(params.timestamp || "").trim();
  const signature = String(params.signature || "").trim();

  if (!shopDomain || !publicId || !timestamp || !signature) {
    return { ok: false, reason: "missing_params" };
  }

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) {
    return { ok: false, reason: "bad_timestamp" };
  }
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > MAX_SKEW_SEC) {
    return { ok: false, reason: "timestamp_skew" };
  }

  if (!secret) {
    if (isProd) {
      return { ok: false, reason: "server_misconfigured" };
    }
    return { ok: true, shopDomain, publicId };
  }

  const stylistTail = [
    `country_code=${String(params.country_code || "")}`,
    `occasion_ids=${String(params.occasion_ids || "")}`,
    `gift_recipient=${String(params.gift_recipient || "")}`,
    `store_audience=${String(params.store_audience || "")}`,
    `effective_search_gender=${String(params.effective_search_gender || "")}`,
    `exclude_handles=${String(params.exclude_handles || "")}`,
    `sort_price_asc=${String(params.sort_price_asc || "0")}`,
    `search_terms_boost=${String(params.search_terms_boost || "")}`,
  ].join("|");

  const stylistTailV2 = `${stylistTail}|price_band=${String(params.price_band || "")}|store_profile_source=${String(params.store_profile_source || "")}`;
  const stylistTailV3 = `${stylistTailV2}|style_intent=${String(params.style_intent || "")}`;

  const canonicalBase = [
    `collection_handles=${String(params.collection_handles || "")}`,
    `collection_type=${String(params.collection_type || "")}`,
    `exclude_handle=${String(params.exclude_handle || "")}`,
    `product_name=${String(params.product_name || "")}`,
    `public_id=${publicId}`,
    `shop_domain=${shopDomain}`,
    `timestamp=${timestamp}`,
    `user_message=${String(params.user_message || "")}`,
    `shopper_gender=${String(params.shopper_gender || "")}`,
    `chart_gender_scope=${String(params.chart_gender_scope || "")}`,
  ].join("|");

  const canonicalStylist = `${canonicalBase}|${stylistTail}`;
  const canonicalStylistV2 = `${canonicalBase}|${stylistTailV2}`;
  const canonicalStylistV3 = `${canonicalBase}|${stylistTailV3}`;
  const expectedBase = hmacHex(secret, canonicalBase);
  const expectedStylist = hmacHex(secret, canonicalStylist);
  const expectedStylistV2 = hmacHex(secret, canonicalStylistV2);
  const expectedStylistV3 = hmacHex(secret, canonicalStylistV3);
  if (
    !timingSafeEqual(expectedBase, signature) &&
    !timingSafeEqual(expectedStylist, signature) &&
    !timingSafeEqual(expectedStylistV2, signature) &&
    !timingSafeEqual(expectedStylistV3, signature)
  ) {
    return { ok: false, reason: "bad_signature" };
  }

  return { ok: true, shopDomain, publicId };
}

const SUGGESTION_EVENT_TYPES = new Set(["impression", "stylist_click", "atc"]);

/**
 * Assinatura HMAC para POST /api/widget/suggestion-events (canonical distinta do catalog-search).
 */
export function buildSuggestionEventCanonical(params) {
  const event = String(params.event || "").trim();
  const shopDomain = String(params.shop_domain || "").trim();
  const publicId = String(params.public_id || "").trim();
  const timestamp = String(params.timestamp || "").trim();
  const impressionId = String(params.impression_id || "").trim();
  const anchorHandle = String(params.anchor_handle || "").trim();

  if (!SUGGESTION_EVENT_TYPES.has(event)) {
    return null;
  }

  if (event === "impression") {
    const suggestedHandles = String(params.suggested_handles || "");
    return [
      "suggestion_event_v1",
      `event=${event}`,
      `anchor_handle=${anchorHandle}`,
      `impression_id=${impressionId}`,
      `public_id=${publicId}`,
      `shop_domain=${shopDomain}`,
      `suggested_handles=${suggestedHandles}`,
      `timestamp=${timestamp}`,
    ].join("|");
  }

  const suggestedHandle = String(params.suggested_handle || "").trim();
  return [
    "suggestion_event_v1",
    `event=${event}`,
    `anchor_handle=${anchorHandle}`,
    `impression_id=${impressionId}`,
    `public_id=${publicId}`,
    `shop_domain=${shopDomain}`,
    `suggested_handle=${suggestedHandle}`,
    `timestamp=${timestamp}`,
  ].join("|");
}

export function verifySuggestionEventSignature(params) {
  const secret = getWidgetCatalogSecret();
  const isProd = process.env.NODE_ENV === "production";

  const shopDomain = String(params.shop_domain || "").trim();
  const publicId = String(params.public_id || "").trim();
  const timestamp = String(params.timestamp || "").trim();
  const signature = String(params.signature || "").trim();
  const event = String(params.event || "").trim();

  if (!shopDomain || !publicId || !timestamp || !signature || !event) {
    return { ok: false, reason: "missing_params" };
  }

  if (!SUGGESTION_EVENT_TYPES.has(event)) {
    return { ok: false, reason: "bad_event" };
  }

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) {
    return { ok: false, reason: "bad_timestamp" };
  }
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > MAX_SKEW_SEC) {
    return { ok: false, reason: "timestamp_skew" };
  }

  if (!secret) {
    if (isProd) {
      return { ok: false, reason: "server_misconfigured" };
    }
    return { ok: true, shopDomain, publicId, event };
  }

  const canonical = buildSuggestionEventCanonical(params);
  if (!canonical) {
    return { ok: false, reason: "bad_event" };
  }

  const expected = hmacHex(secret, canonical);
  if (!timingSafeEqual(expected, signature)) {
    return { ok: false, reason: "bad_signature" };
  }

  return { ok: true, shopDomain, publicId, event };
}

export function verifyProductByHandleSignature(params) {
  const secret = getWidgetCatalogSecret();
  const isProd = process.env.NODE_ENV === "production";

  const shopDomain = String(params.shop_domain || "").trim();
  const publicId = String(params.public_id || "").trim();
  const handle = String(params.handle || "").trim();
  const timestamp = String(params.timestamp || "").trim();
  const signature = String(params.signature || "").trim();

  if (!shopDomain || !publicId || !handle || !timestamp || !signature) {
    return { ok: false, reason: "missing_params" };
  }

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) {
    return { ok: false, reason: "bad_timestamp" };
  }
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > MAX_SKEW_SEC) {
    return { ok: false, reason: "timestamp_skew" };
  }

  if (!secret) {
    if (isProd) {
      return { ok: false, reason: "server_misconfigured" };
    }
    return { ok: true, shopDomain, publicId, handle };
  }

  const canonical = [
    `handle=${handle}`,
    `public_id=${publicId}`,
    `shop_domain=${shopDomain}`,
    `timestamp=${timestamp}`,
  ].join("|");

  const expected = hmacHex(secret, canonical);
  if (!timingSafeEqual(expected, signature)) {
    return { ok: false, reason: "bad_signature" };
  }

  return { ok: true, shopDomain, publicId, handle };
}

export function parseFormBodyToObject(formData) {
  const o = {};
  for (const [k, v] of formData.entries()) {
    if (typeof v === "string") {
      o[k] = v;
    }
  }
  return o;
}
