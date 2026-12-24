import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

/** Linha única na fatura — repasse Meta (~US$ 0,0625) + absorção operacional. */
export const WHATSAPP_MESSAGE_PRICE_USD = 0.07;

/** Teto absoluto por campanha (ajustável via env por plano). */
export const WHATSAPP_ABSOLUTE_MAX_RECIPIENTS = 100_000;

export type BillingPlanTier = "growth" | "pro" | "enterprise" | "free" | "unknown";

export interface FairUseLimits {
  maxRecipientsPerCampaign: number;
  maxMarketingTryonsPerMonth: number;
}

const FAIR_USE_DEFAULTS: Record<string, FairUseLimits> = {
  growth: { maxRecipientsPerCampaign: 5_000, maxMarketingTryonsPerMonth: 5_000 },
  pro: { maxRecipientsPerCampaign: 25_000, maxMarketingTryonsPerMonth: 25_000 },
  enterprise: { maxRecipientsPerCampaign: 100_000, maxMarketingTryonsPerMonth: 100_000 },
  free: { maxRecipientsPerCampaign: 0, maxMarketingTryonsPerMonth: 0 },
};

const DEFAULT_FAIR_USE: FairUseLimits = { maxRecipientsPerCampaign: 5_000, maxMarketingTryonsPerMonth: 5_000 };

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = Deno.env.get(name);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(Math.floor(parsed), WHATSAPP_ABSOLUTE_MAX_RECIPIENTS);
}

function applyPlanEnvOverrides(planKey: string, base: FairUseLimits): FairUseLimits {
  const prefix = planKey.toUpperCase();
  return {
    maxRecipientsPerCampaign: readPositiveIntEnv(
      `OMAFIT_WHATSAPP_MAX_RECIPIENTS_${prefix}`,
      base.maxRecipientsPerCampaign,
    ),
    maxMarketingTryonsPerMonth: readPositiveIntEnv(
      `OMAFIT_WHATSAPP_MAX_TRYONS_${prefix}`,
      base.maxMarketingTryonsPerMonth,
    ),
  };
}

export function resolveFairUseLimits(plan: string | null | undefined): FairUseLimits {
  const key = String(plan || "unknown").trim().toLowerCase();
  const base = FAIR_USE_DEFAULTS[key] ?? DEFAULT_FAIR_USE;
  if (key === "free" || key === "unknown") return base;
  return applyPlanEnvOverrides(key, base);
}

export function resolveDefaultMaxRecipients(plan: string | null | undefined): number {
  return resolveFairUseLimits(plan).maxRecipientsPerCampaign;
}

export function estimateCampaignMessageCostUsd(deliveredCount: number): number {
  return Number((Math.max(0, deliveredCount) * WHATSAPP_MESSAGE_PRICE_USD).toFixed(2));
}

export async function countMarketingTryonsThisMonth(
  supabase: SupabaseClient,
  shopDomain: string,
): Promise<number> {
  const { data } = await supabase
    .from("shopify_shops")
    .select("marketing_tryons_used_month")
    .eq("shop_domain", shopDomain)
    .maybeSingle();
  return Number(data?.marketing_tryons_used_month || 0);
}

export async function incrementMarketingTryonUsage(
  supabase: SupabaseClient,
  shopDomain: string,
  count = 1,
): Promise<void> {
  const domain = String(shopDomain || "").trim();
  if (!domain) return;

  const { data: shop } = await supabase
    .from("shopify_shops")
    .select("marketing_tryons_used_month")
    .eq("shop_domain", domain)
    .maybeSingle();
  if (!shop) return;

  await supabase
    .from("shopify_shops")
    .update({
      marketing_tryons_used_month: Number(shop.marketing_tryons_used_month || 0) + count,
      updated_at: new Date().toISOString(),
    })
    .eq("shop_domain", domain);
}

export interface FairUseCheckResult {
  allowed: boolean;
  reason?: "fair_use_monthly_cap" | "fair_use_campaign_cap" | "plan_required";
  limits: FairUseLimits;
  usedThisMonth: number;
  requestedCount: number;
}

export async function checkMarketingFairUse(params: {
  supabase: SupabaseClient;
  shopDomain: string;
  plan: string | null | undefined;
  requestedCount: number;
  /** Remarketing com foto já gerada — não consome medidor mensal de try-ons. */
  skipTryonMeter?: boolean;
}): Promise<FairUseCheckResult> {
  const limits = resolveFairUseLimits(params.plan);
  const usedThisMonth = await countMarketingTryonsThisMonth(params.supabase, params.shopDomain);
  const requested = Math.max(0, params.requestedCount);

  if (!params.plan || params.plan === "free" || params.plan === "unknown") {
    return {
      allowed: false,
      reason: "plan_required",
      limits,
      usedThisMonth,
      requestedCount: requested,
    };
  }

  if (requested > limits.maxRecipientsPerCampaign) {
    return {
      allowed: false,
      reason: "fair_use_campaign_cap",
      limits,
      usedThisMonth,
      requestedCount: requested,
    };
  }

  if (!params.skipTryonMeter && usedThisMonth + requested > limits.maxMarketingTryonsPerMonth) {
    return {
      allowed: false,
      reason: "fair_use_monthly_cap",
      limits,
      usedThisMonth,
      requestedCount: requested,
    };
  }

  return { allowed: true, limits, usedThisMonth, requestedCount: requested };
}

export async function recordDeliveredMessageBilling(params: {
  supabase: SupabaseClient;
  recipientId: string;
  storePlatform: string;
  storeKey: string;
  wamid: string;
}): Promise<{ created: boolean; skipped?: string }> {
  const wamid = String(params.wamid || "").trim();
  if (!wamid) return { created: false, skipped: "missing_wamid" };

  const { data: existing } = await params.supabase
    .from("whatsapp_message_billing_events")
    .select("id")
    .eq("wamid", wamid)
    .maybeSingle();
  if (existing?.id) return { created: false, skipped: "already_recorded" };

  const { error } = await params.supabase.from("whatsapp_message_billing_events").insert({
    recipient_id: params.recipientId,
    store_platform: params.storePlatform,
    store_key: params.storeKey,
    wamid,
    amount_usd: WHATSAPP_MESSAGE_PRICE_USD,
    currency: "USD",
    billing_status: "pending",
  });

  if (error) {
    if (error.code === "23505") return { created: false, skipped: "duplicate" };
    throw error;
  }

  const shopDomain = params.storeKey;
  const { data: shop } = await params.supabase
    .from("shopify_shops")
    .select("whatsapp_messages_delivered_month")
    .eq("shop_domain", shopDomain)
    .maybeSingle();

  if (shop) {
    await params.supabase
      .from("shopify_shops")
      .update({
        whatsapp_messages_delivered_month: Number(shop.whatsapp_messages_delivered_month || 0) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("shop_domain", shopDomain);
  }

  return { created: true };
}
