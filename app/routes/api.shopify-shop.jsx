export { headers } from "../security-headers.js";
import { normalizeShopHost, shopRowMatchesStore } from "../admin-shop-scope.server.js";
import { authenticate } from "../shopify.server";
import { syncBillingFromShopify, writeBillingToSupabase } from "../billing-sync.server";
import { normalizeShopifyPlanKey, PLAN_IMAGES, PLAN_PRICE_EXTRA } from "../billing-plans.server.js";

const SHOP_IDENTIFIER_COLUMNS = ["shop_domain", "shop", "domain"];

function normalizeUpstreamError(text, fallback) {
  const raw = String(text || "").trim();
  if (!raw) return fallback;
  if (raw.includes("Error code 522") || raw.includes("Connection timed out")) {
    return "Supabase temporarily unavailable (522 timeout)";
  }
  return raw.length > 220 ? `${raw.slice(0, 220)}...` : raw;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export const loader = async ({ request }) => {
  try {
    const { admin, session } = await authenticate.admin(request);

    const url = new URL(request.url);
    const requestedShop = normalizeShopHost(url.searchParams.get("shop"));
    const shop = normalizeShopHost(session?.shop);
    if (!shop) {
      return Response.json({ error: "shop is required" }, { status: 401 });
    }
    if (requestedShop && requestedShop !== shop) {
      console.warn("[api.shopify-shop] Ignoring mismatched shop query param", {
        requestedShop,
        sessionShop: shop,
      });
    }

    const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
    const supabaseKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      "";
    if (!supabaseUrl || !supabaseKey) {
      return Response.json({ error: "Supabase not configured" }, { status: 500 });
    }

    const headers = {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
    };

    const fetchShopRow = async () => {
      const lookups = [
        ...SHOP_IDENTIFIER_COLUMNS.map(
          (identifierKey) =>
            `${supabaseUrl}/rest/v1/shopify_shops?${identifierKey}=eq.${encodeURIComponent(shop)}&select=*&limit=1`,
        ),
        `${supabaseUrl}/rest/v1/shopify_shops?store_url=eq.${encodeURIComponent(`https://${shop}`)}&select=*&limit=1`,
        `${supabaseUrl}/rest/v1/shopify_shops?store_url=eq.${encodeURIComponent(shop)}&select=*&limit=1`,
      ];

      for (const lookupUrl of lookups) {
        const response = await fetchWithTimeout(lookupUrl, { headers });
        if (response.ok) {
          const data = await response.json();
          const row = Array.isArray(data) ? data[0] : null;
          if (row && shopRowMatchesStore(row, shop)) return row;
          continue;
        }
        const body = await response.text().catch(() => "");
        const normalized = normalizeUpstreamError(body, `Failed to fetch shopify_shops (${response.status})`);
        if (normalized.includes("column") || normalized.includes("Could not find")) {
          continue;
        }
        throw new Error(normalized);
      }

      return null;
    };

    let shopRow = null;
    try {
      shopRow = await fetchShopRow();
    } catch (readErr) {
      console.error("[api.shopify-shop] read failed:", readErr);
      return Response.json(
        { error: "Failed to fetch shopify_shops" },
        { status: 502 },
      );
    }

    // Se não encontrou linha, tenta criar/sincronizar.
    // Se encontrou sem plano ativo, tenta sincronizar novamente (caso de propagação após assinatura).
    // Se tem dados legados (basic/starter com 100 imagens, ou free mostrando como basic), força sync para corrigir.
    const plan = String(shopRow?.plan || "").toLowerCase();
    const imagesIncluded = Number(shopRow?.images_included) || 0;
    const hasLegacyPlan = ["basic", "starter"].includes(plan);
    const hasLegacyImagesIncluded =
      ([100, 500].includes(imagesIncluded) && plan !== "pro") ||
      (plan === "pro" && imagesIncluded === 1000) ||
      (plan === "ondemand" && imagesIncluded === 0);
    const shouldForceSync =
      !shopRow ||
      !shopRow.plan ||
      String(shopRow.billing_status || "").toLowerCase() !== "active" ||
      hasLegacyPlan ||
      hasLegacyImagesIncluded;

    if (shouldForceSync) {
      try {
        await syncBillingFromShopify(admin, shop);
      } catch (err) {
        console.warn("[api.shopify-shop] syncBillingFromShopify failed:", err);
      }

      try {
        shopRow = await fetchShopRow();
      } catch (_err) {
        // segue para fallback de criação mínima
      }

      if (!shopRow) {
        try {
          await writeBillingToSupabase(shop, {
            plan: "ondemand",
            billingStatus: "inactive",
            admin,
          });
          shopRow = await fetchShopRow();
        } catch (err) {
          console.error("[api.shopify-shop] failed to auto-create shop row:", err);
        }
      }
    }

    // Normaliza aliases legados e garante images_included / price coerentes com o catálogo de planos
    const normalizedShop = shopRow
      ? (() => {
          const normPlan = normalizeShopifyPlanKey(shopRow.plan);
          const normImages = PLAN_IMAGES[normPlan] ?? (Number(shopRow.images_included) || 0);
          const normPrice = PLAN_PRICE_EXTRA[normPlan] ?? Number(shopRow.price_per_extra_image);
          const freeUsed = Number(shopRow.free_images_used) || 0;
          return {
            ...shopRow,
            plan: normPlan,
            images_included: normImages,
            price_per_extra_image:
              Number.isFinite(normPrice) && normPrice >= 0 ? normPrice : PLAN_PRICE_EXTRA.ondemand,
            free_images_used: normPlan === "ondemand" ? Math.min(50, freeUsed) : 0,
          };
        })()
      : null;

    return Response.json({ shop: normalizedShop });
  } catch (err) {
const __authResponse = err instanceof Response
      ? (err.status >= 300 && err.status < 400
          ? err
          : new Response(null, { status: err.status === 403 ? 403 : 401 }))
      : null;
    if (__authResponse) return __authResponse;
        console.error("[api.shopify-shop] Error:", err);
    if (err?.name === "AbortError") {
      return Response.json({ error: "Supabase request timed out" }, { status: 504 });
    }
    return Response.json({ error: "Internal error" }, { status: 500 });
  }
};
