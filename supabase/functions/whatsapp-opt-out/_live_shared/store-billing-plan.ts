import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { hasGrowthPlusPlan, PLAN_REQUIRED_WHATSAPP_HINT } from "../../_shared/billing-growth-plus.ts";
import type { StorePlatform } from "../../_shared/whatsapp-marketing-types.ts";
import {
  isStoreWhatsappPilotAllowed,
  isWhatsappPilotRestrictionActive,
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
  const candidates = [store.store_key, store.shop_domain].filter(Boolean) as string[];

  if (isWhatsappPilotRestrictionActive()) {
    return candidates.some((key) => isStoreWhatsappPilotAllowed(key));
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
