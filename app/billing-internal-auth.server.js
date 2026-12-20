/**
 * Autenticação das rotas de usage billing (server-to-server).
 * Falha fechada: sem BILLING_INTERNAL_SECRET a rota não cobra.
 * O segredo é próprio desta rota. Não aceita SUPABASE_SERVICE_ROLE_KEY.
 */
import crypto from "crypto";

/** Uma imagem por chamada — o try-on real registra uma geração por vez. */
export const MAX_BILLING_IMAGES_PER_CALL = 1;

const SHOP_DOMAIN_RE = /^[a-z0-9][a-z0-9.-]{0,253}[a-z0-9]$/;

export function secretsMatch(provided, expected) {
  const a = crypto.createHash("sha256").update(String(provided ?? ""), "utf8").digest();
  const b = crypto.createHash("sha256").update(String(expected ?? ""), "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

function presentedSecrets(request) {
  const auth = String(request.headers.get("Authorization") || "").trim();
  const header = String(request.headers.get("x-omafit-billing-secret") || "").trim();
  const bearer = /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, "").trim() : "";
  return { header, bearer };
}

/**
 * @param {Request} request
 * @returns {{ ok: true } | { ok: false, status: number, error: string }}
 */
export function verifyBillingInternalRequest(request) {
  const expected = String(process.env.BILLING_INTERNAL_SECRET || "").trim();
  if (!expected) {
    return { ok: false, status: 503, error: "billing_not_configured" };
  }

  const { header, bearer } = presentedSecrets(request);
  const headerOk = secretsMatch(header, expected);
  const bearerOk = secretsMatch(bearer, expected);
  if (!headerOk && !bearerOk) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  return { ok: true };
}

/**
 * Chave de idempotência derivada do contador que o servidor acabou de gravar.
 * O corpo do pedido não escolhe preço, limite nem esta chave.
 * @param {string} shopDomain
 * @param {number} monthUsed
 */
export function buildUsageIdempotencyKey(shopDomain, monthUsed) {
  const shop = String(shopDomain || "").trim().toLowerCase();
  const used = Math.floor(Number(monthUsed) || 0);
  return `omafit-usage:${shop}:${used}`;
}

/**
 * @param {Record<string, unknown>} body
 * @returns {{ ok: true, shopDomain: string, imagesCount: number } | { ok: false, status: number, error: string }}
 */
export function parseBillingUsageRequest(body) {
  const shopDomain = String(body?.shopDomain || body?.shop_domain || "")
    .trim()
    .toLowerCase();
  if (!shopDomain || !SHOP_DOMAIN_RE.test(shopDomain) || shopDomain.includes("..")) {
    return { ok: false, status: 400, error: "shopDomain is required" };
  }

  const rawCount = body?.imagesCount ?? body?.images_count;
  if (rawCount == null || rawCount === "") {
    return { ok: true, shopDomain, imagesCount: 1 };
  }
  const imagesCount = Number(rawCount);
  if (!Number.isInteger(imagesCount) || imagesCount !== MAX_BILLING_IMAGES_PER_CALL) {
    return { ok: false, status: 400, error: "images_count_exceeds_cap" };
  }
  return { ok: true, shopDomain, imagesCount };
}
