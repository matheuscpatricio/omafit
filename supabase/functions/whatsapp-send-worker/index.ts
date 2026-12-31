import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { sendTemplateMessage, MetaWhatsappError } from "./_live_shared/meta-whatsapp.ts";
import { storeHasWhatsappMarketingAccess } from "../_shared/store-billing-plan.ts";
import {
  buildMarketingTemplateComponents,
  pollCampaignTryOnJob,
  resolveWidgetPublicId,
  startCampaignTryOnJob,
} from "./_live_shared/campaign-tryon-service.ts";
import {
  checkMarketingFairUse,
  incrementMarketingTryonUsage,
} from "../_shared/whatsapp-marketing-billing.ts";
import { fetchStoreBillingPlan } from "../_shared/store-billing-plan.ts";
import { hasActivePhotoConsent } from "./_live_shared/whatsapp-segment-query.ts";
import type { StoreRef } from "../_shared/whatsapp-marketing-types.ts";
import { decryptPhoneE164, decryptWhatsappConnectionRow } from "../_shared/pii-crypto.ts";
import {
  normalizeImageStorageReference,
  resolveMarketingImageMediaId,
  signSupabaseStorageObjectUrlIfNeeded,
} from "./_live_shared/supabase-storage-sign.ts";

import { runPool } from "../_shared/worker-pool.ts";
import { requireCronSecret } from "../_shared/security-env.ts";
import { buildSignedWhatsappOptOutUrl } from "../_shared/whatsapp-opt-out-url.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SEND_BATCH_SIZE = Number(Deno.env.get("WHATSAPP_SEND_BATCH_SIZE") || "200");
const SEND_CONCURRENCY = Number(Deno.env.get("WHATSAPP_SEND_CONCURRENCY") || "20");
const GENERATE_BATCH_SIZE = Number(Deno.env.get("WHATSAPP_GENERATE_BATCH_SIZE") || "50");
const GENERATE_CONCURRENCY = Number(Deno.env.get("WHATSAPP_GENERATE_CONCURRENCY") || "12");
const GENERATE_POLL_BATCH_SIZE = Number(Deno.env.get("WHATSAPP_GENERATE_POLL_BATCH_SIZE") || "50");
const WORKER_MAX_LOOPS = Number(Deno.env.get("WHATSAPP_WORKER_MAX_LOOPS") || "8");
const MAX_RETRIES = 3;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function storeRefFromRecipient(recipient: {
  store_platform: string;
  store_key: string;
  profile_shop_domain?: string | null;
}): StoreRef {
  return {
    store_platform: recipient.store_platform as StoreRef["store_platform"],
    store_key: recipient.store_key,
    shop_domain: recipient.profile_shop_domain || recipient.store_key,
  };
}

function tenantShopDomainFromRecipient(recipient: {
  store_key: string;
  profile_shop_domain?: string | null;
}): string {
  return String(recipient.profile_shop_domain || recipient.store_key || "").trim().toLowerCase();
}

async function loadRecipientProfile(
  supabase: ReturnType<typeof createClient>,
  recipient: Record<string, unknown>,
): Promise<{
  marketing_whatsapp_consent_at?: string | null;
  marketing_whatsapp_revoked_at?: string | null;
  phone_e164?: string | null;
  shop_domain?: string | null;
} | null> {
  const profileId = recipient.profile_id;
  if (!profileId) return null;
  const tenantDomain = tenantShopDomainFromRecipient(recipient as never);
  const { data: profile } = await supabase
    .from("shopper_shop_profiles")
    .select(
      "shop_domain, marketing_whatsapp_consent_at, marketing_whatsapp_revoked_at, phone_e164, model_image_url, marketing_photo_consent_at, marketing_photo_revoked_at, public_id",
    )
    .eq("id", profileId)
    .eq("shop_domain", tenantDomain)
    .maybeSingle();
  if (!profile) return null;
  return {
    ...profile,
    phone_e164: await decryptPhoneE164(profile.phone_e164),
    model_image_url: profile.model_image_url
      ? normalizeImageStorageReference(String(profile.model_image_url))
      : null,
  };
}

