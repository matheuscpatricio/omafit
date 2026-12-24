export { headers } from "../security-headers.js";
import { authenticate } from "../shopify.server";
import { ensureShopHasActiveBilling } from "../billing-access.server";
import { shopHasWhatsappMarketingAccess } from "../shop-whatsapp-marketing-access.server.js";
import { sendManualReengagement } from "../reengagement.server.js";

export async function action({ request }) {
  if (request.method !== "POST") {
    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }
  const { admin, session } = await authenticate.admin(request);
  const check = await ensureShopHasActiveBilling(admin, session.shop);
  if (!check.active) {
    return Response.json({ error: "billing_inactive" }, { status: 402 });
  }
  const hasAccess = await shopHasWhatsappMarketingAccess(session.shop);
  if (!hasAccess) {
    return Response.json({ error: "plan_required" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const appUrl = String(process.env.SHOPIFY_APP_URL || new URL(request.url).origin || "").replace(/\/$/, "");
  const result = await sendManualReengagement({
    shopDomain: session.shop,
    abandonedTryonId: String(body.abandonedTryonId || ""),
    channel: String(body.channel || "whatsapp"),
    deliveryMode: String(body.deliveryMode || "manual"),
    subject: String(body.subject || ""),
    message: String(body.message || ""),
    couponCode: String(body.couponCode || ""),
    confirmResend: Boolean(body.confirmResend),
    sentBy: session.onlineAccessInfo?.associated_user?.email || session.shop || "merchant",
    appUrl,
  });

  return Response.json(result, { status: result.ok ? 200 : 400 });
}
