export { headers } from "../security-headers.js";
import { unauthenticated } from "../shopify.server";
import {
  verifyCatalogSearchSignature,
  parseFormBodyToObject,
  jsonWithCors,
  getWidgetCatalogCorsHeaders,
} from "../widget-catalog-auth.server";
import prisma from "../db.server";
import { runStylistCatalogSearch } from "../stylist/catalog.server.js";
import {
  getShopifyAdminForWidget,
  publicIdMatchesShop,
} from "../widget-shop-admin.server";
import { proxyShopIfValid } from "../widget-app-proxy.server";
import { enforceWidgetRateLimit } from "../widget-rate-limit.server";
import { shopHasStylistConsultantAccess } from "../shop-billing-plan.server";

export async function action({ request }) {
  const corsHeaders = (data, status = 200) => jsonWithCors(data, request, { status });

  try {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: getWidgetCatalogCorsHeaders(request) });
  }

  if (request.method !== "POST") {
    return corsHeaders({ error: "method_not_allowed" }, 405);
  }

  let params;
  try {
    const ct = request.headers.get("content-type") || "";
    if (ct.includes("application/x-www-form-urlencoded")) {
      const fd = await request.formData();
      params = parseFormBodyToObject(fd);
    } else {
      const body = await request.json().catch(() => ({}));
      params = body;
    }
  } catch {
    return corsHeaders({ candidates: [], error: "invalid_body" }, 400);
  }

  const claimedShop = String(params.shop_domain || "").trim();
  const limited = enforceWidgetRateLimit(request, claimedShop, {
    shopLimit: { scope: "catalog", limit: 30 },
    ipLimit: { scope: "catalog", limit: 60 },
  });
  if (!limited.ok) {
    return corsHeaders({ candidates: [], error: "rate_limited" }, 429);
  }

  const proxied = proxyShopIfValid(request, claimedShop);
  if (proxied?.mismatch) {
    return corsHeaders({ candidates: [], error: "shop_mismatch" }, 401);
  }

  let v;
  if (proxied?.shop) {
    const publicId = String(params.public_id || "").trim();
    if (!publicId) {
      return corsHeaders({ candidates: [], error: "missing_params" }, 401);
    }
    v = { ok: true, shopDomain: proxied.shop, publicId };
  } else {
    v = verifyCatalogSearchSignature(params);
    if (!v.ok) {
      return corsHeaders({ candidates: [], error: v.reason || "unauthorized" }, 401);
    }
  }

  const publicIdOk = await publicIdMatchesShop(v.publicId, v.shopDomain);
  if (!publicIdOk) {
    return corsHeaders({ candidates: [], error: "shop_public_id_mismatch" }, 400);
  }

  const stylistAllowed = await shopHasStylistConsultantAccess(v.shopDomain);
  if (!stylistAllowed) {
    return corsHeaders({ candidates: [], error: "plan_required", stylist_mode: false }, 403);
  }

  const adminResult = await getShopifyAdminForWidget(prisma, unauthenticated, v.shopDomain);
  if (!adminResult.ok) {
    console.error("[api.widget.catalog-search] no_session", {
      shop: v.shopDomain,
      reason: adminResult.reason,
    });
    return corsHeaders({ candidates: [], error: "no_session" });
  }

  try {
    const { candidates, scoredTop, storeProfile, diagnostics } = await runStylistCatalogSearch({
      prisma,
      admin: adminResult.admin,
      shopDomain: v.shopDomain,
      params,
    });
    const {
      excludeHandle,
      collectionHandles,
      resolvedCollectionHandles,
      queries,
      targetGender,
      effectiveSearchGender,
      chartGenderScope,
      shopperGender,
      safeCollection,
      candidatesRaw,
      filtered,
    } = diagnostics;

    return corsHeaders({
      candidates,
      error: null,
      scored_top: scoredTop,
      store_profile: storeProfile,
    });
  } catch (err) {
    console.error("[api.widget.catalog-search]", err);
    return corsHeaders({ candidates: [], error: "catalog_search_failed" });
  }
  } catch (err) {
    console.error("[api.widget.catalog-search] unhandled", err);
    return corsHeaders({ candidates: [], error: "server_error" }, 500);
  }
}

export async function loader({ request }) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: getWidgetCatalogCorsHeaders(request) });
  }
  return jsonWithCors({ error: "use_post" }, request, { status: 405 });
}
