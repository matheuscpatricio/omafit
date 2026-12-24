export { headers } from "../security-headers.js";
/**
 * GET /api/analytics/summary?days=30
 * Returns unified product-level analytics summary:
 * { periodDays, currency, kpis, productHeatmap, topProducts, audienceProfile }
 */
import { authenticate } from "../shopify.server";
import { ensureShopHasActiveBilling } from "../billing-access.server";
import { getShopifyAnalyticsSummary } from "../analytics.server.js";

export async function loader({ request }) {
  try {
    const { admin, session } = await authenticate.admin(request);
    const shopDomain = String(session?.shop || "").trim().toLowerCase();
    if (!shopDomain) {
      return Response.json({ error: "shop is required" }, { status: 401 });
    }
    const check = await ensureShopHasActiveBilling(admin, shopDomain);
    if (!check.active) {
      return Response.json({ error: "billing_inactive" }, { status: 402 });
    }

    const url = new URL(request.url);
    const rawDays = url.searchParams.get("days") || url.searchParams.get("period") || "30";
    const periodDays = Math.min(365, Math.max(1, parseInt(rawDays, 10) || 30));

    const summary = await getShopifyAnalyticsSummary({
      admin,
      shopDomain,
      periodDays,
    });

    return Response.json(summary);
  } catch (err) {
    if (err instanceof Response) {
      return err.status >= 300 && err.status < 400
        ? err
        : new Response(null, { status: err.status === 403 ? 403 : 401 });
    }
    console.error("[api.analytics.summary]", err);
    return Response.json({ error: "Failed to build analytics summary" }, { status: 500 });
  }
}
