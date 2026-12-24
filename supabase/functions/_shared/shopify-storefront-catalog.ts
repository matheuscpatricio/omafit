export interface StorefrontProduct {
  handle: string;
  title: string;
  imageUrl: string;
  productUrl: string;
}

function normalizeShopHost(shopDomain: string): string {
  const host = String(shopDomain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  if (!host) return "";
  if (host.includes(".")) return host;
  return `${host}.myshopify.com`;
}

export async function fetchCollectionProducts(
  shopDomain: string,
  collectionHandle: string,
  limit = 40,
): Promise<StorefrontProduct[]> {
  const host = normalizeShopHost(shopDomain);
  const handle = String(collectionHandle || "").trim();
  if (!host || !handle) return [];

  const url = `https://${host}/collections/${encodeURIComponent(handle)}/products.json?limit=${limit}`;
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "OmafitCampaignBot/1.0" },
    });
    if (!res.ok) {
      console.warn("[shopify-storefront-catalog] fetch failed", host, handle, res.status);
      return [];
    }
    const json = (await res.json()) as {
      products?: Array<{
        handle?: string;
        title?: string;
        images?: Array<{ src?: string }>;
      }>;
    };
    return (json.products || [])
      .map((p) => {
        const productHandle = String(p.handle || "").trim();
        const imageUrl = String(p.images?.[0]?.src || "").trim();
        if (!productHandle || !imageUrl) return null;
        return {
          handle: productHandle,
          title: String(p.title || productHandle),
          imageUrl,
          productUrl: `https://${host}/products/${productHandle}`,
        } satisfies StorefrontProduct;
      })
      .filter(Boolean) as StorefrontProduct[];
  } catch (err) {
    console.warn("[shopify-storefront-catalog] error", err);
    return [];
  }
}

export async function loadCampaignCatalogProducts(
  shopDomain: string,
  collectionHandles: string[],
): Promise<StorefrontProduct[]> {
  const unique = new Map<string, StorefrontProduct>();
  for (const handle of collectionHandles) {
    const products = await fetchCollectionProducts(shopDomain, handle);
    for (const p of products) {
      if (!unique.has(p.handle)) unique.set(p.handle, p);
    }
  }
  return Array.from(unique.values());
}

/** Escolha determinística de produto por perfil (rotação estável). */
export function pickProductForProfile(profileId: string, products: StorefrontProduct[]): StorefrontProduct | null {
  if (!products.length) return null;
  let hash = 0;
  for (let i = 0; i < profileId.length; i++) {
    hash = (hash * 31 + profileId.charCodeAt(i)) >>> 0;
  }
  return products[hash % products.length] ?? products[0];
}
