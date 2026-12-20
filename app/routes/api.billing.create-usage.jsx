export { headers } from "../security-headers.js";
/**
 * POST /api/billing/create-usage
 *
 * Mesmo registro de uso de POST /api/billing/usage.
 * Preço, limite e contador vêm do servidor (shopify_shops + plano).
 * Campos imagesUsed, planLimit e pricePerExtra do corpo são ignorados.
 *
 * Auth: BILLING_INTERNAL_SECRET (header x-omafit-billing-secret ou Bearer).
 */

import { unauthenticated } from "../shopify.server";
import {
  registerTryOnImageUsage,
  verifyBillingInternalRequest,
} from "../billing-register-usage.server";
import { parseBillingUsageRequest } from "../billing-internal-auth.server";

export async function action({ request }) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const auth = verifyBillingInternalRequest(request);
  if (!auth.ok) {
    return Response.json({ success: false, error: auth.error }, { status: auth.status });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const parsed = parseBillingUsageRequest(body);
    if (!parsed.ok) {
      return Response.json({ success: false, error: parsed.error }, { status: parsed.status });
    }

    const { admin } = await unauthenticated.admin(parsed.shopDomain);
    const registered = await registerTryOnImageUsage(admin, parsed.shopDomain, parsed.imagesCount);
    if (!registered.success) {
      const status = registered.error === "shop_not_found" ? 404 : 400;
      return Response.json(
        { success: false, error: registered.error || "usage_rejected" },
        { status },
      );
    }

    return Response.json({
      success: true,
      created: Boolean(registered.billed),
      usageRecordId: registered.usageRecordIds?.[0] || null,
      price: registered.amount,
      currency: registered.currency || "USD",
      extraImages: registered.billedCount || 0,
      mode: "register",
      billed: registered.billed,
      imagesCount: registered.imagesCount,
      imagesUsedMonth: registered.imagesUsedMonth,
      reason: registered.reason,
    });
  } catch (err) {
    if (err instanceof Response) {
      return new Response(null, { status: err.status === 403 ? 403 : 401 });
    }
    console.error("[API Create Usage] Error:", err);
    return Response.json({ success: false, error: "Failed to create usage charge" }, { status: 500 });
  }
}