async function activateScheduledCampaigns(supabase: ReturnType<typeof createClient>): Promise<void> {
  const now = new Date().toISOString();
  const { data: due } = await supabase
    .from("whatsapp_campaigns")
    .select("id, segment_id, max_recipients, store_platform, store_key, promoted_collection_handles, generation_mode")
    .eq("status", "scheduled")
    .or(`scheduled_at.is.null,scheduled_at.lte.${now}`);

  for (const campaign of due || []) {
    const { count: existingRecipients } = await supabase
      .from("whatsapp_campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaign.id);

    if (campaign.segment_id && !existingRecipients) {
      const { data: seg } = await supabase
        .from("whatsapp_segments")
        .select("filter_json")
        .eq("id", campaign.segment_id)
        .maybeSingle();
      if (seg) {
        const { materializeCampaignRecipients } = await import("./_live_shared/whatsapp-segment-query.ts");
        try {
          await materializeCampaignRecipients(
            supabase,
            campaign.id,
            {
              store_platform: campaign.store_platform,
              store_key: campaign.store_key,
              shop_domain: campaign.store_key,
            },
            seg.filter_json,
            campaign.max_recipients,
            {
              promotedCollectionHandles: (campaign.promoted_collection_handles as string[]) || [],
              generationMode: (campaign.generation_mode as "personalized_tryon" | "existing_tryon") ||
                "personalized_tryon",
            },
          );
        } catch (err) {
          console.error("[whatsapp-send-worker] materialize failed", campaign.id, err);
          await supabase
            .from("whatsapp_campaigns")
            .update({ status: "cancelled", updated_at: now })
            .eq("id", campaign.id);
          continue;
        }
      }
    }

    await supabase
      .from("whatsapp_campaigns")
      .update({ status: "running", started_at: now, updated_at: now })
      .eq("id", campaign.id);
  }
}

async function processGeneratingRecipients(supabase: ReturnType<typeof createClient>): Promise<number> {
  const { data: generating } = await supabase
    .from("whatsapp_campaign_recipients")
    .select("id, generation_job_id, store_key, store_platform")
    .eq("status", "generating")
    .not("generation_job_id", "is", null)
    .order("updated_at", { ascending: true })
    .limit(GENERATE_POLL_BATCH_SIZE);

  let completed = 0;
  for (const row of generating || []) {
    const poll = await pollCampaignTryOnJob({
      supabase,
      jobId: String(row.generation_job_id),
      shopDomain: tenantShopDomainFromRecipient(row),
    });
    const now = new Date().toISOString();
    if (poll.status === "processing") continue;

    if (poll.status === "completed" && poll.imageUrl) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({
          status: "ready_to_send",
          generated_image_url: normalizeImageStorageReference(poll.imageUrl),
          updated_at: now,
        })
        .eq("id", row.id);
      await incrementMarketingTryonUsage(supabase, tenantShopDomainFromRecipient(row));
      completed++;
      continue;
    }

    await supabase
      .from("whatsapp_campaign_recipients")
      .update({
        status: "failed",
        error_reason: poll.error || "generation_failed",
        updated_at: now,
      })
      .eq("id", row.id);
  }
  return completed;
}

