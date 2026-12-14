/**
 * Falha de assinatura de webhook vira 401.
 * Um Response que não seja recusa de autenticação é devolvido como veio.
 */
export function webhookAuthRejection(error) {
  if (error instanceof Response) {
    if (error.status === 400 || error.status === 401 || error.status === 403) {
      return new Response(null, { status: 401 });
    }
    return error;
  }
  return new Response(null, { status: 401 });
}
