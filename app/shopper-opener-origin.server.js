/**
 * Assinatura curta que prende o retorno do login do shopper à origem da vitrine.
 * A App Proxy da Shopify prova que o pedido saiu da loja; o callback só entrega
 * a sessão para essa origem.
 */
import crypto from "node:crypto";

const MAX_AGE_MS = 10 * 60 * 1000;

function signingSecret() {
  return String(process.env.SHOPIFY_API_SECRET || "").trim();
}

export function normalizeShopperOrigin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    if (url.origin === "null") return null;
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol === "http:" && !local) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function normalizeShopperDomain(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
}

function payload(shopDomain, origin, nonce, exp) {
  return `v1|${shopDomain}|${origin}|${nonce}|${exp}`;
}

export function signShopperOpenerOrigin({ shopDomain, origin, nonce, now = Date.now() }) {
  const secret = signingSecret();
  const shop = normalizeShopperDomain(shopDomain);
  const cleanOrigin = normalizeShopperOrigin(origin);
  const cleanNonce = String(nonce || "").trim();
  if (!secret || !shop || !cleanOrigin || cleanNonce.length < 16) return null;
  const exp = now + MAX_AGE_MS;
  const sig = crypto.createHmac("sha256", secret).update(payload(shop, cleanOrigin, cleanNonce, exp)).digest("hex");
  return { signature: `${exp}.${sig}`, exp };
}

export function verifyShopperOpenerOrigin({ shopDomain, origin, nonce, signature, now = Date.now() }) {
  const secret = signingSecret();
  const shop = normalizeShopperDomain(shopDomain);
  const cleanOrigin = normalizeShopperOrigin(origin);
  const cleanNonce = String(nonce || "").trim();
  const raw = String(signature || "").trim();
  if (!secret || !shop || !cleanOrigin || cleanNonce.length < 16 || !raw.includes(".")) return false;
  const dot = raw.indexOf(".");
  const exp = Number(raw.slice(0, dot));
  const sig = raw.slice(dot + 1);
  if (!Number.isFinite(exp) || exp < now || exp > now + MAX_AGE_MS + 60_000) return false;
  if (!/^[a-f0-9]{64}$/.test(sig)) return false;
  const expected = crypto.createHmac("sha256", secret).update(payload(shop, cleanOrigin, cleanNonce, exp)).digest("hex");
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Origem cujo host é o próprio domínio da loja, sem assinatura da App Proxy. */
export function originMatchesShopDomain(origin, shopDomain) {
  const cleanOrigin = normalizeShopperOrigin(origin);
  const shop = normalizeShopperDomain(shopDomain);
  if (!cleanOrigin || !shop) return false;
  try {
    const host = new URL(cleanOrigin).hostname.toLowerCase();
    return host === shop || host === `www.${shop}` || shop === `www.${host}`;
  } catch {
    return false;
  }
}
