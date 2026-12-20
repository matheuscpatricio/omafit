/**
 * Assinatura da App Proxy da Shopify.
 * A loja pede https://{loja}/apps/omafit/... e a Shopify encaminha para este app
 * com shop, timestamp e signature. O segredo é SHOPIFY_API_SECRET, que não vai no tema.
 *
 * https://shopify.dev/docs/apps/build/online-store/displaying-data-on-a-page/app-proxies
 */
import crypto from "crypto";
import { normalizeMyshopifyDomain } from "./widget-shop-admin.server.js";

const MAX_SKEW_SEC = 300;

function secretsMatch(provided, expected) {
  const a = crypto.createHash("sha256").update(String(provided ?? ""), "utf8").digest();
  const b = crypto.createHash("sha256").update(String(expected ?? ""), "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Mensagem HMAC da App Proxy: parâmetros (exceto signature) em ordem alfabética,
 * no formato key=value, sem separador entre pares. Valores repetidos juntam com vírgula.
 * @param {URLSearchParams} searchParams
 */
export function buildAppProxyMessage(searchParams) {
  const grouped = new Map();
  for (const [key, value] of searchParams.entries()) {
    if (key === "signature") continue;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(value);
  }
  return [...grouped.keys()]
    .sort()
    .map((key) => `${key}=${grouped.get(key).join(",")}`)
    .join("");
}

/**
 * @param {Request} request
 * @returns {{ ok: true, shop: string } | { ok: false, reason: string }}
 */
export function verifyShopifyAppProxy(request) {
  const secret = String(process.env.SHOPIFY_API_SECRET || "").trim();
  if (!secret) return { ok: false, reason: "proxy_not_configured" };

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return { ok: false, reason: "bad_url" };
  }

  const signature = String(url.searchParams.get("signature") || "").trim();
  const shop = normalizeMyshopifyDomain(url.searchParams.get("shop") || "");
  const timestamp = Number(url.searchParams.get("timestamp") || "");
  if (!signature || !shop || !Number.isFinite(timestamp)) {
    return { ok: false, reason: "missing_proxy_params" };
  }

  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > MAX_SKEW_SEC) {
    return { ok: false, reason: "timestamp_skew" };
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(buildAppProxyMessage(url.searchParams), "utf8")
    .digest("hex");
  if (!secretsMatch(expected, signature)) {
    return { ok: false, reason: "bad_proxy_signature" };
  }
  return { ok: true, shop };
}

export function legacyStorefrontAuthEnabled() {
  return String(process.env.WIDGET_STOREFRONT_LEGACY_AUTH || "").trim().toLowerCase() !== "off";
}

/**
 * App Proxy válida e a loja do pedido é a loja assinada pela Shopify.
 * mismatch: a assinatura é de outra loja — não cair no modo legado.
 * @param {Request} request
 * @param {string} claimedShop
 * @returns {{ shop: string } | { mismatch: true } | null}
 */
export function proxyShopIfValid(request, claimedShop) {
  const proxy = verifyShopifyAppProxy(request);
  if (!proxy.ok) return null;
  const claimed = normalizeMyshopifyDomain(claimedShop);
  if (!claimed || claimed !== proxy.shop) return { mismatch: true };
  return { shop: proxy.shop };
}
