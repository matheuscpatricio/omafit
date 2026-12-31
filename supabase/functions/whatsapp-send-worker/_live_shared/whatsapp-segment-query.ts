import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import type { CampaignGenerationMode, StoreRef, WhatsappSegmentFilter } from "../../_shared/whatsapp-marketing-types.ts";
import { hasActiveMarketingConsent } from "../../_shared/merchant-store-auth.ts";
import {
  loadCampaignCatalogProducts,
  pickProductForProfile,
} from "../../_shared/campaign-catalog.ts";
import { fetchStoreBillingPlan } from "../../_shared/store-billing-plan.ts";
import {
  checkMarketingFairUse,
  resolveDefaultMaxRecipients,
} from "../../_shared/whatsapp-marketing-billing.ts";
import { profileBelongsToStore, resolveTenantShopDomain } from "./whatsapp-store-tenant.ts";
import { encryptPhoneE164, decryptProfilePhoneRows } from "../../_shared/pii-crypto.ts";
import { normalizeImageStorageReference } from "./supabase-storage-sign.ts";
import { upsertCampaignRecipientsBatched } from "../../_shared/whatsapp-recipients-batch.ts";

export function hasActivePhotoConsent(row: {
  model_image_url?: string | null;
  marketing_photo_consent_at?: string | null;
  marketing_photo_revoked_at?: string | null;
}): boolean {
  return Boolean(
    row.model_image_url &&
      row.marketing_photo_consent_at &&
      !row.marketing_photo_revoked_at,
  );
}

const PROFILE_SELECT =
  "id, shop_domain, phone_e164, marketing_whatsapp_consent_at, marketing_whatsapp_revoked_at, model_image_url, marketing_photo_consent_at, marketing_photo_revoked_at";

function filterEligibleProfiles(
  profiles: Array<Record<string, unknown>>,
  filter: WhatsappSegmentFilter,
): Array<Record<string, unknown>> {
  return profiles.filter((row) => {
    if (filter.has_marketing_consent !== false && !hasActiveMarketingConsent(row as never)) return false;
    if (filter.has_photo_consent && !hasActivePhotoConsent(row as never)) return false;
    return true;
  });
}

async function applyHistoryFilter(
  supabase: SupabaseClient,
  eligible: Array<Record<string, unknown>>,
  filter: WhatsappSegmentFilter,
): Promise<Array<Record<string, unknown>>> {
  const sinceDays = filter.tryon_since_days ?? 30;
  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - sinceDays);
  const productHandles = new Set(
    (filter.product_handles || []).map((h) => h.trim().toLowerCase()).filter(Boolean),
  );

  if (productHandles.size === 0 && !filter.recommended_size) return eligible;

  const profileIds = eligible.map((r) => String(r.id));
  if (!profileIds.length) return [];

  const { data: historyRows, error: histErr } = await supabase
    .from("shopper_tryon_history")
    .select("profile_id, product_handle, recommended_size, created_at")
    .in("profile_id", profileIds)
    .gte("created_at", sinceDate.toISOString());

  if (histErr) throw histErr;

  const matchedProfiles = new Set<string>();
  for (const h of historyRows || []) {
    if (productHandles.size > 0) {
      const handle = String(h.product_handle || "").toLowerCase();
      if (!productHandles.has(handle)) continue;
    }
    if (filter.recommended_size) {
      if (String(h.recommended_size || "").toUpperCase() !== filter.recommended_size.toUpperCase()) {
        continue;
      }
    }
    matchedProfiles.add(String(h.profile_id));
  }
  return eligible.filter((r) => matchedProfiles.has(String(r.id)));
}

type TryonHistoryRow = {
  profile_id: string;
  product_handle: string | null;
  recommended_size: string | null;
  result_image_url: string | null;
  created_at: string;
};

function sinceDateFromFilter(filter: WhatsappSegmentFilter): Date {
  const sinceDays = filter.tryon_since_days ?? 30;
  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - sinceDays);
  return sinceDate;
}

async function loadTryonHistoryForProfiles(
  supabase: SupabaseClient,
  profileIds: string[],
  filter: WhatsappSegmentFilter,
): Promise<TryonHistoryRow[]> {
  if (!profileIds.length) return [];
  const sinceDate = sinceDateFromFilter(filter);
  const { data, error } = await supabase
    .from("shopper_tryon_history")
    .select("profile_id, product_handle, recommended_size, result_image_url, created_at")
    .in("profile_id", profileIds)
    .gte("created_at", sinceDate.toISOString())
    .not("result_image_url", "is", null)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data || []) as TryonHistoryRow[];
}

function pickLatestTryonPerProfile(
  historyRows: TryonHistoryRow[],
  allowedHandles?: Set<string>,
): Map<string, TryonHistoryRow> {
  const latest = new Map<string, TryonHistoryRow>();
  for (const row of historyRows) {
    const profileId = String(row.profile_id);
    if (latest.has(profileId)) continue;
    const handle = String(row.product_handle || "").trim().toLowerCase();
    if (!row.result_image_url?.trim()) continue;
    if (allowedHandles && allowedHandles.size > 0 && !allowedHandles.has(handle)) continue;
    latest.set(profileId, row);
  }
  return latest;
}

