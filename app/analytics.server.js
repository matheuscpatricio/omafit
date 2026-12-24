import { postgrestIdList } from "./admin-shop-scope.server.js";
import { buildAnalyticsSummary, normalizeProductId } from "./analytics-utils.js";

function getSupabaseConfig() {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    "";
  return { url, key };
}

function toShopifyProductGid(productId) {
  const clean = normalizeProductId(productId);
  if (!clean) return null;
  if (/^\d+$/.test(clean)) return `gid://shopify/Product/${clean}`;
  if (clean.startsWith("gid://shopify/Product/")) return clean;
  return null;
}

function toShopifyOrderGid(orderId) {
  if (orderId == null) return null;
  const raw = String(orderId).trim();
  if (!raw) return null;
  if (raw.startsWith("gid://shopify/Order/")) return raw;
  if (/^\d+$/.test(raw)) return `gid://shopify/Order/${raw}`;
  return null;
}

/**
 * Enriches analytics session rows with Shopify catalog metadata:
 * productTitle, productHandle, productImageUrl, and collection_handle.
 */
export async function enrichProductsFromShopify(admin, rows) {
  if (!admin || !Array.isArray(rows) || rows.length === 0) return rows;

  const missing = rows.filter(
    (r) =>
      r?.product_id &&
      (!r?.product_title || !r?.product_handle || !r?.product_image_url || !r?.collection_handle),
  );
  if (missing.length === 0) return rows;

  const gids = [...new Set(missing.map((r) => toShopifyProductGid(r.product_id)).filter(Boolean))];
  if (gids.length === 0) return rows;

  const byProductId = new Map();
  const query = `#graphql
    query AnalyticsProducts($ids: [ID!]!) {
      nodes(ids: $ids) {
        ... on Product {
          id
          title
          handle
          featuredImage {
            url
          }
          collections(first: 1) {
            edges {
              node {
                handle
              }
            }
          }
        }
      }
    }
  `;

  for (let i = 0; i < gids.length; i += 100) {
    const chunk = gids.slice(i, i + 100);
    try {
      const gqlRes = await admin.graphql(query, { variables: { ids: chunk } });
      const gqlJson = await gqlRes.json();
      const nodes = gqlJson?.data?.nodes ?? [];
      for (const node of nodes) {
        const gid = node?.id;
        if (!gid) continue;
        const numId = normalizeProductId(gid);
        const info = {
          productTitle: node?.title || null,
          productHandle: node?.handle || null,
          productImageUrl: node?.featuredImage?.url || null,
          collectionHandle: node?.collections?.edges?.[0]?.node?.handle || null,
        };
        byProductId.set(gid, info);
        if (numId) byProductId.set(numId, info);
      }
    } catch (_err) {
      // Non-blocking: preserve session rows even if Shopify catalog lookup fails.
    }
  }

  return rows.map((row) => {
    const rawId = row?.product_id != null ? String(row.product_id).trim() : "";
    if (!rawId) return row;
    const info = byProductId.get(rawId) || byProductId.get(normalizeProductId(rawId));
    if (!info) return row;
    return {
      ...row,
      product_title: row.product_title || row.product_name || info.productTitle || null,
      product_name: row.product_name || info.productTitle || null,
      product_handle: row.product_handle || info.productHandle || null,
      product_image_url: row.product_image_url || info.productImageUrl || null,
      collection_handle: row.collection_handle || info.collectionHandle || null,
    };
  });
}

