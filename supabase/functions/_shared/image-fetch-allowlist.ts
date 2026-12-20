const ALLOWED_HOST_SUFFIXES = [
  '.supabase.co',
  '.supabase.in',
  '.shopify.com',
  '.shopifycdn.com',
  '.myshopify.com',
  '.myvtex.com',
  '.vtexassets.com',
  '.vteximg.com.br',
];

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
  if (host === 'omafit.co' || host === 'www.omafit.co') return true;
  return ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}
