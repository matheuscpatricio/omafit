import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { StoreRef } from "../../_shared/whatsapp-marketing-types.ts";
import { hasActiveMarketingConsent } from "./merchant-store-auth.ts";
import { storeHasWhatsappMarketingAccess } from "./store-billing-plan.ts";
import { profileBelongsToStore, resolveTenantShopDomain } from "./whatsapp-store-tenant.ts";
import { decryptPhoneE164, encryptPhoneE164 } from "../../_shared/pii-crypto.ts";

export async function enqueuePostTryonUtility(
  supabase: SupabaseClient,
  store: StoreRef,
  profileId: string,
  phoneE164: string,
  tryonSessionId: string | null,
): Promise<boolean> {
  if (!(await storeHasWhatsappMarketingAccess(supabase, store))) {
    return false;
  }

  const tenantDomain = resolveTenantShopDomain(store);
  const { data: profile } = await supabase
    .from("shopper_shop_profiles")
    .select("id, shop_domain, phone_e164, marketing_whatsapp_consent_at, marketing_whatsapp_revoked_at")
    .eq("id", profileId)
    .eq("shop_domain", tenantDomain)
    .maybeSingle();

  if (!profile || !profileBelongsToStore(profile, store)) {
    return false;
  }

  const decryptedProfile = {
    ...profile,
    phone_e164: await decryptPhoneE164(profile.phone_e164),
  };
  if (!hasActiveMarketingConsent(decryptedProfile)) {
    return false;
  }

  const phone = decryptedProfile.phone_e164 || phoneE164;
  if (!phone) return false;

  const { data: connection } = await supabase
    .from("shop_whatsapp_connections")
    .select("id")
    .eq("store_platform", store.store_platform)
    .eq("store_key", store.store_key)
    .maybeSingle();

  if (!connection?.id) return false;

  const { data: rule } = await supabase
    .from("whatsapp_automation_rules")
    .select("post_tryon_enabled, default_utility_template_id")
    .eq("store_platform", store.store_platform)
    .eq("store_key", store.store_key)
    .maybeSingle();

  if (!rule?.post_tryon_enabled || !rule.default_utility_template_id) return false;

  const row = {
    campaign_id: null,
    profile_id: profileId,
    store_platform: store.store_platform,
    store_key: store.store_key,
    profile_shop_domain: tenantDomain,
    phone_e164: await encryptPhoneE164(phone),
    automation_kind: "post_tryon",
    tryon_session_id: tryonSessionId,
    status: "pending",
  };

  const { error } = await supabase.from("whatsapp_campaign_recipients").insert(row);
  if (error) {
    if (error.code === "23505") return false;
    console.warn("[whatsapp-enqueue-utility] insert failed:", error);
    return false;
  }
  return true;
}

export async function cancelPendingForProfile(
  supabase: SupabaseClient,
  profileId: string,
  shopDomain?: string | null,
): Promise<void> {
  let query = supabase
    .from("whatsapp_campaign_recipients")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("profile_id", profileId)
    .in("status", ["pending", "processing", "generating", "ready_to_send"]);

  if (shopDomain) {
    query = query.eq("profile_shop_domain", shopDomain);
  }

  await query;
}

export async function profileEligibleForUtility(
  supabase: SupabaseClient,
  profileId: string,
  shopDomain: string,
): Promise<{ ok: boolean; phone?: string }> {
  const tenantDomain = resolveTenantShopDomain({
    store_platform: shopDomain.startsWith("nuvemshop/") ? "nuvemshop" : "shopify",
    store_key: shopDomain,
    shop_domain: shopDomain,
  });

  const { data: profile } = await supabase
    .from("shopper_shop_profiles")
    .select("shop_domain, phone_e164, marketing_whatsapp_consent_at, marketing_whatsapp_revoked_at")
    .eq("id", profileId)
    .eq("shop_domain", tenantDomain)
    .maybeSingle();

  const decryptedPhone = await decryptPhoneE164(profile.phone_e164);
  const decryptedProfile = { ...profile, phone_e164: decryptedPhone };
  if (!hasActiveMarketingConsent(decryptedProfile) || !decryptedPhone) {
    return { ok: false };
  }
  return { ok: true, phone: decryptedPhone };
}