async function processPendingGenerations(supabase: ReturnType<typeof createClient>): Promise<number> {
  const { data: pending } = await supabase
    .from("whatsapp_campaign_recipients")
    .select(
      "id, profile_id, store_platform, store_key, profile_shop_domain, garment_image_url, product_handle, campaign_id",
    )
    .eq("status", "pending")
    .not("campaign_id", "is", null)
    .not("garment_image_url", "is", null)
    .order("created_at", { ascending: true })
    .limit(GENERATE_BATCH_SIZE);

  if (!pending?.length) return 0;

  const results = await runPool(pending, GENERATE_CONCURRENCY, async (recipient) => {
    const shopDomain = tenantShopDomainFromRecipient(recipient);
    if (recipient.profile_shop_domain && recipient.profile_shop_domain !== recipient.store_key) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "cancelled", error_reason: "tenant_mismatch", updated_at: new Date().toISOString() })
        .eq("id", recipient.id);
      return 0;
    }

    const planAllowed = await storeHasWhatsappMarketingAccess(supabase, storeRefFromRecipient(recipient));
    if (!planAllowed) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "cancelled", error_reason: "plan_required", updated_at: new Date().toISOString() })
        .eq("id", recipient.id);
      return 0;
    }

    const plan = await fetchStoreBillingPlan(supabase, storeRefFromRecipient(recipient));
    const fairUse = await checkMarketingFairUse({
      supabase,
      shopDomain,
      plan,
      requestedCount: 1,
    });
    if (!fairUse.allowed) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({
          status: "cancelled",
          error_reason: fairUse.reason || "fair_use_exceeded",
          updated_at: new Date().toISOString(),
        })
        .eq("id", recipient.id);
      return 0;
    }

    const profile = await loadRecipientProfile(supabase, recipient);

    if (!profile || !hasActivePhotoConsent(profile)) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "cancelled", error_reason: "photo_consent_missing", updated_at: new Date().toISOString() })
        .eq("id", recipient.id);
      return 0;
    }

    const publicId = profile.public_id || (await resolveWidgetPublicId(supabase, shopDomain));
    if (!publicId) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "failed", error_reason: "missing_public_id", updated_at: new Date().toISOString() })
        .eq("id", recipient.id);
      return 0;
    }

    const modelImageSigned = await signSupabaseStorageObjectUrlIfNeeded(
      supabase,
      String(profile.model_image_url),
      SUPABASE_URL,
    );
    const garmentImageSigned = await signSupabaseStorageObjectUrlIfNeeded(
      supabase,
      String(recipient.garment_image_url),
      SUPABASE_URL,
    );

    try {
      const { jobId } = await startCampaignTryOnJob({
        supabase,
        shopDomain,
        publicId,
        modelImageUrl: modelImageSigned,
        garmentImageUrl: garmentImageSigned,
        collectionHandle: recipient.product_handle,
      });
      const { data: claimed } = await supabase
        .from("whatsapp_campaign_recipients")
        .update({
          status: "generating",
          generation_job_id: jobId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", recipient.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      return claimed ? 1 : 0;
    } catch (err) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({
          status: "failed",
          error_reason: err instanceof Error ? err.message : "generation_start_failed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", recipient.id);
      return 0;
    }
  });

  return results.reduce((sum, n) => sum + n, 0);
}