export interface SegmentCountOptions {
  generationMode?: CampaignGenerationMode;
  promotedCollectionHandles?: string[];
}

export async function countSegmentProfiles(
  supabase: SupabaseClient,
  store: StoreRef,
  filter: WhatsappSegmentFilter,
  options?: SegmentCountOptions,
): Promise<number> {
  const generationMode = options?.generationMode || "personalized_tryon";
  if (generationMode === "existing_tryon") {
    return countExistingTryonProfiles(supabase, store, filter, options?.promotedCollectionHandles || []);
  }

  const shopDomain = resolveTenantShopDomain(store);
  const { data, error } = await supabase
    .from("shopper_shop_profiles")
    .select(PROFILE_SELECT, { count: "exact", head: false })
    .eq("shop_domain", shopDomain);

  if (error) throw error;

  let eligible = filterEligibleProfiles(data || [], filter);
  eligible = eligible.filter((row) => profileBelongsToStore(row as { shop_domain?: string }, store));
  eligible = await decryptProfilePhoneRows(eligible);
  eligible = await applyHistoryFilter(supabase, eligible, filter);
  return eligible.length;
}

async function countExistingTryonProfiles(
  supabase: SupabaseClient,
  store: StoreRef,
  filter: WhatsappSegmentFilter,
  collectionHandles: string[],
): Promise<number> {
  const shopDomain = resolveTenantShopDomain(store);
  const segmentFilter: WhatsappSegmentFilter = {
    ...filter,
    has_photo_consent: false,
  };

  const { data, error } = await supabase
    .from("shopper_shop_profiles")
    .select(PROFILE_SELECT, { count: "exact", head: false })
    .eq("shop_domain", shopDomain);

  if (error) throw error;

  let eligible = filterEligibleProfiles(data || [], segmentFilter);
  eligible = eligible.filter((row) => profileBelongsToStore(row as { shop_domain?: string }, store));
  if (!eligible.length) return 0;

  let allowedHandles: Set<string> | undefined;
  if (collectionHandles.length) {
    const catalogProducts = await loadCampaignCatalogProducts(supabase, store, collectionHandles);
    allowedHandles = new Set(catalogProducts.map((p) => p.handle.toLowerCase()));
    if (!allowedHandles.size) return 0;
  }

  const historyRows = await loadTryonHistoryForProfiles(
    supabase,
    eligible.map((r) => String(r.id)),
    segmentFilter,
  );
  const latestByProfile = pickLatestTryonPerProfile(historyRows, allowedHandles);
  return latestByProfile.size;
}

export interface MaterializeCampaignOptions {
  promotedCollectionHandles?: string[];
  generationMode?: CampaignGenerationMode;
  catalogProducts?: Array<{
    handle: string;
    title: string;
    imageUrl: string;
    productUrl: string;
  }>;
}

export async function materializeCampaignRecipients(
  supabase: SupabaseClient,
  campaignId: string,
  store: StoreRef,
  filter: WhatsappSegmentFilter,
  maxRecipients?: number | null,
  options?: MaterializeCampaignOptions,
): Promise<number> {
  const generationMode = options?.generationMode || "personalized_tryon";
  if (generationMode === "existing_tryon") {
    return materializeExistingTryonRecipients(
      supabase,
      campaignId,
      store,
      filter,
      maxRecipients,
      options?.promotedCollectionHandles || [],
      options,
    );
  }

  const shopDomain = resolveTenantShopDomain(store);
  const collectionHandles = (options?.promotedCollectionHandles || []).filter(Boolean);
  if (!collectionHandles.length) {
    throw new Error("promoted_collection_handles is required");
  }

  const segmentFilter: WhatsappSegmentFilter = {
    ...filter,
    has_photo_consent: true,
  };

  const { data: profiles, error } = await supabase
    .from("shopper_shop_profiles")
    .select(PROFILE_SELECT)
    .eq("shop_domain", shopDomain);

  if (error) throw error;

  let eligible = filterEligibleProfiles(profiles || [], segmentFilter);
  eligible = eligible.filter((row) => profileBelongsToStore(row as { shop_domain?: string }, store));
  eligible = await decryptProfilePhoneRows(eligible);
  eligible = await applyHistoryFilter(supabase, eligible, segmentFilter);

  if (maxRecipients && maxRecipients > 0) {
    eligible = eligible.slice(0, maxRecipients);
  }

  const plan = await fetchStoreBillingPlan(supabase, store);
  if (!maxRecipients || maxRecipients <= 0) {
    const defaultMax = resolveDefaultMaxRecipients(plan);
    if (defaultMax > 0) {
      eligible = eligible.slice(0, defaultMax);
    }
  }

  if (!eligible.length) return 0;

  const fairUse = await checkMarketingFairUse({
    supabase,
    shopDomain,
    plan,
    requestedCount: eligible.length,
  });
  if (!fairUse.allowed) {
    throw new Error(fairUse.reason || "fair_use_exceeded");
  }

  const catalogProducts =
    options?.catalogProducts?.length
      ? options.catalogProducts
      : await loadCampaignCatalogProducts(supabase, store, collectionHandles);
  if (!catalogProducts.length) {
    throw new Error("No products found in promoted collections");
  }

  const rows = await Promise.all(
    eligible
      .filter((p) => profileBelongsToStore(p as { shop_domain?: string }, store))
      .map(async (p) => {
        const profileId = String(p.id);
        const product = catalogProducts.length ? pickProductForProfile(profileId, catalogProducts) : null;
        return {
          campaign_id: campaignId,
          profile_id: profileId,
          store_platform: store.store_platform,
          store_key: store.store_key,
          profile_shop_domain: shopDomain,
          phone_e164: await encryptPhoneE164(p.phone_e164),
          status: "pending",
          product_handle: product?.handle ?? null,
          product_title: product?.title ?? null,
          garment_image_url: product?.imageUrl ?? null,
          product_page_url: product?.productUrl ?? null,
        };
      }),
  );

  await upsertCampaignRecipientsBatched(supabase, rows);
  return rows.length;
}