export async function loadShopifyAnalyticsSessions({ admin, shopDomain, since = null }) {
  const normalizedShop = String(shopDomain || "").trim().toLowerCase();
  const { url: SUPABASE_URL, key: SUPABASE_SERVICE_KEY } = getSupabaseConfig();
  if (!normalizedShop || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return { sessions: [], source: "unconfigured" };
  }

  const headers = {
    apikey: SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
    "Content-Type": "application/json",
  };

  async function fetchSupabaseJson(urlToFetch) {
    const response = await fetch(urlToFetch, { headers });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status} - ${text}`);
    }
    return await response.json();
  }

  let userId = null;
  try {
    const shopRows = await fetchSupabaseJson(
      `${SUPABASE_URL}/rest/v1/shopify_shops?shop_domain=eq.${encodeURIComponent(normalizedShop)}&select=user_id&limit=1`,
    );
    const resolvedUserId = Array.isArray(shopRows) && shopRows[0] ? shopRows[0].user_id : null;
    if (resolvedUserId) userId = String(resolvedUserId);
  } catch (_e) {
    // non-blocking
  }

  const norm = (v) => (v != null ? String(v).toLowerCase() : "");

  // 1) tryon_sessions + user_measurements (scoped by user_id when available)
  const selectTryon =
    "select=id,user_id,product_id,session_start_time,session_end_time,created_at,updated_at";
  const buildTryonUrlByUser = (withSince) => {
    if (!userId) return null;
    const parts = [
      `user_id=eq.${encodeURIComponent(userId)}`,
      selectTryon,
      "order=session_start_time.desc",
      "limit=500",
    ];
    if (withSince && since) parts.push(`session_start_time=gte.${encodeURIComponent(since)}`);
    return `${SUPABASE_URL}/rest/v1/tryon_sessions?${parts.join("&")}`;
  };
  const buildTryonUrlMinimal = () => {
    const parts = [
      "select=id,user_id,product_id,created_at,updated_at",
      "order=created_at.desc",
      "limit=500",
    ];
    if (userId) parts.unshift(`user_id=eq.${encodeURIComponent(userId)}`);
    return `${SUPABASE_URL}/rest/v1/tryon_sessions?${parts.join("&")}`;
  };

  let tryonSessions = [];
  if (userId) {
    try {
      tryonSessions = await fetchSupabaseJson(buildTryonUrlByUser(true));
    } catch (_e) {
      try {
        tryonSessions = await fetchSupabaseJson(buildTryonUrlByUser(false));
      } catch (_e2) {
        try {
          tryonSessions = await fetchSupabaseJson(buildTryonUrlMinimal());
        } catch (_e3) {
          tryonSessions = [];
        }
      }
    }
  }

  if (Array.isArray(tryonSessions) && tryonSessions.length > 0) {
    const tryonIds = tryonSessions
      .map((row) => row?.id)
      .filter(Boolean)
      .slice(0, 500);

    if (tryonIds.length > 0) {
      const measurements = [];
      for (let i = 0; i < tryonIds.length; i += 100) {
        const chunk = postgrestIdList(tryonIds.slice(i, i + 100));
        if (chunk.length === 0) continue;
        try {
          const rows = await fetchSupabaseJson(
            `${SUPABASE_URL}/rest/v1/user_measurements?tryon_session_id=in.(${chunk.join(",")})&select=*`,
          );
          if (Array.isArray(rows)) measurements.push(...rows);
        } catch (_err) {
          // non-blocking
        }
      }

      if (measurements.length > 0) {
        const bySessionId = new Map();
        measurements.forEach((m) => {
          const sid = norm(m?.tryon_session_id);
          if (!sid) return;
          if (!bySessionId.has(sid)) bySessionId.set(sid, []);
          bySessionId.get(sid).push(m);
        });

        const combined = [];
        tryonSessions.forEach((sessionRow) => {
          const sid = norm(sessionRow?.id);
          const list = bySessionId.get(sid) || [];
          if (list.length === 0) return;
          const measurement = list[list.length - 1];
          combined.push({
            ...sessionRow,
            ...measurement,
            product_id: sessionRow?.product_id ?? measurement?.product_id ?? null,
            created_at:
              sessionRow?.session_start_time ||
              sessionRow?.created_at ||
              measurement?.created_at ||
              measurement?.updated_at ||
              null,
            user_measurements: JSON.stringify(measurement),
          });
        });

        if (combined.length > 0) {
          const enriched = await enrichProductsFromShopify(admin, combined);
          return { sessions: enriched, source: "user_measurements" };
        }
      }
    }
  }

  // 2) Fallback: session_analytics + user_measurements
  const buildSessionAnalyticsUrl = (withSince) => {
    const parts = [
      `shop_domain=eq.${encodeURIComponent(normalizedShop)}`,
      "select=*",
      "order=created_at.desc",
      "limit=500",
    ];
    if (userId) parts.unshift(`user_id=eq.${encodeURIComponent(userId)}`);
    if (withSince && since) parts.push(`created_at=gte.${encodeURIComponent(since)}`);
    return `${SUPABASE_URL}/rest/v1/session_analytics?${parts.join("&")}`;
  };

  let response = await fetch(buildSessionAnalyticsUrl(true), { headers });
  if (response.status === 400 && since) {
    response = await fetch(buildSessionAnalyticsUrl(false), { headers });
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Failed to fetch session_analytics (${response.status}): ${text}`);
  }

  let data = await response.json();
  if (!Array.isArray(data)) data = [];
  data = data.filter(
    (row) => String(row?.shop_domain || "").trim().toLowerCase() === normalizedShop,
  );

  const getTryonSessionId = (row) => row?.tryon_session_id ?? row?.tryonSessionId ?? null;
  const umBySession = new Map();
  const tryonIds = data.map((row) => getTryonSessionId(row)).filter(Boolean);
  if (tryonIds.length > 0) {
    for (let i = 0; i < tryonIds.length; i += 100) {
      const chunk = postgrestIdList(tryonIds.slice(i, i + 100));
      if (chunk.length === 0) continue;
      try {
        const rows = await fetchSupabaseJson(
          `${SUPABASE_URL}/rest/v1/user_measurements?tryon_session_id=in.(${chunk.join(",")})&select=*&order=updated_at.desc`,
        );
        if (Array.isArray(rows)) {
          rows.forEach((m) => {
            const sid = norm(m?.tryon_session_id ?? m?.tryonSessionId);
            if (sid && !umBySession.has(sid)) umBySession.set(sid, m);
          });
        }
      } catch (_err) {
        break;
      }
    }

    if (umBySession.size > 0) {
      data = data.map((row) => {
        const tid = getTryonSessionId(row);
        const sid = tid ? norm(tid) : "";
        const measurement = umBySession.get(sid);
        if (!measurement) return row;
        return {
          ...row,
          ...measurement,
          product_id: row.product_id ?? measurement.product_id ?? null,
          product_name: row.product_name ?? null,
          user_measurements: JSON.stringify(measurement),
          gender: measurement.gender ?? row.gender,
          recommended_size:
            measurement.recommended_size ?? measurement.recommendedSize ?? row.recommended_size,
          body_type_index:
            measurement.body_type_index ?? measurement.bodyTypeIndex ?? row.body_type_index,
          fit_preference_index:
            measurement.fit_preference_index ??
            measurement.fitPreferenceIndex ??
            row.fit_preference_index,
          height: measurement.height ?? row.height,
          weight: measurement.weight ?? row.weight,
          collection_handle:
            measurement.collection_handle ?? measurement.collectionHandle ?? row.collection_handle,
        };
      });
    }
  }

  const source =
    umBySession.size > 0 ? "session_analytics_with_user_measurements" : "session_analytics";
  const enrichedData = await enrichProductsFromShopify(admin, data);
  return { sessions: enrichedData, source };
}

