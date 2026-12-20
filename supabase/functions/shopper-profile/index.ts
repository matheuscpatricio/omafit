import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import type {
  ShopperMeasurements,
  ShopperProfileEventBody,
  ShopperProfileEventName,
  ShopperProfileHistoryBody,
  ShopperProfileMarketingBody,
  ShopperProfilePutBody,
  ShopperProfileResponse,
  ShopperTryonHistoryEntry,
} from "../_shared/shopper-profile-types.ts";
import {
  maskPhoneE164,
  normalizePhoneE164,
} from "../_shared/merchant-store-auth.ts";
import {
  enqueuePostTryonUtility,
  profileEligibleForUtility,
} from "../_shared/whatsapp-enqueue-utility.ts";
import {
  resolveStoreRefFromShopDomain,
  shopDomainHasWhatsappMarketingAccess,
  whatsappMarketingAccessDeniedHint,
} from "../_shared/store-billing-plan.ts";
import { encryptPhoneE164, decryptPhoneE164, PiiEncryptionRequiredError } from "../_shared/pii-crypto.ts";
import { normalizeImageStorageReference } from "../_shared/supabase-storage-sign.ts";
import { purgeStorageRefs } from "../_shared/storage-purge.ts";
import { validateWidgetKey } from "../_shared/widget-key-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const MAX_HISTORY = 5;