async function materializeExistingTryonRecipients(
  supabase: SupabaseClient,
  campaignId: string,
  store: StoreRef,
  filter: WhatsappSegmentFilter,
  maxRecipients: number | null | undefined,
  collectionHandles: string[],
  options?: MaterializeCampaignOptions,
): Promise<number> {
  const shopDomain = resolveTenantShopDomain(store);
  const segmentFilter: WhatsappSegmentFilter = {
    ...filter,
    has_photo_consent: false,
  };

  const { data: profiles, error } = await supabase
    .from("shopper_shop_profiles")
    .select(PROFILE_SELECT)
    .eq("shop_domain", shopDomain);

  if (error) throw error;

  let eligible = filterEligibleProfiles(profiles || [], segmentFilter);
  eligible = eligible.filter((row) => profileBelongsToStore(row as { shop_domain?: string }, store));
  eligible = await decryptProfilePhoneRows(eligible);
  if (!eligible.length) return 0;

  let catalogByHandle = new Map<string, { title: string; productUrl: string | null }>();
  let allowedHandles: Set<string> | undefined;
  if (collectionHandles.length) {
    const catalogProducts =
      options?.catalogProducts?.length
        ? options.catalogProducts
        : await loadCampaignCatalogProducts(supabase, store, collectionHandles);
    if (!catalogProducts.length) {
      throw new Error("No products found in promoted collections");
    }
    allowedHandles = new Set(catalogProducts.map((p) => p.handle.toLowerCase()));
    catalogByHandle = new Map(
      catalogProducts.map((p) => [p.handle.toLowerCase(), { title: p.title, productUrl: p.productUrl }]),
    );
  }

  const historyRows = await loadTryonHistoryForProfiles(
    supabase,
    eligible.map((r) => String(r.id)),
    segmentFilter,
  );
  const latestByProfile = pickLatestTryonPerProfile(historyRows, allowedHandles);
  if (!latestByProfile.size) return 0;

  let recipients = await Promise.all(
    eligible
      .map(async (p) => {
        const profileId = String(p.id);
        const tryon = latestByProfile.get(profileId);
        if (!tryon) return null;
        const handle = String(tryon.product_handle || "").trim().toLowerCase();
        const catalog = catalogByHandle.get(handle);
        return {
          campaign_id: campaignId,
          profile_id: profileId,
          store_platform: store.store_platform,
          store_key: store.store_key,
          profile_shop_domain: shopDomain,
          phone_e164: await encryptPhoneE164(p.phone_e164),
          status: "ready_to_send",
          product_handle: tryon.product_handle,
          product_title: catalog?.title || tryon.product_handle,
          garment_image_url: null,
          generated_image_url: normalizeImageStorageReference(String(tryon.result_image_url || "")),
          product_page_url: catalog?.productUrl ?? null,
        };
      }),
  );
  recipients = recipients.filter(Boolean) as Array<Record<string, unknown>>;

  const plan = await fetchStoreBillingPlan(supabase, store);
  if (maxRecipients && maxRecipients > 0) {
    recipients = recipients.slice(0, maxRecipients);
  } else {
    const defaultMax = resolveDefaultMaxRecipients(plan);
    if (defaultMax > 0) {
      recipients = recipients.slice(0, defaultMax);
    }
  }

  if (!recipients.length) return 0;

  const fairUse = await checkMarketingFairUse({
    supabase,
    shopDomain,
    plan,
    requestedCount: recipients.length,
    skipTryonMeter: true,
  });
  if (!fairUse.allowed) {
    throw new Error(fairUse.reason || "fair_use_exceeded");
  }

  await upsertCampaignRecipientsBatched(supabase, recipients);
  return recipients.length;
}
