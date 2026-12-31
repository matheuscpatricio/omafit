export { headers } from "../security-headers.js";
import { unauthenticated } from "../shopify.server";
import {
  verifyCatalogSearchSignature,
  parseFormBodyToObject,
  jsonWithCors,
  getWidgetCatalogCorsHeaders,
} from "../widget-catalog-auth.server";
import {
  buildCatalogSearchQueries,
  runCatalogSearches,
  titleLooksDark,
  resolveCatalogSearchTargetGender,
  parseCollectionHandlesInput,
  resolveCollectionHandlesForCatalog,
  resolveCatalogAnchorMetadata,
} from "../widget-catalog-search.server";
import prisma from "../db.server";
import { rankCandidatesByLearnedBoost } from "../widget-suggestion-learn.server";
import {
  filterCandidatesByStylistParams,
  rankCandidatesForStylist,
  normalizeStyleIntent,
} from "../widget-stylist-filters.server.js";
import { resolveStoreProfileForShop } from "../widget-store-profile.server.js";
import {
  getShopifyAdminForWidget,
  publicIdMatchesShop,
} from "../widget-shop-admin.server";
import { proxyShopIfValid } from "../widget-app-proxy.server";
import { enforceWidgetRateLimit } from "../widget-rate-limit.server";
import { shopHasStylistConsultantAccess } from "../shop-billing-plan.server";
import { storefrontCache } from "../storefront-cache.server.js";

