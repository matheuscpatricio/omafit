export { headers } from "../security-headers.js";
/**
 * POST /api/billing/usage
 *
 * Registra uso de try-on e cria cobrança on-demand / extra na Shopify.
 * Chamado pela edge function de try-on depois de gerar a imagem.
 *
 * Body: { "shopDomain": "loja.myshopify.com", "imagesCount": 1 }
 *
 * Auth: header x-omafit-billing-secret ou Authorization: Bearer
 * com BILLING_INTERNAL_SECRET (segredo próprio, não a service role).
 * Sem o segredo configurado a rota responde 503 e não cobra.
 * imagesUsed, planLimit e pricePerExtra enviados pelo cliente são ignorados.
 */

import { unauthenticated } from "../shopify.server";
import {
  registerTryOnImageUsage,
  verifyBillingInternalRequest,
} from "../billing-register-usage.server";
import { parseBillingUsageRequest } from "../billing-internal-auth.server";

function billingAuthResponse(auth) {
  if (auth.ok) return null;
  return Response.json({ success: false, error: auth.error }, { status: auth.status });
}

export async function action({ request }) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const auth = verifyBillingInternalRequest(request);
  const denied = billingAuthResponse(auth);
  if (denied) return denied;

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = parseBillingUsageRequest(body);
    if (!parsed.ok) {
      return Response.json({ success: false, error: parsed.error }, { status: parsed.status });
    }

    console.log("[API Usage] Registering usage:", {
      shopDomain: parsed.shopDomain,
      imagesCount: parsed.imagesCount,
    });

    const { admin } = await unauthenticated.admin(parsed.shopDomain);
    const result = await registerTryOnImageUsage(admin, parsed.shopDomain, parsed.imagesCount);

    if (!result.success) {
      const status = result.error === "shop_not_found" ? 404 : 400;
      return Response.json(
        { success: false, error: result.error || "usage_rejected" },
        { status },
      );
    }

    return Response.json({
      success: true,
      billed: result.billed,
      billedCount: result.billedCount,
      amount: result.amount,
      currency: result.currency,
      imagesCount: result.imagesCount,
      imagesUsedMonth: result.imagesUsedMonth,
      freeImagesUsed: result.freeImagesUsed,
      usageRecordIds: result.usageRecordIds,
      reason: result.reason,
      plan: result.plan,
      message: result.billed
        ? `Cobrança registrada: $${result.amount} ${result.currency}`
        : result.reason === "enterprise"
          ? "Enterprise — sem cobrança extra"
          : "Uso registrado dentro do limite ou grátis",
    });
  } catch (err) {
    if (err instanceof Response) {
      return new Response(null, { status: err.status === 403 ? 403 : 401 });
    }
    console.error("[API Usage] Error:", err);
    return Response.json({ success: false, error: "Failed to register usage" }, { status: 500 });
  }
}
