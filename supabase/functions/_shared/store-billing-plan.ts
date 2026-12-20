import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { hasGrowthPlusPlan, PLAN_REQUIRED_WHATSAPP_HINT } from "./billing-growth-plus.ts";
import type { StorePlatform } from "./whatsapp-marketing-types.ts";
import {
  isDefaultWhatsappPilotStore,
  isStoreWhatsappPilotAllowed,
  isWhatsappPilotRestrictionActive,
  normalizeWhatsappStoreKey,
  WHATSAPP_PILOT_ONLY_HINT,
} from "./whatsapp-pilot-access.ts";

export interface StoreBillingRef {
  store_platform?: StorePlatform | string;
  store_key?: string;
  shop_domain?: string | null;
}

function isBillingActive(status: string | null | undefined): boolean {
  const normalized = String(status || "active").trim().toLowerCase();
  return normalized === "active" || normalized === "trialing";
}

export function resolveStoreRefFromShopDomain(shopDomain: string): StoreBillingRef & {
  store_platform: StorePlatform;
  store_key: string;
} {
  const domain = String(shopDomain || "").trim().toLowerCase();
  if (domain.startsWith("nuvemshop/")) {
    return { store_platform: "nuvemshop", store_key: domain, shop_domain: domain };
  }
  return { store_platform: "shopify", store_key: domain, shop_domain: domain };
}

async function fetchNuvemshopStorePlan(
  supabase: SupabaseClient,
  storeKey: string,
): Promise<{ plan: string | null; billing_status: string | null } | null> {
  const normalized = normalizeWhatsappStoreKey(storeKey);
  const match = normalized.match(/^nuvemshop\/(\d+)/);
  if (!match) return null;
  const storeId = Number(match[1]);
  if (!Number.isFinite(storeId)) return null;

  const { data } = await supabase
    .from("nuvemshop_stores")
    .select("plan, billing_status")
    .eq("store_id", storeId)
    .maybeSingle();

  if (!data) return null;
  return {
    plan: data.plan ? String(data.plan).trim().toLowerCase() : null,
    billing_status: data.billing_status ? String(data.billing_status).trim().toLowerCase() : null,
  };
}

async function resolveCanonicalStoreKey(
  supabase: SupabaseClient,
  storeKey: string,
): Promise<string> {
  const normalized = normalizeWhatsappStoreKey(storeKey);
  if (!normalized) return "";
  if (normalized.startsWith("nuvemshop/") || normalized.includes(".myshopify.com")) {
    return normalized;
  }

  const { data } = await supabase
    .from("widget_keys")
    .select("shop_domain, domain")
    .eq("status", "active")
    .or(`domain.eq.${normalized},shop_domain.eq.${normalized}`)
    .limit(1)
    .maybeSingle();

  if (data?.shop_domain) {
    return normalizeWhatsappStoreKey(String(data.shop_domain));
  }
  return normalized;
}

async function expandStoreCandidates(
  supabase: SupabaseClient,
  store: StoreBillingRef,
): Promise<string[]> {
  const raw = [store.store_key, store.shop_domain].filter(Boolean) as string[];
  const out = new Set<string>();
  for (const key of raw) {
    out.add(normalizeWhatsappStoreKey(key));
    const canonical = await resolveCanonicalStoreKey(supabase, key);
    if (canonical) out.add(canonical);
  }
  return [...out];
}

async function fetchPlanForShopDomain(
  supabase: SupabaseClient,
  shopDomain: string,
): Promise<string | null> {
  const domain = String(shopDomain || "").trim();
  if (!domain) return null;

  const { data } = await supabase
    .from("shopify_shops")
    .select("plan, billing_status")
    .eq("shop_domain", domain)
    .maybeSingle();

  if (data && isBillingActive(data.billing_status) && data.plan) {
    return String(data.plan).trim().toLowerCase();
  }

  if (domain.startsWith("nuvemshop/")) {
    const nuvemshop = await fetchNuvemshopStorePlan(supabase, domain);
    if (nuvemshop && isBillingActive(nuvemshop.billing_status) && nuvemshop.plan) {
      return nuvemshop.plan;
    }

    const { data: platformRow } = await supabase
      .from("shopify_shops")
      .select("plan, billing_status")
      .eq("shop_domain", domain)
      .eq("platform", "nuvemshop")
      .maybeSingle();
    if (platformRow && isBillingActive(platformRow.billing_status) && platformRow.plan) {
      return String(platformRow.plan).trim().toLowerCase();
    }
  }

  return null;
}

export async function fetchStoreBillingPlan(
  supabase: SupabaseClient,
  store: StoreBillingRef,
): Promise<string | null> {
  const candidates = new Set<string>();
  if (store.shop_domain) candidates.add(String(store.shop_domain).trim());
  if (store.store_key) candidates.add(String(store.store_key).trim());

  for (const domain of candidates) {
    const plan = await fetchPlanForShopDomain(supabase, domain);
    if (plan) return plan;
  }
  return null;
}

export async function storeHasWhatsappMarketingAccess(
  supabase: SupabaseClient,
  store: StoreBillingRef,
): Promise<boolean> {
  const candidates = await expandStoreCandidates(supabase, store);

  if (candidates.some((key) => isDefaultWhatsappPilotStore(key))) {
    return true;
  }

  if (isWhatsappPilotRestrictionActive()) {
    return candidates.some((key) => isStoreWhatsappPilotAllowed(key));
  }

  for (const key of candidates) {
    const nuvemshop = await fetchNuvemshopStorePlan(supabase, key);
    if (nuvemshop && isBillingActive(nuvemshop.billing_status) && hasGrowthPlusPlan(nuvemshop.plan)) {
      return true;
    }
  }

  const plan = await fetchStoreBillingPlan(supabase, store);
  return hasGrowthPlusPlan(plan);
}

export function whatsappMarketingAccessDeniedHint(): string {
  if (isWhatsappPilotRestrictionActive()) return WHATSAPP_PILOT_ONLY_HINT;
  return PLAN_REQUIRED_WHATSAPP_HINT;
}

export async function shopDomainHasWhatsappMarketingAccess(
  supabase: SupabaseClient,
  shopDomain: string,
): Promise<boolean> {
  return storeHasWhatsappMarketingAccess(supabase, resolveStoreRefFromShopDomain(shopDomain));
}
