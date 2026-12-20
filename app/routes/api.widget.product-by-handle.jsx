export { headers } from "../security-headers.js";
import { unauthenticated } from "../shopify.server";
import {
  verifyProductByHandleSignature,
  jsonWithCors,
  getWidgetCatalogCorsHeaders,
} from "../widget-catalog-auth.server";
import { fetchProductDetailByHandle } from "../widget-catalog-search.server";
import prisma from "../db.server";
import {
  getShopifyAdminForWidget,
  publicIdMatchesShop,
} from "../widget-shop-admin.server";
import { proxyShopIfValid } from "../widget-app-proxy.server";
import { enforceWidgetRateLimit } from "../widget-rate-limit.server";

export async function loader({ request }) {
  const cors = (data, status = 200) => jsonWithCors(data, request, { status });

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: getWidgetCatalogCorsHeaders(request) });
  }

  const url = new URL(request.url);
  const params = {
    shop_domain: url.searchParams.get("shop_domain") || "",
    public_id: url.searchParams.get("public_id") || "",
    handle: url.searchParams.get("handle") || "",
    timestamp: url.searchParams.get("timestamp") || "",
    signature: url.searchParams.get("signature") || "",
  };

  const claimedShop = params.shop_domain;
  const limited = enforceWidgetRateLimit(request, claimedShop, {
    shopLimit: { scope: "product", limit: 60 },
    ipLimit: { scope: "product", limit: 120 },
  });
  if (!limited.ok) {
    return cors({ product: null, error: "rate_limited" }, 429);
  }

  const proxied = proxyShopIfValid(request, claimedShop);
  if (proxied?.mismatch) {
    return cors({ product: null, error: "shop_mismatch" }, 401);
  }

  let v;
  if (proxied?.shop) {
    const publicId = String(params.public_id || "").trim();
    const handle = String(params.handle || "").trim();
    if (!publicId || !handle) {
      return cors({ product: null, error: "missing_params" }, 401);
    }
    v = { ok: true, shopDomain: proxied.shop, publicId, handle };
  } else {
    v = verifyProductByHandleSignature(params);
    if (!v.ok) {
      return cors({ product: null, error: v.reason || "unauthorized" }, 401);
    }
  }

  const publicIdOk = await publicIdMatchesShop(v.publicId, v.shopDomain);
  if (!publicIdOk) {
    return cors(
      { product: null, error: "shop_public_id_mismatch" },
      400
    );
  }

  const adminResult = await getShopifyAdminForWidget(prisma, unauthenticated, v.shopDomain);
  if (!adminResult.ok) {
    console.error("[api.widget.product-by-handle] no_session", {
      shop: v.shopDomain,
      reason: adminResult.reason,
    });
    return cors({ product: null, error: "no_session" });
  }

  try {
    const { product, error } = await fetchProductDetailByHandle(adminResult.admin, v.handle);
    if (error) {
      return cors({ product: null, error }, 200);
    }
    return cors({ product, error: null });
  } catch (err) {
    console.error("[api.widget.product-by-handle]", err);
    return cors({ product: null, error: "catalog_search_failed" });
  }
}
