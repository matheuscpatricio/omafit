/**
 * Configuração do catálogo Omafit no widget (alinhada com Railway + Supabase).
 *
 * Segredo HMAC: use `VITE_OMAFIT_WIDGET_HMAC_SECRET` ou o alias `VITE_WIDGET_CATALOG_HMAC_SECRET`
 * (mesmo valor que `WIDGET_CATALOG_HMAC_SECRET` / `OMAFIT_WIDGET_HMAC_SECRET` na app Omafit).
 */
export function getOmafitCatalogRuntimeConfig(): {
  baseUrl: string;
  secret: string;
  isReady: boolean;
} {
  const proxyBase =
    typeof window !== 'undefined' &&
    (window as Window & { __OMAFIT_WIDGET_API_BASE__?: string }).__OMAFIT_WIDGET_API_BASE__
      ? String(
          (window as Window & { __OMAFIT_WIDGET_API_BASE__?: string }).__OMAFIT_WIDGET_API_BASE__
        )
          .trim()
          .replace(/\/$/, '')
      : '';
  const fallbackBase = String(
    import.meta.env.VITE_OMAFIT_APP_URL || 'https://omafit-production.up.railway.app'
  )
    .trim()
    .replace(/\/$/, '');
  const baseUrl = proxyBase || fallbackBase;
  const secret = proxyBase ? 'proxy' : '';

  return {
    baseUrl,
    secret,
    isReady: Boolean(baseUrl && proxyBase),
  };
}
