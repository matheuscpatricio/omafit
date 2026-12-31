import { verifyShopifyAppProxy } from "../widget-app-proxy.server";
import {
  normalizeShopperOrigin,
  signShopperOpenerOrigin,
} from "../shopper-opener-origin.server.js";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

export async function loader({ request }) {
  const proxy = verifyShopifyAppProxy(request);
  if (!proxy.ok) return json({ error: "unauthorized" }, 401);

  const url = new URL(request.url);
  const origin = normalizeShopperOrigin(url.searchParams.get("origin") || "");
  const nonce = String(url.searchParams.get("nonce") || "").trim();
  if (!origin || nonce.length < 16 || nonce.length > 128) {
    return json({ error: "invalid_request" }, 400);
  }

  const signed = signShopperOpenerOrigin({
    shopDomain: proxy.shop,
    origin,
    nonce,
  });
  if (!signed) return json({ error: "not_configured" }, 503);
  return json({ signature: signed.signature, exp: signed.exp, shop_domain: proxy.shop });
}
