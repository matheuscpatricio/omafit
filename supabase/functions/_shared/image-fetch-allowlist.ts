const ALLOWED_HOST_SUFFIXES = [
  '.supabase.co',
  '.supabase.in',
  '.shopify.com',
  '.shopifycdn.com',
  '.myshopify.com',
  '.myvtex.com',
  '.vtexassets.com',
  '.vteximg.com.br',
  '.mitiendanube.com',
  '.tiendanube.com',
  '.lojavirtualnuvem.com.br',
  '.nuvemshop.com.br',
];

/**
 * Upgrade protocol-relative ("//host/...") and plain "http://" image URLs to "https://".
 * Shopify og:image tags often emit http://<shop>.myshopify.com/cdn/shop/... URLs.
 * The result still has to pass isAllowedTryOnImageUrl (https only, allowed hosts).
 */
export function normalizeTryOnImageUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  const value = rawUrl.trim();
  if (value.startsWith('data:') || value.startsWith('blob:')) return rawUrl;
  if (value.startsWith('//')) return `https:${value}`;
  if (/^http:\/\//i.test(value)) return `https://${value.slice('http://'.length)}`;
  return rawUrl;
}

/** Hostname only (never path/query, so signed tokens are not logged). */
export function tryOnImageUrlHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase() || 'unknown';
  } catch {
    return 'invalid-url';
  }
}

/** Hosts the try-on worker may fetch. Blocks link-local and arbitrary URLs. */
export function isAllowedTryOnImageUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  // Never allow raw IP literals (IPv4 or IPv6); allowed sources are named CDN hosts.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[') || host.includes(':')) return false;
  if (host === 'omafit.co' || host === 'www.omafit.co') return true;
  return ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
