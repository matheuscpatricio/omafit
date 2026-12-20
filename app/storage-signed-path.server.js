/** URL assinada de foto: no máximo 5 minutos, e só dentro da loja da sessão. */
export const SIGNED_URL_MAX_SECONDS = 300;

export function shopStoragePrefix(shop) {
  return String(shop || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, "");
}

export function isSafeObjectPath(path) {
  const value = String(path || "").trim();
  if (!value || value.length > 512) return false;
  if (value.includes("..") || value.startsWith("/") || value.includes("\\") || value.includes("\0")) {
    return false;
  }
  return true;
}

/**
 * O caminho tem que começar com o domínio da loja da sessão.
 * Não prefixa um caminho de outra loja.
 * @returns {string | null}
 */
export function objectPathForSessionShop(path, shop) {
  const prefix = shopStoragePrefix(shop);
  const value = String(path || "").trim();
  if (!prefix || !isSafeObjectPath(value)) return null;
  if (value === prefix || value.startsWith(`${prefix}/`)) return value;
  return null;
}

export function clampSignedUrlExpiry(raw) {
  const requested = Number(raw);
  if (!Number.isFinite(requested) || requested <= 0) return SIGNED_URL_MAX_SECONDS;
  return Math.min(SIGNED_URL_MAX_SECONDS, Math.max(60, Math.floor(requested)));
}
