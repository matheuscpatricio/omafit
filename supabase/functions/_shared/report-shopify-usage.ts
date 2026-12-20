/**
 * Avisa a app Shopify de que uma imagem de try-on foi gerada.
 * Falha de cobrança não pode falhar o try-on: quem chama este helper
 * envolve a chamada em try/catch e só registra o erro.
 *
 * Estas funções são chamadas pelo navegador da loja. Não exigem
 * OMAFIT_EDGE_SECRET (esse segredo é só para funções que a Railway chama).
 */
export const DEFAULT_SHOPIFY_APP_URL = "https://omafit-production.up.railway.app";

export async function reportShopifyTryOnUsage(shopDomain: string, logLabel: string): Promise<void> {
  const domain = String(shopDomain || "").trim();
  if (!domain) return;

  const appUrl = (Deno.env.get("SHOPIFY_APP_URL") || DEFAULT_SHOPIFY_APP_URL).replace(/\/$/, "");
  const billingSecret = String(Deno.env.get("BILLING_INTERNAL_SECRET") || "").trim();
  if (!billingSecret) {
    console.warn(`[Billing] BILLING_INTERNAL_SECRET ausente; ${logLabel} segue sem o header de cobrança.`);
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (billingSecret) {
    headers["x-omafit-billing-secret"] = billingSecret;
  }

  const billingResponse = await fetch(`${appUrl}/api/billing/usage`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      shopDomain: domain,
      imagesCount: 1,
    }),
  });

  if (billingResponse.ok) {
    const billingResult = await billingResponse.json().catch(() => ({}));
    console.log(`[Billing] Uso registrado (${logLabel}):`, billingResult);
    return;
  }

  const errorText = await billingResponse.text().catch(() => "");
  console.error(
    `[Billing] Erro ao registrar uso (${logLabel}):`,
    errorText || billingResponse.status,
  );
}
