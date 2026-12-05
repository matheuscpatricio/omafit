/**
 * authenticate.admin / authenticate.webhook lançam um Response quando a sessão
 * ou o HMAC falham. O catch da rota não pode transformar isso em HTTP 500.
 * Redirecionamento (3xx) volta intacto, para o admin embutido continuar abrindo.
 * @param {unknown} error
 * @returns {Response | null}
 */
export function adminAuthFailureResponse(error) {
  if (!(error instanceof Response)) return null;
  if (error.status >= 300 && error.status < 400) return error;
  const status = error.status === 403 ? 403 : 401;
  return new Response(null, { status });
}
