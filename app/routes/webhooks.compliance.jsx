export { headers } from "../security-headers.js";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { adminAuthFailureResponse } from "../admin-auth-response.server.js";
import {
  deleteCustomerData,
  deleteShopData,
  exportCustomerData,
} from "../privacy-erasure.server.js";

/**
 * Webhooks de conformidade. HMAC inválido responde 401.
 * Falha ao apagar ou exportar responde 500 para a Shopify reenviar.
 */
export const action = async ({ request }) => {
  let webhookData;
  try {
    webhookData = await authenticate.webhook(request);
    if (webhookData instanceof Response) {
      return adminAuthFailureResponse(webhookData) || new Response(null, { status: 401 });
    }
  } catch (error) {
    const authResponse = adminAuthFailureResponse(error);
    if (authResponse) return authResponse;
    console.error("[Compliance Webhook] HMAC verification failed");
    return new Response(null, { status: 401 });
  }

  try {
    const { payload, shop, topic } = webhookData;
    console.log(`[Compliance Webhook] Received ${topic} for ${shop}`);

    switch (topic) {
      case "customers/data_request":
        await exportCustomerData(shop, payload?.customer || {}, payload?.data_request?.id);
        break;
      case "customers/redact":
        await deleteCustomerData(shop, payload?.customer || {});
        break;
      case "shop/redact":
        await deleteShopData(shop);
        if (shop) await db.session.deleteMany({ where: { shop } });
        break;
      default:
        console.warn(`[Compliance Webhook] Unknown topic: ${topic}`);
    }

    return new Response(null, { status: 200 });
  } catch (error) {
const __authResponse = error instanceof Response
      ? (error.status >= 300 && error.status < 400
          ? error
          : new Response(null, { status: error.status === 403 ? 403 : 401 }))
      : null;
    if (__authResponse) return __authResponse;
        console.error("[Compliance Webhook] processing failed:", error?.message || error);
    return new Response("Internal Server Error", { status: 500 });
  }
};