export async function action({ request }) {
  const corsHeaders = (data, status = 200, extraHeaders = undefined) => jsonWithCors(data, request, { status, headers: extraHeaders });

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
  const ipLimited = enforceWidgetRateLimit(request, "", {
    shopLimit: { scope: "catalog", limit: 30 },
    ipLimit: { scope: "catalog", limit: 60 },
  });
  if (!ipLimited.ok) {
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

  const shopLimited = enforceWidgetRateLimit(request, v.shopDomain, {
    shopLimit: { scope: "catalog", limit: 30 },
    ipLimit: { scope: "catalog-shop", limit: 1000 },
  });
  if (!shopLimited.ok) {
    return corsHeaders({ candidates: [], error: "rate_limited" }, 429);
  }

  const publicIdOk = await publicIdMatchesShop(v.publicId, v.shopDomain);
  if (!publicIdOk) {
    return corsHeaders({ candidates: [], error: "shop_public_id_mismatch" }, 400);
  }

  const stylistAllowed = await shopHasStylistConsultantAccess(v.shopDomain);
  if (!stylistAllowed) {
    return corsHeaders({ candidates: [], error: "plan_required", stylist_mode: false }, 403);
  }

  const userMessage = String(params.user_message || "").trim();
  const excludeHandle = String(params.exclude_handle || "").trim();
  const productName = String(params.product_name || "").trim();
  const collectionType = String(params.collection_type || "upper").trim().toLowerCase();
  const safeCollection =
    collectionType === "lower" || collectionType === "full" ? collectionType : "upper";
  const shopperGender = String(params.shopper_gender || "").trim();
  const chartGenderScope = String(params.chart_gender_scope || "both").trim();
  const collectionHandles = parseCollectionHandlesInput(params.collection_handles);
  const targetGender = resolveCatalogSearchTargetGender({
    shopperGender,
    chartGenderScope,
  });

  const adminResult = await getShopifyAdminForWidget(prisma, unauthenticated, v.shopDomain);
  if (!adminResult.ok) {
    console.error("[api.widget.catalog-search] no_session", {
      shop: v.shopDomain,
      reason: adminResult.reason,
    });
    return corsHeaders({ candidates: [], error: "no_session" });
  }

  try {
    const admin = adminResult.admin;
    const cacheKey = [
      "catalog-search",
      v.shopDomain.toLowerCase(),
      excludeHandle.toLowerCase(),
      safeCollection,
      targetGender,
      String(params.effective_search_gender || "").trim().toLowerCase(),
      String(params.style_intent || "").trim().toLowerCase(),
      userMessage.toLowerCase(),
      productName.toLowerCase(),
      collectionHandles.join(",").toLowerCase(),
      String(params.search_terms_boost || "").trim().toLowerCase(),
      String(params.store_audience || "").trim().toLowerCase(),
      String(params.price_band || "").trim().toLowerCase(),
      JSON.stringify([params.product_type || params.productType || "", params.product_tags || params.tags || []]),
    ].join("|");

    const { value: resultPayload, status: cacheStatus } = await storefrontCache.getOrLoad(
      v.shopDomain,
      cacheKey,
      async () => {
    const storeProfile = await resolveStoreProfileForShop(prisma, v.shopDomain, admin);
    if (
      storeProfile?.audience &&
      storeProfile.audience !== "mixed" &&
      (!String(params.store_audience || "").trim() ||
        String(params.store_audience).trim() === "unknown")
    ) {
      params.store_audience = storeProfile.audience;
    }
    if (!String(params.price_band || "").trim() && storeProfile?.price_band) {
      params.price_band = storeProfile.price_band;
    }

    const resolvedCollectionHandles = await resolveCollectionHandlesForCatalog(
      admin,
      collectionHandles,
      excludeHandle
    );
    const handlesForSearch =
      resolvedCollectionHandles.length > 0 ? resolvedCollectionHandles : collectionHandles;

    const effectiveSearchGender =
      String(params.effective_search_gender || "").trim() || targetGender;

    const effectiveStyleIntent = normalizeStyleIntent(
      params.style_intent,
      userMessage
    );

    const anchorMetadata = await resolveCatalogAnchorMetadata(admin, excludeHandle);
    const anchorProductName = productName || anchorMetadata?.title || "";
    const anchorProductType =
      anchorMetadata?.product_type || String(params.product_type || params.productType || "");
    const anchorProductTags = anchorMetadata?.product_tags?.length
      ? anchorMetadata.product_tags
      : params.product_tags || params.tags || [];

    const queries = buildCatalogSearchQueries({
      anchorHandle: excludeHandle,
      productType: anchorProductType,
      productTags: anchorProductTags,
      userMessage,
      productName: anchorProductName,
      collectionType: safeCollection,
      titleLooksDark: titleLooksDark(productName),
      shopperGender,
      chartGenderScope,
      collectionHandles: handlesForSearch,
      searchTermsBoost: String(params.search_terms_boost || ""),
      styleIntent: effectiveStyleIntent || "",
    });

    const candidatesRaw = await runCatalogSearches(admin, queries, {
      excludeHandle,
      limit: 15,
      targetGender: effectiveSearchGender,
      collectionHandles: handlesForSearch,
    });

    const boosted = await rankCandidatesByLearnedBoost(
      prisma,
      v.shopDomain,
      excludeHandle,
      candidatesRaw
    );

    const filtered = filterCandidatesByStylistParams(boosted, {
      ...params,
      exclude_handle: excludeHandle,
      effective_search_gender: effectiveSearchGender,
    });

    const ranked = rankCandidatesForStylist(filtered, {
      ...params,
      product_name: anchorProductName,
      product_type: anchorProductType,
      product_tags: anchorProductTags,
      collection_type: safeCollection,
      effective_search_gender: effectiveSearchGender,
      style_intent: effectiveStyleIntent || "",
      user_message: userMessage,
    });

    return {
      candidates: ranked.candidates,
      style_match_status: ranked.style_match_status,
      effective_style_intent: ranked.effective_style_intent,
      anchor_slot: ranked.anchor_slot,
      error: null,
      scored_top: ranked.candidates,
      store_profile: storeProfile,
    };
      },
      { shouldCache: (val) => Boolean(val) && !val.error },
    );

    return corsHeaders(resultPayload, 200, {
      "X-Omafit-Cache": cacheStatus,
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
