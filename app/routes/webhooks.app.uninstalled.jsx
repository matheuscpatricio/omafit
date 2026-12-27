export { headers } from "../security-headers.js";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { adminAuthFailureResponse } from "../admin-auth-response.server.js";
import { deactivateShop } from "../privacy-erasure.server.js";
import { storefrontCache } from "../storefront-cache.server.js";

export const action = async ({ request }) => {
  let shop;
  let session;
  let topic;
  try {
    const result = await authenticate.webhook(request);
    if (result instanceof Response) {
      return adminAuthFailureResponse(result) || new Response(null, { status: 401 });
    }
    shop = result.shop;
    session = result.session;
    topic = result.topic;
  } catch (error) {
    const authResponse = adminAuthFailureResponse(error);
    if (authResponse) return authResponse;
    console.error("[Webhook] HMAC verification failed");
    return new Response(null, { status: 401 });
  }

  console.log(`[Webhook] Received ${topic} webhook for ${shop}`);
  if (shop) storefrontCache.invalidateShop(shop);

  if (session && shop) {
    await db.session.deleteMany({ where: { shop } });
  }

  try {
    await deactivateShop(shop);
    console.log(`[Webhook] Loja ${shop} marcada como inativa`);
  } catch (error) {
const __authResponse = error instanceof Response
      ? (error.status >= 300 && error.status < 400
          ? error
          : new Response(null, { status: error.status === 403 ? 403 : 401 }))
      : null;
    if (__authResponse) return __authResponse;
        console.error("[Webhook] Falha ao desativar a loja:", error?.message || error);
    return new Response("Internal Server Error", { status: 500 });
  }

  return new Response();
};
