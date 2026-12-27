export const TRYON_DEDUPE_VERSION = 'v1';
export const DEFAULT_TRYON_DEDUPE_TTL_DAYS = 7;

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export function normalizeClientImageHash(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  return SHA256_HEX_RE.test(trimmed) ? trimmed : null;
}

export async function sha256Hex(input: Uint8Array | string): Promise<string> {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function canonicalizeGarmentUrlForCache(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    // Drop volatile auth/signature params while keeping host + path + variant-identifying params.
    const volatileParams = new Set([
      'token',
      'signature',
      'sig',
      'expires',
      'exp',
      'x-amz-signature',
      'x-amz-credential',
      'x-amz-date',
      'x-amz-security-token',
      'x-amz-expires',
      'x-amz-signedheaders',
      'width',
      'w',
      'height',
      'h',
      'quality',
      'q',
      'format',
      'auto',
    ]);
    const kept: Array<[string, string]> = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      if (!volatileParams.has(k.toLowerCase())) {
        kept.push([k, v]);
      }
    }
    kept.sort(([a], [b]) => a.localeCompare(b));
    const query = kept.length
      ? `?${kept.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
      : '';
    return `${parsed.origin.toLowerCase()}${parsed.pathname}${query}`;
  } catch {
    return trimmed;
  }
}

export interface TryOnDedupeKeyInput {
  scopeKey: string;
  photoHash: string | null;
  productId?: string | null;
  garmentImageUrl: string;
  category: string;
}

export async function buildTryOnDedupeKey(input: TryOnDedupeKeyInput): Promise<string | null> {
  const photoHash = normalizeClientImageHash(input.photoHash);
  const scope = (input.scopeKey || '').trim().toLowerCase();
  const canonicalGarment = canonicalizeGarmentUrlForCache(input.garmentImageUrl);
  if (!photoHash || !scope || !canonicalGarment) {
    return null;
  }
  const productToken = (input.productId || '').trim();
  const categoryToken = (input.category || 'auto').trim().toLowerCase();
  const raw = [
    TRYON_DEDUPE_VERSION,
    scope,
    photoHash,
    productToken,
    canonicalGarment,
    categoryToken,
  ].join('|');
  return sha256Hex(raw);
}

export function getTryOnDedupeCutoffIso(ttlDays = DEFAULT_TRYON_DEDUPE_TTL_DAYS, nowMs = Date.now()): string {
  const safeDays = Number.isFinite(ttlDays) && ttlDays > 0 ? ttlDays : DEFAULT_TRYON_DEDUPE_TTL_DAYS;
  return new Date(nowMs - safeDays * 24 * 60 * 60 * 1000).toISOString();
}
