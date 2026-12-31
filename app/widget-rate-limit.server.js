/**
 * Limite em memória por processo. Não substitui um limite compartilhado entre
 * réplicas, e já reduz rajada contra a Admin API e a captura de e-mail.
 */
const buckets = new Map();

export function clientIp(request) {
  const hops = String(request.headers.get("x-forwarded-for") || "")
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean);
  // O proxy confiável acrescenta o endereço visto por ele no fim da lista.
  // O primeiro salto pode ser escrito pelo cliente.
  const forwarded = hops.length ? hops[hops.length - 1] : "";
  return (
    forwarded ||
    String(request.headers.get("x-real-ip") || "").trim() ||
    "unknown"
  );
}

/**
 * @param {{ key: string, limit: number, windowMs: number, now?: number }} params
 * @returns {{ ok: true } | { ok: false, retryAfterSec: number }}
 */
export function consumeRateLimit({ key, limit, windowMs, now = Date.now() }) {
  const id = String(key || "");
  const previous = buckets.get(id) || [];
  const fresh = previous.filter((stamp) => now - stamp < windowMs);
  if (fresh.length >= limit) {
    buckets.set(id, fresh);
    const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - fresh[0])) / 1000));
    return { ok: false, retryAfterSec };
  }
  fresh.push(now);
  buckets.set(id, fresh);
  return { ok: true };
}

export function resetRateLimitsForTests() {
  buckets.clear();
}

const WINDOW_MS = 60_000;

export function enforceWidgetRateLimit(request, shopDomain, { shopLimit, ipLimit }) {
  const ip = clientIp(request);
  const ipHit = consumeRateLimit({
    key: `ip:${ipLimit.scope}:${ip}`,
    limit: ipLimit.limit,
    windowMs: WINDOW_MS,
  });
  if (!ipHit.ok) return ipHit;
  const shop = String(shopDomain || "").trim().toLowerCase();
  if (!shop) return { ok: true };
  return consumeRateLimit({
    key: `shop:${shopLimit.scope}:${shop}`,
    limit: shopLimit.limit,
    windowMs: WINDOW_MS,
  });
}