async function sendRecipient(
  supabase: ReturnType<typeof createClient>,
  recipient: Record<string, unknown>,
  conn: Record<string, unknown>,
): Promise<"sent" | "failed" | "cancelled" | "retry"> {
  const claimNow = new Date().toISOString();
  const recipientId = String(recipient.id);

  if (recipient.phone_e164) {
    recipient.phone_e164 = await decryptPhoneE164(String(recipient.phone_e164));
  }

  if (recipient.profile_id) {
    if (recipient.profile_shop_domain && recipient.profile_shop_domain !== recipient.store_key) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "cancelled", error_reason: "tenant_mismatch", updated_at: claimNow })
        .eq("id", recipientId);
      return "cancelled";
    }

    const profile = await loadRecipientProfile(supabase, recipient);
    if (
      !profile?.marketing_whatsapp_consent_at ||
      profile.marketing_whatsapp_revoked_at ||
      !profile.phone_e164
    ) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "cancelled", error_reason: "consent_revoked", updated_at: claimNow })
        .eq("id", recipientId);
      return "cancelled";
    }
    recipient.phone_e164 = profile.phone_e164;
  }

  let templateName = Deno.env.get("WHATSAPP_DEFAULT_UTILITY_TEMPLATE") || "omafit_tryon_ready";
  let templateLang = "pt_BR";
  let components: unknown[] = [];

  const connDecrypted = await decryptWhatsappConnectionRow(conn);
  if (!connDecrypted?.access_token || !connDecrypted.phone_number_id) {
    await supabase
      .from("whatsapp_campaign_recipients")
      .update({ status: "failed", error_reason: "no_connection", updated_at: claimNow })
      .eq("id", recipientId);
    return "failed";
  }

  if (recipient.campaign_id) {
    if (!recipient.generated_image_url) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "failed", error_reason: "missing_generated_image", updated_at: claimNow })
        .eq("id", recipientId);
      return "failed";
    }

    const { data: campaign } = await supabase
      .from("whatsapp_campaigns")
      .select("template_id, name, store_key")
      .eq("id", recipient.campaign_id)
      .maybeSingle();
    let templateComponents: unknown[] | null = null;
    if (campaign?.template_id) {
      const { data: tpl } = await supabase
        .from("whatsapp_templates")
        .select("name, language, status, components")
        .eq("id", campaign.template_id)
        .maybeSingle();
      if (tpl?.name) {
        templateName = tpl.name;
        templateLang = tpl.language || "pt_BR";
        templateComponents = Array.isArray(tpl.components) ? tpl.components : null;
      }
    }
    if (recipient.generated_image_url) {
      const imageMediaId = await resolveMarketingImageMediaId({
        supabase,
        rawUrl: String(recipient.generated_image_url),
        projectUrl: SUPABASE_URL,
        phoneNumberId: String(connDecrypted.phone_number_id),
        accessToken: String(connDecrypted.access_token),
      });
      if (!imageMediaId) {
        await supabase
          .from("whatsapp_campaign_recipients")
          .update({ status: "failed", error_reason: "image_not_accessible", updated_at: claimNow })
          .eq("id", recipientId);
        return "failed";
      }

      const optOutButtonIndexRaw = Deno.env.get("WHATSAPP_OPT_OUT_BUTTON_INDEX");
      const optOutButtonIndex = optOutButtonIndexRaw ? Number(optOutButtonIndexRaw) : undefined;
      let optOutUrl: string | null = null;
      if (recipient.profile_id && optOutButtonIndex != null && Number.isFinite(optOutButtonIndex)) {
        optOutUrl = await buildSignedWhatsappOptOutUrl(String(recipient.profile_id));
      }
      const shopLabel = String(campaign?.store_key || recipient.store_key || "nossa loja")
        .replace(/\.myshopify\.com$/i, "")
        .replace(/-/g, " ");
      components = buildMarketingTemplateComponents({
        templateComponents,
        imageMediaId,
        productTitle: String(recipient.product_title || "sua peça favorita"),
        shopName: shopLabel,
        optOutUrl,
        optOutButtonIndex,
      });
    }
  } else if (recipient.automation_kind === "post_tryon") {
    const { data: rule } = await supabase
      .from("whatsapp_automation_rules")
      .select("default_utility_template_id")
      .eq("store_platform", recipient.store_platform)
      .eq("store_key", recipient.store_key)
      .maybeSingle();
    if (rule?.default_utility_template_id) {
      const { data: tpl } = await supabase
        .from("whatsapp_templates")
        .select("name, language")
        .eq("id", rule.default_utility_template_id)
        .maybeSingle();
      if (tpl?.name) {
        templateName = tpl.name;
        templateLang = tpl.language || "pt_BR";
      }
    }
  }

  try {
    const wamid = await sendTemplateMessage(
      String(connDecrypted.phone_number_id),
      String(connDecrypted.access_token),
      String(recipient.phone_e164),
      templateName,
      templateLang,
      components,
    );
    await supabase
      .from("whatsapp_campaign_recipients")
      .update({ status: "sent", wamid, updated_at: new Date().toISOString() })
      .eq("id", recipientId);
    await supabase.from("whatsapp_message_deliveries").insert({
      recipient_id: recipientId,
      wamid,
      status: "sent",
      sent_at: new Date().toISOString(),
    });
    return "sent";
  } catch (err) {
    const retryable = err instanceof MetaWhatsappError && err.retryable;
    const retryCount = Number(recipient.retry_count || 0) + 1;
    const failStatus = retryable && retryCount < MAX_RETRIES ? "ready_to_send" : "failed";
    const revertStatus = recipient.automation_kind === "post_tryon" && failStatus !== "failed"
      ? "pending"
      : failStatus;
    await supabase
      .from("whatsapp_campaign_recipients")
      .update({
        status: revertStatus,
        retry_count: retryCount,
        error_reason: err instanceof Error ? err.message : "send_failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", recipientId);
    return failStatus === "failed" ? "failed" : "retry";
  }
}