export async function loadShopifyOrderMetrics({ admin, shopDomain, periodDays = 30 }) {
  const period = Math.min(365, Math.max(1, Number(periodDays) || 30));
  const { url: supabaseUrl, key: supabaseKey } = getSupabaseConfig();
  const normalizedShop = String(shopDomain || "").trim().toLowerCase();

  let installDate = null;
  let currency = "BRL";
  if (supabaseUrl && supabaseKey && normalizedShop) {
    try {
      const shopRes = await fetch(
        `${supabaseUrl}/rest/v1/shopify_shops?shop_domain=eq.${encodeURIComponent(normalizedShop)}&select=created_at`,
        {
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
            "Content-Type": "application/json",
          },
        },
      );
      if (shopRes.ok) {
        const shopData = await shopRes.json();
        if (shopData?.[0]?.created_at) installDate = shopData[0].created_at;
      }
    } catch (_e) {
      // non-blocking
    }
  }

  const now = new Date();
  const afterEnd = new Date(now);
  const afterStart = new Date(now);
  afterStart.setDate(afterStart.getDate() - period);

  let beforeStart;
  let beforeEnd;
  if (installDate) {
    const install = new Date(installDate);
    beforeEnd = new Date(install);
    beforeStart = new Date(install);
    beforeStart.setDate(beforeStart.getDate() - period);
  } else {
    beforeEnd = new Date(afterStart);
    beforeStart = new Date(beforeEnd);
    beforeStart.setDate(beforeStart.getDate() - period);
  }

  const afterStartStr = afterStart.toISOString().slice(0, 19) + "Z";
  const afterEndStr = afterEnd.toISOString().slice(0, 19) + "Z";
  const beforeStartStr = beforeStart.toISOString().slice(0, 19) + "Z";
  const beforeEndStr = beforeEnd.toISOString().slice(0, 19) + "Z";

  let ordersAfter = null;
  let ordersBefore = null;
  let returnsAfter = null;
  let returnsBefore = null;

  if (admin) {
    try {
      const queryAfter = `created_at:>='${afterStartStr}' created_at:<='${afterEndStr}'`;
      const queryBefore = `created_at:>='${beforeStartStr}' created_at:<='${beforeEndStr}'`;
      const ordersCountQuery = `#graphql
        query AnalyticsOrdersCount($q1: String, $q2: String, $q3: String, $q4: String) {
          shop { currencyCode }
          ordersAfter: ordersCount(query: $q1, limit: null) { count }
          ordersBefore: ordersCount(query: $q2, limit: null) { count }
          returnsAfter: ordersCount(query: $q3, limit: null) { count }
          returnsBefore: ordersCount(query: $q4, limit: null) { count }
        }
      `;
      const res = await admin.graphql(ordersCountQuery, {
        variables: {
          q1: queryAfter,
          q2: queryBefore,
          q3: `${queryAfter} return_status:returned`,
          q4: `${queryBefore} return_status:returned`,
        },
      });
      const json = await res.json();
      const data = json?.data ?? {};
      if (data?.shop?.currencyCode) currency = String(data.shop.currencyCode).toUpperCase();
      if (typeof data.ordersAfter?.count === "number") ordersAfter = data.ordersAfter.count;
      if (typeof data.ordersBefore?.count === "number") ordersBefore = data.ordersBefore.count;
      if (typeof data.returnsAfter?.count === "number") returnsAfter = data.returnsAfter.count;
      if (typeof data.returnsBefore?.count === "number") returnsBefore = data.returnsBefore.count;
    } catch (_err) {
      // read_orders may not be available on older installs; keep null gracefully.
    }
  }

  let omafitOrdersAfter = 0;
  let omafitRevenueAfter = 0;
  const attributedOrderIds = [];
  if (supabaseUrl && supabaseKey && normalizedShop) {
    try {
      const queryParams = [
        `shop_domain=eq.${encodeURIComponent(normalizedShop)}`,
        `order_created_at=gte.${encodeURIComponent(afterStartStr)}`,
        `order_created_at=lte.${encodeURIComponent(afterEndStr)}`,
        "select=order_id,total_price,currency",
        "order=order_created_at.desc",
        "limit=5000",
      ];
      const r = await fetch(
        `${supabaseUrl}/rest/v1/order_analytics_omafit?${queryParams.join("&")}`,
        {
          headers: {
            apikey: supabaseKey,
            Authorization: `Bearer ${supabaseKey}`,
            "Content-Type": "application/json",
          },
        },
      );
      if (r.ok) {
        const rows = await r.json();
        const list = Array.isArray(rows) ? rows : [];
        omafitOrdersAfter = list.length;
        for (const row of list) {
          const val = Number(row?.total_price ?? 0);
          if (Number.isFinite(val)) omafitRevenueAfter += val;
          if (row?.currency && !currency) currency = String(row.currency).toUpperCase();
          if (row?.order_id) attributedOrderIds.push(row.order_id);
        }
      }
    } catch (_err) {
      // non-blocking
    }
  }

  // Best-effort per-product order attribution via Shopify GraphQL for recent attributed orders
  const ordersByProduct = {};
  if (admin && attributedOrderIds.length > 0) {
    const orderGids = [...new Set(attributedOrderIds.map(toShopifyOrderGid).filter(Boolean))].slice(
      0,
      100,
    );
    const orderItemsQuery = `#graphql
      query AttributedOrderLineItems($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Order {
            id
            lineItems(first: 25) {
              edges {
                node {
                  product {
                    id
                  }
                }
              }
            }
          }
        }
      }
    `;
    for (let i = 0; i < orderGids.length; i += 50) {
      const chunk = orderGids.slice(i, i + 50);
      try {
        const res = await admin.graphql(orderItemsQuery, { variables: { ids: chunk } });
        const json = await res.json();
        const nodes = json?.data?.nodes ?? [];
        for (const orderNode of nodes) {
          const edges = orderNode?.lineItems?.edges ?? [];
          const seenInOrder = new Set();
          for (const edge of edges) {
            const pid = normalizeProductId(edge?.node?.product?.id);
            if (!pid || seenInOrder.has(pid)) continue;
            seenInOrder.add(pid);
            ordersByProduct[pid] = (ordersByProduct[pid] || 0) + 1;
          }
        }
      } catch (_err) {
        break;
      }
    }
  }

  return {
    currency,
    ordersByProduct,
    orderMetrics: {
      ordersBefore,
      ordersAfter,
      omafitOrdersAfter,
      omafitRevenueAfter,
      returnsBefore,
      returnsAfter,
      installDate: installDate || null,
      periodDays: period,
    },
  };
}

export async function getShopifyAnalyticsSummary({ admin, shopDomain, periodDays = 30 }) {
  const period = Math.min(365, Math.max(1, Number(periodDays) || 30));
  const since = new Date();
  since.setDate(since.getDate() - period);

  const [{ sessions, source }, { orderMetrics, ordersByProduct, currency }] = await Promise.all([
    loadShopifyAnalyticsSessions({ admin, shopDomain, since: since.toISOString() }),
    loadShopifyOrderMetrics({ admin, shopDomain, periodDays: period }),
  ]);

  const summary = buildAnalyticsSummary({
    sessions,
    orderMetrics,
    ordersByProduct,
    periodDays: period,
    currency,
  });

  return {
    ...summary,
    source,
  };
}
