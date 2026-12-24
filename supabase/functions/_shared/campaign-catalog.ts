import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { StoreRef } from "./whatsapp-marketing-types.ts";
import { buildProxySignatureHeaders } from "./merchant-store-auth.ts";
import {
  loadCampaignCatalogProducts as loadShopifyCampaignCatalogProducts,
  type StorefrontProduct,
} from "./shopify-storefront-catalog.ts";

export type { StorefrontProduct };

const SHOPIFY_CATALOG_PATH = "/api/whatsapp/catalog-products";

function resolveShopifyAppUrl(): string {
  return (
    Deno.env.get("OMAFIT_SHOPIFY_APP_URL") ||
    Deno.env.get("SHOPIFY_APP_URL") ||
    ""
  ).trim().replace(/\/$/, "");
}

async function fetchShopifyCollectionProductsViaApp(
  store: StoreRef,
  collectionHandles: string[],
): Promise<StorefrontProduct[]> {
  const appUrl = resolveShopifyAppUrl();
  if (!appUrl || store.store_platform !== "shopify") return [];

  const bodyText = JSON.stringify({ collection_handles: collectionHandles });
  const headers = await buildProxySignatureHeaders(
    "POST",
    SHOPIFY_CATALOG_PATH,
    store,
    bodyText,
  );
  if (!headers) {
    console.warn("[campaign-catalog] proxy secret missing for admin catalog");
    return [];
  }

  try {
    const res = await fetch(`${appUrl}${SHOPIFY_CATALOG_PATH}`, {
      method: "POST",
      headers,
      body: bodyText,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.warn("[campaign-catalog] shopify admin catalog failed", res.status, json?.error);
      return [];
    }
    return Array.isArray(json.products) ? json.products as StorefrontProduct[] : [];
  } catch (err) {
    console.warn("[campaign-catalog] shopify admin catalog error", err);
    return [];
  }
}

function parseNuvemshopStoreId(storeKey: string): string | null {
  const key = String(storeKey || "").trim().toLowerCase();
  if (!key.startsWith("nuvemshop/")) return null;
  const id = key.slice("nuvemshop/".length).split("/")[0]?.trim();
  return id || null;
}

async function fetchNuvemshopCredentials(
  supabase: SupabaseClient,
  storeId: string,
): Promise<{ accessToken: string; apiUrl: string; userAgent: string } | null> {
  const { data } = await supabase
    .from("nuvemshop_credentials")
    .select("access_token, api_url, user_agent")
    .eq("store_id", storeId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data?.access_token) return null;
  return {
    accessToken: String(data.access_token),
    apiUrl: String(data.api_url || "https://api.tiendanube.com/v1").replace(/\/$/, ""),
    userAgent: String(data.user_agent || "Omafit (contato@omafit.co)"),
  };
}

interface NuvemshopProduct {
  handle?: { pt?: string; es?: string; en?: string } | string;
  name?: { pt?: string; es?: string; en?: string } | string;
  images?: Array<{ src?: string }>;
  canonical_url?: string;
}

function localizedValue(field: { pt?: string; es?: string; en?: string } | string | undefined): string {
  if (!field) return "";
  if (typeof field === "string") return field;
  return String(field.pt || field.es || field.en || "").trim();
}

export async function fetchNuvemshopCollectionProducts(
  supabase: SupabaseClient,
  storeKey: string,
  collectionHandle: string,
  limit = 40,
): Promise<StorefrontProduct[]> {
  const storeId = parseNuvemshopStoreId(storeKey);
  const handle = String(collectionHandle || "").trim();
  if (!storeId || !handle) return [];

  const creds = await fetchNuvemshopCredentials(supabase, storeId);
  if (!creds) {
    console.warn("[campaign-catalog] nuvemshop credentials missing", storeId);
    return [];
  }

  const headers = {
    Accept: "application/json",
    "User-Agent": creds.userAgent,
    Authentication: `bearer ${creds.accessToken}`,
  };

  try {
    const categoriesRes = await fetch(`${creds.apiUrl}/${storeId}/categories`, { headers });
    if (!categoriesRes.ok) {
      console.warn("[campaign-catalog] nuvemshop categories failed", categoriesRes.status);
      return [];
    }
    const categories = (await categoriesRes.json()) as Array<{
      id?: number;
      handle?: { pt?: string } | string;
      name?: { pt?: string } | string;
    }>;

    const normalizedHandle = handle.toLowerCase();
    const category = (categories || []).find((c) => {
      const h = localizedValue(c.handle as never).toLowerCase();
      const n = localizedValue(c.name as never).toLowerCase();
      return h === normalizedHandle || n === normalizedHandle || String(c.id) === handle;
    });
    if (!category?.id) {
      console.warn("[campaign-catalog] nuvemshop category not found", handle);
      return [];
    }

    const productsRes = await fetch(
      `${creds.apiUrl}/${storeId}/products?category_id=${category.id}&per_page=${limit}`,
      { headers },
    );
    if (!productsRes.ok) {
      console.warn("[campaign-catalog] nuvemshop products failed", productsRes.status);
      return [];
    }

    const products = (await productsRes.json()) as NuvemshopProduct[];
    return (products || [])
      .map((p) => {
        const productHandle = localizedValue(p.handle as never);
        const imageUrl = String(p.images?.[0]?.src || "").trim();
        if (!productHandle || !imageUrl) return null;
        const productUrl = String(p.canonical_url || "").trim() || `https://www.tiendanube.com/product/${productHandle}`;
        return {
          handle: productHandle,
          title: localizedValue(p.name as never) || productHandle,
          imageUrl,
          productUrl,
        } satisfies StorefrontProduct;
      })
      .filter(Boolean) as StorefrontProduct[];
  } catch (err) {
    console.warn("[campaign-catalog] nuvemshop error", err);
    return [];
  }
}

export async function loadCampaignCatalogProducts(
  supabase: SupabaseClient,
  store: StoreRef,
  collectionHandles: string[],
): Promise<StorefrontProduct[]> {
  const shopDomain = String(store.shop_domain || store.store_key || "").trim();
  const handles = (collectionHandles || []).filter(Boolean);
  if (!shopDomain || !handles.length) return [];

  const unique = new Map<string, StorefrontProduct>();

  if (store.store_platform === "nuvemshop" || shopDomain.startsWith("nuvemshop/")) {
    for (const handle of handles) {
      const products = await fetchNuvemshopCollectionProducts(supabase, shopDomain, handle);
      for (const p of products) {
        if (!unique.has(p.handle)) unique.set(p.handle, p);
      }
    }
    return Array.from(unique.values());
  }

  const storefrontProducts = await loadShopifyCampaignCatalogProducts(shopDomain, handles);
  for (const p of storefrontProducts) {
    if (!unique.has(p.handle)) unique.set(p.handle, p);
  }

  if (!unique.size) {
    const adminProducts = await fetchShopifyCollectionProductsViaApp(store, handles);
    for (const p of adminProducts) {
      if (!unique.has(p.handle)) unique.set(p.handle, p);
    }
  }

  return Array.from(unique.values());
}

export { pickProductForProfile } from "./shopify-storefront-catalog.ts";
