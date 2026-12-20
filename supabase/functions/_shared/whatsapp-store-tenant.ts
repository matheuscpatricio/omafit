import type { StoreRef } from "./whatsapp-marketing-types.ts";

/** Domínio canónico do tenant (igual ao shop_domain em shopper_shop_profiles). */
export function resolveTenantShopDomain(store: StoreRef): string {
  const key = String(store.store_key || "").trim().toLowerCase();
  const domain = String(store.shop_domain || "").trim().toLowerCase();
  return domain || key;
}

export function normalizeTenantShopDomain(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value
    .toString()
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "");
  if (trimmed.startsWith("nuvemshop/")) {
    const storeId = trimmed.slice("nuvemshop/".length).split("/")[0]?.trim();
    return storeId ? `nuvemshop/${storeId}` : "nuvemshop";
  }
  if (trimmed.startsWith("wix/")) {
    const siteId = trimmed.slice("wix/".length).split("/")[0]?.trim();
    return siteId ? `wix/${siteId}` : "wix";
  }
  return trimmed.replace(/\/.*$/, "");
}

export function profileBelongsToStore(
  profile: { shop_domain?: string | null },
  store: StoreRef,
): boolean {
  const profileDomain = normalizeTenantShopDomain(profile.shop_domain);
  const tenantDomain = resolveTenantShopDomain(store);
  return Boolean(profileDomain && tenantDomain && profileDomain === tenantDomain);
}
