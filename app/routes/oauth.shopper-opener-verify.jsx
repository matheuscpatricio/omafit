import {
  originMatchesShopDomain,
  verifyShopperOpenerOrigin,
} from "../shopper-opener-origin.server.js";

export async function loader({ request }) {
  const url = new URL(request.url);
  const shopDomain = String(url.searchParams.get("shop_domain") || "").trim();
  const origin = String(url.searchParams.get("origin") || "").trim();
  const nonce = String(url.searchParams.get("nonce") || "").trim();
  const signature = String(url.searchParams.get("signature") || "").trim();

  const signedOk = verifyShopperOpenerOrigin({ shopDomain, origin, nonce, signature });
  const hostOk = !signature && originMatchesShopDomain(origin, shopDomain) && nonce.length >= 16;
  if (!signedOk && !hostOk) {
    return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