async function processSendQueue(supabase: ReturnType<typeof createClient>): Promise<{ sent: number; failed: number }> {
  const { data: queue } = await supabase
    .from("whatsapp_campaign_recipients")
    .select("*")
    .in("status", ["pending", "ready_to_send"])
    .order("created_at", { ascending: true })
    .limit(SEND_BATCH_SIZE);

  const candidates = (queue || []).filter((recipient) => {
    const isCampaignPersonalized =
      recipient.campaign_id && recipient.garment_image_url && !recipient.generated_image_url;
    return !isCampaignPersonalized;
  });

  if (!candidates.length) return { sent: 0, failed: 0 };

  type Claimed = { recipient: Record<string, unknown>; conn: Record<string, unknown> };
  const claimed: Claimed[] = [];
  let failed = 0;

  for (const recipient of candidates) {
    const claimStatus = recipient.status === "ready_to_send" ? "ready_to_send" : "pending";
    const claimNow = new Date().toISOString();
    const { data: lock } = await supabase
      .from("whatsapp_campaign_recipients")
      .update({ status: "processing", updated_at: claimNow })
      .eq("id", recipient.id)
      .eq("status", claimStatus)
      .select("id")
      .maybeSingle();
    if (!lock) continue;

    const { data: conn } = await supabase
      .from("shop_whatsapp_connections")
      .select("*")
      .eq("store_platform", recipient.store_platform)
      .eq("store_key", recipient.store_key)
      .maybeSingle();

    if (!conn) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "failed", error_reason: "no_connection", updated_at: claimNow })
        .eq("id", recipient.id);
      failed++;
      continue;
    }

    if (recipient.profile_shop_domain && recipient.profile_shop_domain !== recipient.store_key) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "cancelled", error_reason: "tenant_mismatch", updated_at: claimNow })
        .eq("id", recipient.id);
      continue;
    }

    const planAllowed = await storeHasWhatsappMarketingAccess(supabase, storeRefFromRecipient(recipient));
    if (!planAllowed) {
      await supabase
        .from("whatsapp_campaign_recipients")
        .update({ status: "cancelled", error_reason: "plan_required", updated_at: claimNow })
        .eq("id", recipient.id);
      continue;
    }

    claimed.push({ recipient, conn });
  }

  const outcomes = await runPool(claimed, SEND_CONCURRENCY, async ({ recipient, conn }) =>
    sendRecipient(supabase, recipient, conn),
  );

  let sent = 0;
  for (const result of outcomes) {
    if (result === "sent") sent++;
    if (result === "failed") failed++;
  }

  return { sent, failed };
}

async function syncRunningCampaignStats(supabase: ReturnType<typeof createClient>): Promise<void> {
  const { data: running } = await supabase
    .from("whatsapp_campaigns")
    .select("id")
    .eq("status", "running");

  const now = new Date().toISOString();
  const activeStatuses = new Set(["pending", "generating", "ready_to_send", "processing"]);

  for (const campaign of running || []) {
    const { data: rows } = await supabase
      .from("whatsapp_campaign_recipients")
      .select("status")
      .eq("campaign_id", campaign.id);

    if (!rows?.length) continue;

    const counts: Record<string, number> = {};
    for (const row of rows) {
      const status = String(row.status || "pending");
      counts[status] = (counts[status] || 0) + 1;
    }

    const stats = {
      pending: (counts.pending || 0) + (counts.generating || 0) + (counts.ready_to_send || 0) +
        (counts.processing || 0),
      sent: counts.sent || 0,
      delivered: counts.delivered || 0,
      read: counts.read || 0,
      failed: (counts.failed || 0) + (counts.cancelled || 0),
    };

    const hasActive = rows.some((row) => activeStatuses.has(String(row.status || "")));
    const update: Record<string, unknown> = { stats, updated_at: now };
    if (!hasActive) {
      update.status = "completed";
      update.completed_at = now;
    }

    await supabase.from("whatsapp_campaigns").update(update).eq("id", campaign.id);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  const authError = requireCronSecret(req);
  if (authError) return authError;

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    await activateScheduledCampaigns(supabase);

    let generationsStarted = 0;
    let generationsCompleted = 0;
    let sent = 0;
    let failed = 0;
    let loops = 0;

    for (let i = 0; i < WORKER_MAX_LOOPS; i++) {
      loops += 1;
      const started = await processPendingGenerations(supabase);
      const completed = await processGeneratingRecipients(supabase);
      const sendResult = await processSendQueue(supabase);
      generationsStarted += started;
      generationsCompleted += completed;
      sent += sendResult.sent;
      failed += sendResult.failed;

      if (started === 0 && completed === 0 && sendResult.sent === 0 && sendResult.failed === 0) {
        break;
      }
    }

    await syncRunningCampaignStats(supabase);

    return json({
      loops,
      generations_started: generationsStarted,
      generations_completed: generationsCompleted,
      sent,
      failed,
      config: {
        send_batch_size: SEND_BATCH_SIZE,
        send_concurrency: SEND_CONCURRENCY,
        generate_batch_size: GENERATE_BATCH_SIZE,
        generate_concurrency: GENERATE_CONCURRENCY,
        worker_max_loops: WORKER_MAX_LOOPS,
      },
    });
  } catch (err) {
    console.error("[whatsapp-send-worker] unhandled", err);
    return json(
      { error: err instanceof Error ? err.message : "worker_failed" },
      500,
    );
  }
});
