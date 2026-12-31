import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { purgeStorageRefs } from "./storage-purge.ts";

const DEFAULT_RETENTION_DAYS = 90;

export interface PiiRetentionResult {
  retention_days: number;
  profiles_phone_cleared: number;
  profiles_photo_cleared: number;
  recipients_cleared: number;
  history_urls_cleared: number;
}

function retentionCutoffIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString();
}

/**
 * Remove PII de marketing após período de retenção (LGPD).
 * - Telefone após revogação WhatsApp antiga
 * - Foto modelo após revogação de foto antiga
 * - Destinatários de campanhas finalizadas
 * - URLs de histórico sem consentimento marketing ativo
 */
export async function runWhatsappPiiRetention(
  supabase: SupabaseClient,
): Promise<PiiRetentionResult> {
  const days = Math.max(
    30,
    Number(Deno.env.get("OMAFIT_PII_RETENTION_DAYS") || DEFAULT_RETENTION_DAYS),
  );
  const cutoff = retentionCutoffIso(days);
  const now = new Date().toISOString();

  let profilesPhoneCleared = 0;
  let profilesPhotoCleared = 0;
  let recipientsCleared = 0;
  let historyUrlsCleared = 0;

  const { data: phoneRevoked } = await supabase
    .from("shopper_shop_profiles")
    .select("id")
    .not("phone_e164", "is", null)
    .not("marketing_whatsapp_revoked_at", "is", null)
    .lt("marketing_whatsapp_revoked_at", cutoff);

  if (phoneRevoked?.length) {
    const ids = phoneRevoked.map((r) => r.id);
    const { data: updated } = await supabase
      .from("shopper_shop_profiles")
      .update({ phone_e164: null, updated_at: now })
      .in("id", ids)
      .select("id");
    profilesPhoneCleared = updated?.length ?? 0;
  }

  const { data: photoRevoked } = await supabase
    .from("shopper_shop_profiles")
    .select("id, model_image_url")
    .not("model_image_url", "is", null)
    .not("marketing_photo_revoked_at", "is", null)
    .lt("marketing_photo_revoked_at", cutoff);

  if (photoRevoked?.length) {
    await purgeStorageRefs(
      supabase,
      photoRevoked.map((r) => r.model_image_url as string),
    );
    const ids = photoRevoked.map((r) => r.id);
    const { data: updated } = await supabase
      .from("shopper_shop_profiles")
      .update({ model_image_url: null, updated_at: now })
      .in("id", ids)
      .select("id");
    profilesPhotoCleared = updated?.length ?? 0;
  }

  const { data: staleRecipients } = await supabase
    .from("whatsapp_campaign_recipients")
    .select("id, generated_image_url, garment_image_url")
    .in("status", ["delivered", "read", "failed", "cancelled", "sent"])
    .lt("updated_at", cutoff)
    .or("phone_e164.not.is.null,generated_image_url.not.is.null");

  if (staleRecipients?.length) {
    await purgeStorageRefs(
      supabase,
      staleRecipients.flatMap((r) => [r.generated_image_url, r.garment_image_url]),
    );
    const ids = staleRecipients.map((r) => r.id);
    const { data: updated } = await supabase
      .from("whatsapp_campaign_recipients")
      .update({
        phone_e164: null,
        generated_image_url: null,
        garment_image_url: null,
        updated_at: now,
      })
      .in("id", ids)
      .select("id");
    recipientsCleared = updated?.length ?? 0;
  }

  const { data: revokedProfiles } = await supabase
    .from("shopper_shop_profiles")
    .select("id")
    .not("marketing_whatsapp_revoked_at", "is", null)
    .lt("marketing_whatsapp_revoked_at", cutoff);

  if (revokedProfiles?.length) {
    const profileIds = revokedProfiles.map((p) => p.id);
    const { data: historyRows } = await supabase
      .from("shopper_tryon_history")
      .select("id, result_image_url")
      .in("profile_id", profileIds)
      .not("result_image_url", "is", null);

    if (historyRows?.length) {
      await purgeStorageRefs(
        supabase,
        historyRows.map((h) => h.result_image_url as string),
      );
      const ids = historyRows.map((h) => h.id);
      const { data: updated } = await supabase
        .from("shopper_tryon_history")
        .update({ result_image_url: null })
        .in("id", ids)
        .select("id");
      historyUrlsCleared = updated?.length ?? 0;
    }
  }

  return {
    retention_days: days,
    profiles_phone_cleared: profilesPhoneCleared,
    profiles_photo_cleared: profilesPhotoCleared,
    recipients_cleared: recipientsCleared,
    history_urls_cleared: historyUrlsCleared,
  };
}