const VALID_EVENTS = new Set<ShopperProfileEventName>([
  "profile_offered",
  "profile_accepted",
  "profile_saved",
  "profile_skipped_calculator",
  "profile_deleted",
  "marketing_whatsapp_opted_in",
  "marketing_whatsapp_revoked",
  "marketing_photo_opted_in",
  "marketing_photo_revoked",
]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizeShopDomain(value: string | null | undefined): string {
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

function isValidMeasurements(raw: unknown): raw is ShopperMeasurements {
  if (!raw || typeof raw !== "object") return false;
  const m = raw as Record<string, unknown>;
  const gender = m.gender;
  const height = Number(m.height);
  const weight = Number(m.weight);
  const bodyType = Number(m.bodyType ?? m.bodyTypeIndex ?? 0);
  const fit = Number(m.fit ?? m.fitIndex ?? 0);
  if (gender !== "male" && gender !== "female") return false;
  if (!Number.isFinite(height) || height < 100 || height > 250) return false;
  if (!Number.isFinite(weight) || weight < 30 || weight > 300) return false;
  if (!Number.isFinite(bodyType) || bodyType < 0 || bodyType > 4) return false;
  if (!Number.isFinite(fit) || fit < 0 || fit > 2) return false;
  return true;
}

function normalizeMeasurements(raw: ShopperMeasurements): ShopperMeasurements {
  const bodyTypeIndex = Number(raw.bodyTypeIndex ?? raw.bodyType ?? 0);
  const fitIndex = Number(raw.fitIndex ?? raw.fit ?? 0);
  return {
    gender: raw.gender,
    height: Math.round(Number(raw.height)),
    weight: Number(raw.weight),
    bodyType: bodyTypeIndex,
    fit: fitIndex,
    bodyTypeIndex,
    fitIndex,
  };
}

async function fetchProfileWithHistory(
  supabase: ReturnType<typeof createClient>,
  shopDomain: string,
  deviceId: string,
): Promise<ShopperProfileResponse | null> {
  const { data: profile, error } = await supabase
    .from("shopper_shop_profiles")
    .select("*")
    .eq("shop_domain", shopDomain)
    .eq("device_id", deviceId)
    .maybeSingle();

  if (error) {
    console.error("[shopper-profile] fetch profile failed:", error);
    throw new Error("Failed to fetch profile");
  }
  if (!profile) return null;

  const { data: historyRows, error: historyError } = await supabase
    .from("shopper_tryon_history")
    .select("id, product_handle, recommended_size, result_image_url, tryon_session_id, created_at")
    .eq("profile_id", profile.id)
    .order("created_at", { ascending: false })
    .limit(MAX_HISTORY);

  if (historyError) {
    console.error("[shopper-profile] fetch history failed:", historyError);
    throw new Error("Failed to fetch history");
  }

  return {
    id: profile.id,
    shop_domain: profile.shop_domain,
    device_id: profile.device_id,
    public_id: profile.public_id,
    email: profile.email,
    phone_e164_masked: maskPhoneE164(await decryptPhoneE164(profile.phone_e164)),
    marketing_whatsapp_consent_at: profile.marketing_whatsapp_consent_at ?? null,
    marketing_whatsapp_revoked_at: profile.marketing_whatsapp_revoked_at ?? null,
    marketing_photo_consent_at: profile.marketing_photo_consent_at ?? null,
    marketing_photo_revoked_at: profile.marketing_photo_revoked_at ?? null,
    model_photo_saved: Boolean(profile.model_image_url),
    measurements: profile.measurements as ShopperMeasurements,
    consent_granted_at: profile.consent_granted_at,
    consent_revoked_at: profile.consent_revoked_at,
    created_at: profile.created_at,
    updated_at: profile.updated_at,
    history: (historyRows || []) as ShopperTryonHistoryEntry[],
  };
}

function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const value = String(email).trim();
  const at = value.indexOf("@");
  if (at <= 1) return "***";
  return `${value[0]}***${value.slice(at)}`;
}

function sanitizeProfileForClient(profile: ShopperProfileResponse): ShopperProfileResponse {
  return {
    ...profile,
    email: maskEmail(profile.email),
  };
}

async function purgeProfileMedia(
  supabase: ReturnType<typeof createClient>,
  profileId: string,
): Promise<void> {
  const { data: profile } = await supabase
    .from("shopper_shop_profiles")
    .select("model_image_url")
    .eq("id", profileId)
    .maybeSingle();
  const { data: history } = await supabase
    .from("shopper_tryon_history")
    .select("result_image_url")
    .eq("profile_id", profileId);
  const refs = [
    profile?.model_image_url,
    ...(history || []).map((h) => h.result_image_url),
  ];
  await purgeStorageRefs(supabase, refs);
}

function profileHasActiveConsent(profile: ShopperProfileResponse): boolean {
  return Boolean(profile.consent_granted_at) && !profile.consent_revoked_at;
}

async function trimHistoryToMax(
  supabase: ReturnType<typeof createClient>,
  profileId: string,
): Promise<void> {
  const { data: rows, error } = await supabase
    .from("shopper_tryon_history")
    .select("id")
    .eq("profile_id", profileId)
    .order("created_at", { ascending: false });

  if (error || !rows || rows.length <= MAX_HISTORY) return;

  const toDelete = rows.slice(MAX_HISTORY).map((r) => r.id);
  if (!toDelete.length) return;

  await supabase.from("shopper_tryon_history").delete().in("id", toDelete);
}

async function recordEvent(
  supabase: ReturnType<typeof createClient>,
  shopDomain: string,
  deviceId: string,
  event: ShopperProfileEventName,
): Promise<void> {
  if (!VALID_EVENTS.has(event)) return;
  const { error } = await supabase.from("shopper_profile_events").insert({
    shop_domain: shopDomain,
    device_id: deviceId,
    event,
  });
  if (error) {
    console.warn("[shopper-profile] event insert failed:", error);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse({ error: "Server misconfigured" }, 500);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  try {
    if (req.method === "GET") {
      const url = new URL(req.url);
      const shopDomain = normalizeShopDomain(url.searchParams.get("shop_domain"));
      const deviceId = String(url.searchParams.get("device_id") || "").trim();
      const publicId = String(url.searchParams.get("public_id") || "").trim();

      if (!shopDomain || !deviceId || !publicId) {
        return jsonResponse({ error: "shop_domain, device_id and public_id are required" }, 400);
      }

      const keyCheck = await validateWidgetKey(supabase, publicId, shopDomain, {
        requireDomainMatch: true,
      });
      if (!keyCheck.ok) {
        return jsonResponse({ error: keyCheck.error }, keyCheck.status);
      }

      const profile = await fetchProfileWithHistory(supabase, shopDomain, deviceId);
      if (!profile || !profileHasActiveConsent(profile) || !isValidMeasurements(profile.measurements)) {
        return jsonResponse({ error: "Profile not found" }, 404);
      }

      return jsonResponse({ profile: sanitizeProfileForClient(profile) });
    }

    if (req.method === "PATCH") {
      const body = (await req.json()) as ShopperProfileMarketingBody;
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const deviceId = String(body.device_id || "").trim();
      const publicId = String(body.public_id || "").trim();

      if (!shopDomain || !deviceId || !publicId) {
        return jsonResponse({ error: "shop_domain, device_id and public_id are required" }, 400);
      }

      const keyCheck = await validateWidgetKey(supabase, publicId, shopDomain, {
        requireDomainMatch: true,
      });
      if (!keyCheck.ok) {
        return jsonResponse({ error: keyCheck.error }, keyCheck.status);
      }

      const now = new Date().toISOString();

      if (body.revoke_marketing_whatsapp) {
        await supabase
          .from("shopper_shop_profiles")
          .update({
            marketing_whatsapp_revoked_at: now,
            updated_at: now,
          })
          .eq("shop_domain", shopDomain)
          .eq("device_id", deviceId);
        await recordEvent(supabase, shopDomain, deviceId, "marketing_whatsapp_revoked");
        const profile = await fetchProfileWithHistory(supabase, shopDomain, deviceId);
        return jsonResponse({ profile: profile ? sanitizeProfileForClient(profile) : null });
      }

      if (body.revoke_marketing_photo) {
        const { data: existingPhoto } = await supabase
          .from("shopper_shop_profiles")
          .select("id, model_image_url")
          .eq("shop_domain", shopDomain)
          .eq("device_id", deviceId)
          .maybeSingle();
        if (existingPhoto?.model_image_url) {
          await purgeStorageRefs(supabase, [existingPhoto.model_image_url]);
        }
        await supabase
          .from("shopper_shop_profiles")
          .update({
            marketing_photo_revoked_at: now,
            model_image_url: null,
            updated_at: now,
          })
          .eq("shop_domain", shopDomain)
          .eq("device_id", deviceId);
        await recordEvent(supabase, shopDomain, deviceId, "marketing_photo_revoked");
        const profile = await fetchProfileWithHistory(supabase, shopDomain, deviceId);
        return jsonResponse({ profile: profile ? sanitizeProfileForClient(profile) : null });
      }

      if (!body.marketing_whatsapp_consent) {
        return jsonResponse({ error: "marketing_whatsapp_consent must be true" }, 400);
      }

      const { data: existingProfile } = await supabase
        .from("shopper_shop_profiles")
        .select("id, consent_granted_at, consent_revoked_at")
        .eq("shop_domain", shopDomain)
        .eq("device_id", deviceId)
        .maybeSingle();

      if (
        !existingProfile?.consent_granted_at ||
        existingProfile.consent_revoked_at
      ) {
        const { error: bootstrapError } = await supabase.from("shopper_shop_profiles").upsert(
          {
            shop_domain: shopDomain,
            device_id: deviceId,
            public_id: publicId,
            consent_granted_at: now,
            consent_revoked_at: null,
            updated_at: now,
          },
          { onConflict: "shop_domain,device_id" },
        );
        if (bootstrapError) {
          console.error("[shopper-profile] marketing bootstrap consent failed:", bootstrapError);
          return jsonResponse({ error: "Failed to prepare profile for marketing opt-in" }, 500);
        }
      }

      if (!(await shopDomainHasWhatsappMarketingAccess(supabase, shopDomain))) {
        return jsonResponse({ error: "plan_required", hint: whatsappMarketingAccessDeniedHint() }, 403);
      }

      const phoneE164 = normalizePhoneE164(String(body.phone || ""));
      if (!phoneE164) {
        return jsonResponse({ error: "Invalid phone number" }, 400);
      }

      const modelImageUrl = body.model_image_url ? String(body.model_image_url).trim() : null;
      const photoConsent = Boolean(body.marketing_photo_consent);
      if (photoConsent && !modelImageUrl) {
        return jsonResponse({ error: "model_image_url is required when marketing_photo_consent is true" }, 400);
      }

      const encryptedPhone = await encryptPhoneE164(phoneE164);
      const normalizedModelUrl = modelImageUrl ? normalizeImageStorageReference(modelImageUrl) : null;

      const { error: upsertError } = await supabase.from("shopper_shop_profiles").upsert(
        (() => {
          const payload: Record<string, unknown> = {
            shop_domain: shopDomain,
            device_id: deviceId,
            public_id: publicId,
            phone_e164: encryptedPhone,
            marketing_whatsapp_consent_at: now,
            marketing_whatsapp_revoked_at: null,
            updated_at: now,
          };
          if (photoConsent && normalizedModelUrl) {
            payload.model_image_url = normalizedModelUrl;
            payload.marketing_photo_consent_at = now;
            payload.marketing_photo_revoked_at = null;
          }
          return payload;
        })(),
        { onConflict: "shop_domain,device_id" },
      );

      if (upsertError) {
        console.error("[shopper-profile] marketing upsert failed:", upsertError);
        return jsonResponse({ error: "Failed to save marketing consent" }, 500);
      }

      await recordEvent(supabase, shopDomain, deviceId, "marketing_whatsapp_opted_in");
      if (photoConsent) {
        await recordEvent(supabase, shopDomain, deviceId, "marketing_photo_opted_in");
      }
      const profile = await fetchProfileWithHistory(supabase, shopDomain, deviceId);
      return jsonResponse({ profile: profile ? sanitizeProfileForClient(profile) : null });
    }

    if (req.method === "PUT") {
      const body = (await req.json()) as ShopperProfilePutBody;
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const deviceId = String(body.device_id || "").trim();
      const publicId = String(body.public_id || "").trim();

      if (!shopDomain || !deviceId || !publicId) {
        return jsonResponse({ error: "shop_domain, device_id and public_id are required" }, 400);
      }
      if (!body.consent) {
        return jsonResponse({ error: "consent must be true to save profile" }, 400);
      }
      if (!isValidMeasurements(body.measurements)) {
        return jsonResponse({ error: "Invalid measurements" }, 400);
      }

      const keyCheck = await validateWidgetKey(supabase, publicId, shopDomain, {
        requireDomainMatch: true,
      });
      if (!keyCheck.ok) {
        return jsonResponse({ error: keyCheck.error }, keyCheck.status);
      }

      const measurements = normalizeMeasurements(body.measurements);
      const now = new Date().toISOString();
      const email = body.email ? String(body.email).trim().slice(0, 320) || null : null;

      const { data: upserted, error: upsertError } = await supabase
        .from("shopper_shop_profiles")
        .upsert(
          {
            shop_domain: shopDomain,
            device_id: deviceId,
            public_id: publicId,
            email,
            measurements,
            consent_granted_at: now,
            consent_revoked_at: null,
            updated_at: now,
          },
          { onConflict: "shop_domain,device_id" },
        )
        .select("id")
        .single();

      if (upsertError || !upserted) {
        console.error("[shopper-profile] upsert failed:", upsertError);
        return jsonResponse({ error: "Failed to save profile" }, 500);
      }

      await recordEvent(supabase, shopDomain, deviceId, body.event || "profile_saved");

      const profile = await fetchProfileWithHistory(supabase, shopDomain, deviceId);
      return jsonResponse({ profile: profile ? sanitizeProfileForClient(profile) : null });
    }

    if (req.method === "DELETE") {
      const url = new URL(req.url);
      let shopDomain = normalizeShopDomain(url.searchParams.get("shop_domain"));
      let deviceId = String(url.searchParams.get("device_id") || "").trim();
      let publicId = String(url.searchParams.get("public_id") || "").trim();

      if (!shopDomain || !deviceId) {
        try {
          const body = await req.json();
          shopDomain = normalizeShopDomain(body.shop_domain) || shopDomain;
          deviceId = String(body.device_id || "").trim() || deviceId;
          publicId = String(body.public_id || "").trim() || publicId;
        } catch {
          /* query params only */
        }
      }

      if (!shopDomain || !deviceId || !publicId) {
        return jsonResponse({ error: "shop_domain, device_id and public_id are required" }, 400);
      }

      const keyCheck = await validateWidgetKey(supabase, publicId, shopDomain, {
        requireDomainMatch: true,
      });
      if (!keyCheck.ok) {
        return jsonResponse({ error: keyCheck.error }, keyCheck.status);
      }

      const { data: existing } = await supabase
        .from("shopper_shop_profiles")
        .select("id")
        .eq("shop_domain", shopDomain)
        .eq("device_id", deviceId)
        .maybeSingle();

      if (existing?.id) {
        await purgeProfileMedia(supabase, existing.id);
        await supabase.from("shopper_tryon_history").delete().eq("profile_id", existing.id);
        await supabase.from("shopper_shop_profiles").delete().eq("id", existing.id);
      }

      await recordEvent(supabase, shopDomain, deviceId, "profile_deleted");

      return jsonResponse({ success: true });
    }

    if (req.method === "POST") {
      const body = await req.json();
      const action = String(body.action || "history").trim();

      if (action === "export") {
        const exportBody = body as ShopperProfileEventBody & { public_id?: string };
        const shopDomain = normalizeShopDomain(exportBody.shop_domain);
        const deviceId = String(exportBody.device_id || "").trim();
        const publicId = String(exportBody.public_id || "").trim();

        if (!shopDomain || !deviceId || !publicId) {
          return jsonResponse({ error: "shop_domain, device_id and public_id are required" }, 400);
        }

        const keyCheck = await validateWidgetKey(supabase, publicId, shopDomain, {
          requireDomainMatch: true,
        });
        if (!keyCheck.ok) {
          return jsonResponse({ error: keyCheck.error }, keyCheck.status);
        }

        const profile = await fetchProfileWithHistory(supabase, shopDomain, deviceId);
        if (!profile) return jsonResponse({ error: "Profile not found" }, 404);

        return jsonResponse({
          exported_at: new Date().toISOString(),
          format: "omafit-shopper-profile-v1",
          legal_basis_note:
            "Exportação para portabilidade (LGPD art. 18 V / GDPR art. 20). Dados de marketing sujeitos a consentimento.",
          profile,
        });
      }

      if (action === "event") {
        const eventBody = body as ShopperProfileEventBody & { public_id?: string };
        const shopDomain = normalizeShopDomain(eventBody.shop_domain);
        const deviceId = String(eventBody.device_id || "").trim();
        const publicId = String(eventBody.public_id || "").trim();
        const event = eventBody.event;

        if (!shopDomain || !deviceId || !publicId || !event) {
          return jsonResponse({ error: "shop_domain, device_id, public_id and event are required" }, 400);
        }
        if (!VALID_EVENTS.has(event)) {
          return jsonResponse({ error: "Invalid event" }, 400);
        }

        const keyCheck = await validateWidgetKey(supabase, publicId, shopDomain, {
          requireDomainMatch: true,
        });
        if (!keyCheck.ok) {
          return jsonResponse({ error: keyCheck.error }, keyCheck.status);
        }

        await recordEvent(supabase, shopDomain, deviceId, event);
        return jsonResponse({ success: true });
      }

      const historyBody = body as ShopperProfileHistoryBody & { action?: string };
      const shopDomain = normalizeShopDomain(historyBody.shop_domain);
      const deviceId = String(historyBody.device_id || "").trim();
      const publicId = String(historyBody.public_id || "").trim();

      if (!shopDomain || !deviceId || !publicId) {
        return jsonResponse({ error: "shop_domain, device_id and public_id are required" }, 400);
      }

      const keyCheck = await validateWidgetKey(supabase, publicId, shopDomain, {
        requireDomainMatch: true,
      });
      if (!keyCheck.ok) {
        return jsonResponse({ error: keyCheck.error }, keyCheck.status);
      }

      const { data: profileRow, error: profileError } = await supabase
        .from("shopper_shop_profiles")
        .select("id, consent_granted_at, consent_revoked_at")
        .eq("shop_domain", shopDomain)
        .eq("device_id", deviceId)
        .maybeSingle();

      if (profileError) {
        return jsonResponse({ error: "Failed to load profile" }, 500);
      }
      if (!profileRow?.id || !profileRow.consent_granted_at || profileRow.consent_revoked_at) {
        return jsonResponse({ error: "No active profile" }, 404);
      }

      const { error: insertError } = await supabase.from("shopper_tryon_history").insert({
        profile_id: profileRow.id,
        product_handle: historyBody.product_handle ? String(historyBody.product_handle).trim() : null,
        recommended_size: historyBody.recommended_size ? String(historyBody.recommended_size).trim() : null,
        result_image_url: historyBody.result_image_url
          ? normalizeImageStorageReference(String(historyBody.result_image_url).trim())
          : null,
        tryon_session_id: historyBody.tryon_session_id || null,
      });

      if (insertError) {
        console.error("[shopper-profile] history insert failed:", insertError);
        return jsonResponse({ error: "Failed to append history" }, 500);
      }

      await trimHistoryToMax(supabase, profileRow.id);

      const modelImageUrl = historyBody.model_image_url
        ? String(historyBody.model_image_url).trim()
        : null;
      if (modelImageUrl) {
        const { data: photoProfile } = await supabase
          .from("shopper_shop_profiles")
          .select("marketing_photo_consent_at, marketing_photo_revoked_at")
          .eq("id", profileRow.id)
          .maybeSingle();
        if (photoProfile?.marketing_photo_consent_at && !photoProfile.marketing_photo_revoked_at) {
          await supabase
            .from("shopper_shop_profiles")
            .update({
              model_image_url: normalizeImageStorageReference(modelImageUrl),
              updated_at: new Date().toISOString(),
            })
            .eq("id", profileRow.id);
        }
      }

      const eligible = await profileEligibleForUtility(supabase, profileRow.id, shopDomain);
      if (eligible.ok && eligible.phone) {
        const storeRef = resolveStoreRefFromShopDomain(shopDomain);
        await enqueuePostTryonUtility(
          supabase,
          storeRef,
          profileRow.id,
          eligible.phone,
          historyBody.tryon_session_id || null,
        );
      }

      const profile = await fetchProfileWithHistory(supabase, shopDomain, deviceId);
      return jsonResponse({ profile: profile ? sanitizeProfileForClient(profile) : null });
    }

    return jsonResponse({ error: "Method not allowed" }, 405);
  } catch (err) {
    if (err instanceof PiiEncryptionRequiredError) {
      return jsonResponse({ error: err.message }, 503);
    }
    console.error("[shopper-profile] unhandled error:", err);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
