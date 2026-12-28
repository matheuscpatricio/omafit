import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { verifyProxyRequest } from "../_shared/merchant-store-auth.ts";
import {
  DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
  DEFAULT_RECOVERY_TEMPLATE_NAME,
  buildDefaultRecoveryTemplateDefinition,
  createMessageTemplate,
  exchangeEmbeddedSignupCode,
  listTemplates,
  getPhoneNumberRegistrationStatus,
  registerPhoneNumber,
  resolveEmbeddedSignupIds,
  subscribeWabaToApp,
} from "../_shared/meta-whatsapp.ts";
import {
  countSegmentProfiles,
  materializeCampaignRecipients,
} from "../_shared/whatsapp-segment-query.ts";
import type { WhatsappSegmentFilter } from "../_shared/whatsapp-marketing-types.ts";
import { WHATSAPP_MESSAGE_PRICE_USD } from "../_shared/whatsapp-marketing-types.ts";
import {
  fetchStoreBillingPlan,
  storeHasWhatsappMarketingAccess,
  whatsappMarketingAccessDeniedHint,
} from "../_shared/store-billing-plan.ts";
import {
  checkMarketingFairUse,
  estimateCampaignMessageCostUsd,
  resolveDefaultMaxRecipients,
} from "../_shared/whatsapp-marketing-billing.ts";
import { encryptAccessToken, decryptWhatsappConnectionRow } from "../_shared/pii-crypto.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, X-Client-Info, Apikey, X-Omafit-Store-Platform, X-Omafit-Store-Key, X-Omafit-Proxy-Signature, X-Omafit-Proxy-Timestamp",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const META_APP_ID = (Deno.env.get("META_APP_ID") || "").trim();
const META_APP_SECRET = (Deno.env.get("META_APP_SECRET") || Deno.env.get("WHATSAPP_APP_SECRET") || "").trim();
const META_EMBEDDED_SIGNUP_CONFIG_ID = (
  Deno.env.get("META_EMBEDDED_SIGNUP_CONFIG_ID") ||
  Deno.env.get("META_CONFIG_ID") ||
  ""
).trim();

function embeddedSignupConfig() {
  const ready = Boolean(META_APP_ID && META_APP_SECRET && META_EMBEDDED_SIGNUP_CONFIG_ID);
  return {
    embeddedSignupReady: ready,
    metaAppId: META_APP_ID || null,
    metaConfigId: META_EMBEDDED_SIGNUP_CONFIG_ID || null,
  };
}

function normalizeTemplateStatus(raw: string | null | undefined): string {
  const s = String(raw || "").trim().toUpperCase();
  if (!s) return "NOT_CREATED";
  if (s === "APPROVED" || s === "PENDING" || s === "REJECTED" || s === "PAUSED" || s === "DISABLED") {
    return s;
  }
  return s;
}

async function getRecoveryTemplateStatus(
  supabase: ReturnType<typeof createClient>,
  store: { store_platform: string; store_key: string },
): Promise<{ templateStatus: string; template: Record<string, unknown> | null }> {
  const { data } = await supabase
    .from("whatsapp_templates")
    .select("*")
    .eq("store_platform", store.store_platform)
    .eq("store_key", store.store_key)
    .eq("name", DEFAULT_RECOVERY_TEMPLATE_NAME)
    .order("synced_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return { templateStatus: "NOT_CREATED", template: null };
  return {
    templateStatus: normalizeTemplateStatus(data.status as string),
    template: data as Record<string, unknown>,
  };
}

function buildConnectionPayload(
  conn: Record<string, unknown> | null,
  templateStatus: string,
) {
  const cfg = embeddedSignupConfig();
  if (!conn) {
    return {
      connected: false,
      displayPhone: null,
      wabaId: null,
      phoneNumberId: null,
      templateName: DEFAULT_RECOVERY_TEMPLATE_NAME,
      templateStatus,
      ...cfg,
    };
  }
  return {
    connected: true,
    displayPhone: (conn.display_phone as string | null) ?? null,
    wabaId: (conn.waba_id as string | null) ?? null,
    phoneNumberId: (conn.phone_number_id as string | null) ?? null,
    templateName: DEFAULT_RECOVERY_TEMPLATE_NAME,
    templateStatus,
    ...cfg,
    // Backwards-compatible snake_case fields
    phone_number_id: conn.phone_number_id ?? null,
    display_phone: conn.display_phone ?? null,
    waba_id: conn.waba_id ?? null,
    connected_at: conn.connected_at ?? null,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function storeScope(supabase: ReturnType<typeof createClient>, store: { store_platform: string; store_key: string }) {
  return supabase
    .from("shop_whatsapp_connections")
    .select("*")
    .eq("store_platform", store.store_platform)
    .eq("store_key", store.store_key);
}


/**
 * Registra o número na Cloud API sem bloquear o fluxo de conexão.
 * Mesmo padrão de subscribeWabaToApp: falhas são registradas em log e não derrubam a conexão.
 */
async function tryRegisterPhoneNumber(
  phoneNumberId: string | null | undefined,
  accessToken: string | null | undefined,
  context: string,
): Promise<{ registered: boolean; alreadyRegistered: boolean } | null> {
  if (!phoneNumberId || !accessToken) return null;
  try {
    return await registerPhoneNumber(phoneNumberId, accessToken);
  } catch (registerErr) {
    const message = registerErr instanceof Error ? registerErr.message : String(registerErr);
    console.warn(`[whatsapp-admin] ${context} phone register failed`, message);
    return { registered: false, alreadyRegistered: false };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  const auth = await verifyProxyRequest(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  const { store } = auth;
  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const planAllowed = await storeHasWhatsappMarketingAccess(supabase, store);
  if (!planAllowed) {
    return json({ error: "plan_required", hint: whatsappMarketingAccessDeniedHint() }, 403);
  }

  const url = new URL(req.url);
  let path = url.pathname;
  path = path.replace(/\/functions\/v1\/whatsapp-admin\/?/, "");
  path = path.replace(/^\/whatsapp-admin\/?/, "");
  const segments = path.split("/").filter(Boolean);

  try {
    if (
      (req.method === "DELETE" && segments[0] === "connection") ||
      (req.method === "POST" && segments[0] === "disconnect")
    ) {
      const { error: delErr } = await supabase
        .from("shop_whatsapp_connections")
        .delete()
        .eq("store_platform", store.store_platform)
        .eq("store_key", store.store_key);
      if (delErr) return json({ error: delErr.message }, 500);
      return json({ ok: true, ...buildConnectionPayload(null, "not_created") });
    }

    if (req.method === "GET" && segments[0] === "connection") {
      const [{ data }, tplInfo] = await Promise.all([
        storeScope(supabase, store).maybeSingle(),
        getRecoveryTemplateStatus(supabase, store),
      ]);
      return json(buildConnectionPayload(data as Record<string, unknown> | null, tplInfo.templateStatus));
    }

    if (req.method === "POST" && segments[0] === "embedded-signup" && segments[1] === "exchange") {
      if (!META_APP_ID || !META_APP_SECRET) {
        return json(
          {
            error: "embedded_signup_not_configured",
            hint: "META_APP_ID and META_APP_SECRET must be configured on the server.",
          },
          503,
        );
      }
      const body = await req.json().catch(() => ({}));
      const code = String(body.code || "").trim();
      if (!code) {
        return json({ error: "code is required" }, 400);
      }
      const redirectUri = body.redirect_uri ? String(body.redirect_uri).trim() : undefined;
      const exchanged = await exchangeEmbeddedSignupCode({
        code,
        appId: META_APP_ID,
        appSecret: META_APP_SECRET,
        redirectUri,
      });

      const resolved = await resolveEmbeddedSignupIds({
        accessToken: exchanged.accessToken,
        appId: META_APP_ID,
        appSecret: META_APP_SECRET,
        wabaId: body.waba_id ? String(body.waba_id).trim() : null,
        phoneNumberId: body.phone_number_id ? String(body.phone_number_id).trim() : null,
      });

      if (!resolved.phoneNumberId) {
        return json(
          {
            error: "phone_number_id_unresolved",
            hint: "Could not resolve phone_number_id from Meta Embedded Signup response.",
          },
          400,
        );
      }

      if (resolved.wabaId) {
        await subscribeWabaToApp(resolved.wabaId, exchanged.accessToken);
      }

      const registration = await tryRegisterPhoneNumber(
        resolved.phoneNumberId,
        exchanged.accessToken,
        "embedded-signup",
      );

      const encryptedToken = await encryptAccessToken(exchanged.accessToken);
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from("shop_whatsapp_connections")
        .upsert(
          {
            store_platform: store.store_platform,
            store_key: store.store_key,
            shop_domain: store.shop_domain || store.store_key,
            phone_number_id: resolved.phoneNumberId,
            access_token: encryptedToken,
            waba_id: resolved.wabaId,
            display_phone: resolved.displayPhone,
            updated_at: now,
            connected_at: now,
          },
          { onConflict: "store_platform,store_key" },
        )
        .select("id, phone_number_id, display_phone, waba_id, connected_at")
        .single();
      if (error) return json({ error: error.message }, 500);

      await supabase.from("whatsapp_automation_rules").upsert(
        {
          store_platform: store.store_platform,
          store_key: store.store_key,
          updated_at: now,
        },
        { onConflict: "store_platform,store_key" },
      );

      const tplInfo = await getRecoveryTemplateStatus(supabase, store);
      return json({
        ok: true,
        ...buildConnectionPayload(data as Record<string, unknown>, tplInfo.templateStatus),
        connection: data,
        phoneRegistered: registration?.registered ?? false,
      });
    }

    if (req.method === "POST" && segments[0] === "connect") {
      const body = await req.json();
      const phoneNumberId = String(body.phone_number_id || "").trim();
      const accessTokenPlain = String(body.access_token || "").trim();
      const accessToken = await encryptAccessToken(accessTokenPlain);
      let wabaId = body.waba_id ? String(body.waba_id).trim() : null;
      let displayPhone = body.display_phone ? String(body.display_phone).trim() : null;
      if (!phoneNumberId || !accessTokenPlain) {
        return json({ error: "phone_number_id and access_token are required" }, 400);
      }
      if ((!wabaId || !displayPhone) && META_APP_ID && META_APP_SECRET) {
        try {
          const resolved = await resolveEmbeddedSignupIds({
            accessToken: accessTokenPlain,
            appId: META_APP_ID,
            appSecret: META_APP_SECRET,
            wabaId,
            phoneNumberId,
          });
          if (!wabaId && resolved.wabaId) wabaId = resolved.wabaId;
          if (!displayPhone && resolved.displayPhone) displayPhone = resolved.displayPhone;
        } catch (resolveErr) {
          console.warn("[whatsapp-admin] connect auto-resolve skipped", resolveErr);
        }
      }
      const registration = await tryRegisterPhoneNumber(phoneNumberId, accessTokenPlain, "connect");
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from("shop_whatsapp_connections")
        .upsert(
          {
            store_platform: store.store_platform,
            store_key: store.store_key,
            shop_domain: store.shop_domain || store.store_key,
            phone_number_id: phoneNumberId,
            access_token: accessToken,
            waba_id: wabaId,
            display_phone: displayPhone,
            updated_at: now,
            connected_at: now,
          },
          { onConflict: "store_platform,store_key" },
        )
        .select("id, phone_number_id, display_phone, waba_id, connected_at")
        .single();
      if (error) return json({ error: error.message }, 500);
      await supabase.from("whatsapp_automation_rules").upsert(
        {
          store_platform: store.store_platform,
          store_key: store.store_key,
          updated_at: now,
        },
        { onConflict: "store_platform,store_key" },
      );
      return json({ connection: data, phoneRegistered: registration?.registered ?? false });
    }

    if (req.method === "POST" && segments[0] === "register-phone" && segments.length === 1) {
      const { data: conn } = await storeScope(supabase, store).maybeSingle();
      const connDecrypted = await decryptWhatsappConnectionRow(conn);
      const phoneNumberId = connDecrypted?.phone_number_id ? String(connDecrypted.phone_number_id).trim() : "";
      const accessToken = connDecrypted?.access_token ? String(connDecrypted.access_token).trim() : "";
      if (!phoneNumberId || !accessToken) {
        return json(
          {
            error: "WhatsApp Business não conectado. Conecte sua conta ou preencha as credenciais manuais.",
            code: "waba_not_connected",
          },
          400,
        );
      }

      let registered = false;
      let alreadyRegistered = false;
      let registerError: { error: string; code: string | null } | null = null;
      try {
        const result = await registerPhoneNumber(phoneNumberId, accessToken);
        registered = result.registered;
        alreadyRegistered = result.alreadyRegistered;
      } catch (err) {
        const rawCode = err && typeof err === "object" && "code" in err ? (err as { code?: unknown }).code : null;
        registerError = {
          error: err instanceof Error ? err.message : "Phone registration failed",
          code: rawCode != null ? String(rawCode) : null,
        };
      }

      let meta: { status: string | null; platform_type: string | null; code_verification_status: string | null } = {
        status: null,
        platform_type: null,
        code_verification_status: null,
      };
      try {
        meta = await getPhoneNumberRegistrationStatus(phoneNumberId, accessToken);
      } catch (statusErr) {
        console.warn(
          "[whatsapp-admin] register-phone status lookup failed",
          statusErr instanceof Error ? statusErr.message : String(statusErr),
        );
      }

      const connected =
        String(meta.status || "").toUpperCase() === "CONNECTED" &&
        String(meta.platform_type || "").toUpperCase() === "CLOUD_API";
      if (connected) registered = true;

      const failed = Boolean(registerError) && !connected;
      return json(
        {
          ok: !failed && registered,
          registered,
          alreadyRegistered,
          status: meta.status,
          platform_type: meta.platform_type,
          code_verification_status: meta.code_verification_status,
          ...(failed && registerError ? registerError : {}),
        },
        failed ? 502 : 200,
      );
    }

    if (req.method === "GET" && segments[0] === "templates") {
      const { data } = await supabase
        .from("whatsapp_templates")
        .select("*")
        .eq("store_platform", store.store_platform)
        .eq("store_key", store.store_key)
        .order("name");
      return json({ templates: data || [] });
    }

    if (req.method === "POST" && segments[0] === "templates" && segments[1] === "sync") {
      const { data: conn } = await storeScope(supabase, store).maybeSingle();
      const connDecrypted = await decryptWhatsappConnectionRow(conn);
      if (connDecrypted?.access_token && !connDecrypted.waba_id && META_APP_ID && META_APP_SECRET) {
        try {
          const resolved = await resolveEmbeddedSignupIds({
            accessToken: connDecrypted.access_token,
            appId: META_APP_ID,
            appSecret: META_APP_SECRET,
            wabaId: null,
            phoneNumberId: connDecrypted.phone_number_id || null,
          });
          if (resolved.wabaId) {
            connDecrypted.waba_id = resolved.wabaId;
            await supabase
              .from("shop_whatsapp_connections")
              .update({
                waba_id: resolved.wabaId,
                ...(resolved.displayPhone && !connDecrypted.display_phone
                  ? { display_phone: resolved.displayPhone }
                  : {}),
                updated_at: new Date().toISOString(),
              })
              .eq("store_platform", store.store_platform)
              .eq("store_key", store.store_key);
          }
        } catch (resolveErr) {
          console.warn("[whatsapp-admin] template sync waba auto-resolve failed", resolveErr);
        }
      }
      if (!connDecrypted?.waba_id || !connDecrypted.access_token) {
        const missingWaba = Boolean(connDecrypted?.phone_number_id && connDecrypted?.access_token && !connDecrypted?.waba_id);
        return json(
          {
            error: missingWaba
              ? "Falta o WABA ID (ID da Conta do WhatsApp Business). Preencha o WABA ID em Configuração manual de credenciais ou reconecte o WhatsApp Business."
              : "WhatsApp Business não conectado. Conecte sua conta ou preencha as credenciais manuais.",
            code: missingWaba ? "waba_id_missing" : "waba_not_connected",
          },
          400,
        );
      }
      const remote = await listTemplates(connDecrypted.waba_id, connDecrypted.access_token);
      const now = new Date().toISOString();
      for (const tpl of remote) {
        await supabase.from("whatsapp_templates").upsert(
          {
            store_platform: store.store_platform,
            store_key: store.store_key,
            meta_template_id: tpl.id ? String(tpl.id) : null,
            name: String(tpl.name || ""),
            language: String((tpl.language as string) || "pt_BR"),
            category: String(tpl.category || "MARKETING"),
            status: String(tpl.status || "PENDING"),
            components: tpl.components ?? [],
            synced_at: now,
          },
          { onConflict: "store_platform,store_key,name,language" },
        );
      }
      const { data } = await supabase
        .from("whatsapp_templates")
        .select("*")
        .eq("store_platform", store.store_platform)
        .eq("store_key", store.store_key);
      const tplInfo = await getRecoveryTemplateStatus(supabase, store);
      return json({
        templates: data || [],
        synced: remote.length,
        templateName: DEFAULT_RECOVERY_TEMPLATE_NAME,
        templateStatus: tplInfo.templateStatus,
      });
    }

    if (req.method === "POST" && segments[0] === "templates" && segments[1] === "recovery" && (segments.length === 2 || segments[2] === "sync")) {
      const { data: conn } = await storeScope(supabase, store).maybeSingle();
      const connDecrypted = await decryptWhatsappConnectionRow(conn);
      if (connDecrypted?.access_token && !connDecrypted.waba_id && META_APP_ID && META_APP_SECRET) {
        try {
          const resolved = await resolveEmbeddedSignupIds({
            accessToken: connDecrypted.access_token,
            appId: META_APP_ID,
            appSecret: META_APP_SECRET,
            wabaId: null,
            phoneNumberId: connDecrypted.phone_number_id || null,
          });
          if (resolved.wabaId) {
            connDecrypted.waba_id = resolved.wabaId;
            await supabase
              .from("shop_whatsapp_connections")
              .update({
                waba_id: resolved.wabaId,
                ...(resolved.displayPhone && !connDecrypted.display_phone
                  ? { display_phone: resolved.displayPhone }
                  : {}),
                updated_at: new Date().toISOString(),
              })
              .eq("store_platform", store.store_platform)
              .eq("store_key", store.store_key);
          }
        } catch (resolveErr) {
          console.warn("[whatsapp-admin] template sync waba auto-resolve failed", resolveErr);
        }
      }
      if (!connDecrypted?.waba_id || !connDecrypted.access_token) {
        const missingWaba = Boolean(connDecrypted?.phone_number_id && connDecrypted?.access_token && !connDecrypted?.waba_id);
        return json(
          {
            error: missingWaba
              ? "Falta o WABA ID (ID da Conta do WhatsApp Business). Preencha o WABA ID em Configuração manual de credenciais ou reconecte o WhatsApp Business."
              : "WhatsApp Business não conectado. Conecte sua conta ou preencha as credenciais manuais.",
            code: missingWaba ? "waba_id_missing" : "waba_not_connected",
          },
          400,
        );
      }
      const body = await req.json().catch(() => ({}));
      const storeBaseUrl = body.store_base_url
        ? String(body.store_base_url).trim()
        : store.shop_domain
          ? `https://${store.shop_domain}`
          : "https://omafit.co";

      const remote = await listTemplates(connDecrypted.waba_id, connDecrypted.access_token);
      let match = remote.find(
        (tpl) =>
          String(tpl.name || "") === DEFAULT_RECOVERY_TEMPLATE_NAME &&
          String((tpl.language as string) || "") === DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
      );
      let created = false;
      const definition = buildDefaultRecoveryTemplateDefinition({ storeBaseUrl });

      if (!match) {
        const createdRes = await createMessageTemplate(
          connDecrypted.waba_id,
          connDecrypted.access_token,
          definition,
        );
        created = true;
        match = {
          id: createdRes.id ?? null,
          name: DEFAULT_RECOVERY_TEMPLATE_NAME,
          language: DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
          category: String(createdRes.category || "MARKETING"),
          status: String(createdRes.status || "PENDING"),
          components: definition.components,
        };
      }

      const now = new Date().toISOString();
      const status = normalizeTemplateStatus(String(match.status || "PENDING"));
      const { data: saved, error: upsertError } = await supabase
        .from("whatsapp_templates")
        .upsert(
          {
            store_platform: store.store_platform,
            store_key: store.store_key,
            meta_template_id: match.id ? String(match.id) : null,
            name: DEFAULT_RECOVERY_TEMPLATE_NAME,
            language: DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
            category: String(match.category || "MARKETING"),
            status,
            components: match.components ?? definition.components ?? [],
            synced_at: now,
          },
          { onConflict: "store_platform,store_key,name,language" },
        )
        .select("*")
        .single();
      if (upsertError) return json({ error: upsertError.message }, 500);

      return json({
        ok: true,
        created,
        templateName: DEFAULT_RECOVERY_TEMPLATE_NAME,
        templateStatus: status,
        template: saved,
      });
    }

    if (req.method === "GET" && segments[0] === "segments" && segments.length === 1) {
      const { data } = await supabase
        .from("whatsapp_segments")
        .select("*")
        .eq("store_platform", store.store_platform)
        .eq("store_key", store.store_key)
        .order("created_at", { ascending: false });
      return json({ segments: data || [] });
    }

    if (req.method === "POST" && segments[0] === "segments" && segments[1] === "preview") {
      const body = await req.json();
      const filter = (body.filter_json || body) as WhatsappSegmentFilter;
      const collectionHandles = (body.promoted_collection_handles || []) as string[];
      const generationMode = String(body.generation_mode || "personalized_tryon").trim() as
        | "personalized_tryon"
        | "existing_tryon"
        | "template_only";

      if (generationMode === "personalized_tryon" && !collectionHandles.length) {
        return json({ error: "promoted_collection_handles is required" }, 400);
      }

      const shopDomain = store.shop_domain || store.store_key;
      const plan = await fetchStoreBillingPlan(supabase, store);
      const isExistingTryon = generationMode === "existing_tryon";

      const baseCount = await countSegmentProfiles(supabase, store, filter);
      const eligibleCount = isExistingTryon
        ? await countSegmentProfiles(supabase, store, filter, {
            generationMode: "existing_tryon",
            promotedCollectionHandles: collectionHandles,
          })
        : await countSegmentProfiles(supabase, store, {
            ...filter,
            has_photo_consent: true,
          });

      const remarketingCount = isExistingTryon
        ? eligibleCount
        : await countSegmentProfiles(supabase, store, filter, {
            generationMode: "existing_tryon",
            promotedCollectionHandles: collectionHandles,
          });

      const fairUse = await checkMarketingFairUse({
        supabase,
        shopDomain,
        plan,
        requestedCount: eligibleCount,
        skipTryonMeter: isExistingTryon,
      });
      const effectiveCount = fairUse.allowed
        ? eligibleCount
        : isExistingTryon
          ? Math.min(eligibleCount, fairUse.limits.maxRecipientsPerCampaign)
          : Math.min(eligibleCount, Math.max(0, fairUse.limits.maxMarketingTryonsPerMonth - fairUse.usedThisMonth));

      return json({
        count: eligibleCount,
        billable_recipients: effectiveCount,
        base_opt_in_count: baseCount,
        eligible_remarketing_count: remarketingCount,
        missing_photo_consent_count: Math.max(0, baseCount - eligibleCount),
        generation_mode: generationMode,
        tryon_generations_included: !isExistingTryon,
        tryon_generations: isExistingTryon ? 0 : eligibleCount,
        whatsapp_messages: effectiveCount,
        whatsapp_message_price_usd: WHATSAPP_MESSAGE_PRICE_USD,
        estimated_cost_usd: estimateCampaignMessageCostUsd(effectiveCount),
        fair_use: {
          allowed: fairUse.allowed,
          reason: fairUse.reason ?? null,
          limits: fairUse.limits,
          used_this_month: fairUse.usedThisMonth,
          default_max_recipients: resolveDefaultMaxRecipients(plan),
        },
        pricing_note: isExistingTryon
          ? "Reutiliza fotos já geradas no provador. Cobrança: US$ 0,07 por mensagem entregue."
          : "Try-ons personalizados inclusos (diferencial Omafit). Cobrança: US$ 0,07 por mensagem entregue.",
        pricing_note_i18n: {
          pt: isExistingTryon
            ? "Usa a foto que o cliente já gerou. Você paga só US$ 0,07 por mensagem entregue no WhatsApp."
            : "Try-ons personalizados inclusos. Você paga só US$ 0,07 por mensagem entregue no WhatsApp.",
          en: isExistingTryon
            ? "Uses the photo the customer already generated. You only pay US$ 0.07 per delivered WhatsApp message."
            : "Personalized try-ons included. You only pay US$ 0.07 per delivered WhatsApp message.",
          es: isExistingTryon
            ? "Usa la foto que el cliente ya generó. Solo pagas US$ 0,07 por mensaje entregado en WhatsApp."
            : "Try-ons personalizados incluidos. Solo pagas US$ 0,07 por mensaje entregado en WhatsApp.",
        },
      });
    }

    if (req.method === "POST" && segments[0] === "segments" && segments.length === 1) {
      const body = await req.json();
      const name = String(body.name || "").trim();
      if (!name) return json({ error: "name is required" }, 400);
      const filter_json = (body.filter_json || {}) as WhatsappSegmentFilter;
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from("whatsapp_segments")
        .insert({
          store_platform: store.store_platform,
          store_key: store.store_key,
          name,
          filter_json,
          created_at: now,
          updated_at: now,
        })
        .select("*")
        .single();
      if (error) return json({ error: error.message }, 500);
      return json({ segment: data });
    }

    if (req.method === "GET" && segments[0] === "campaigns" && segments.length === 1) {
      const { data } = await supabase
        .from("whatsapp_campaigns")
        .select("*")
        .eq("store_platform", store.store_platform)
        .eq("store_key", store.store_key)
        .order("created_at", { ascending: false });
      return json({ campaigns: data || [] });
    }

    if (req.method === "POST" && segments[0] === "campaigns") {
      const body = await req.json();
      const name = String(body.name || "").trim();
      if (!name) return json({ error: "name is required" }, 400);
      const collectionHandles = (body.promoted_collection_handles || []) as string[];
      const catalogProducts = Array.isArray(body.catalog_products) ? body.catalog_products : [];
      const generationMode = String(body.generation_mode || "personalized_tryon").trim();
      if (generationMode === "personalized_tryon" && !collectionHandles.length) {
        return json({ error: "promoted_collection_handles is required" }, 400);
      }
      const now = new Date().toISOString();
      // Campanha imediata confirmada recebe scheduled_at=now para o worker ativá-la
      // (o filtro lte do worker não seleciona scheduled_at NULL).
      const scheduledAt = body.scheduled_at ? String(body.scheduled_at) : body.confirm ? now : null;
      const status = scheduledAt ? "scheduled" : "draft";
      const plan = await fetchStoreBillingPlan(supabase, store);
      const maxRecipients =
        body.max_recipients != null && body.max_recipients !== ""
          ? Number(body.max_recipients)
          : resolveDefaultMaxRecipients(plan);

      const { data: campaign, error } = await supabase
        .from("whatsapp_campaigns")
        .insert({
          store_platform: store.store_platform,
          store_key: store.store_key,
          segment_id: body.segment_id || null,
          template_id: body.template_id || null,
          name,
          status,
          scheduled_at: scheduledAt,
          promoted_collection_handles: collectionHandles,
          template_variables: body.template_variables || {},
          max_recipients: maxRecipients > 0 ? maxRecipients : null,
          generation_mode: generationMode === "existing_tryon" ? "existing_tryon" : "personalized_tryon",
          created_at: now,
          updated_at: now,
        })
        .select("*")
        .single();
      if (error) return json({ error: error.message }, 500);

      if (body.materialize && campaign.segment_id) {
        const { data: seg } = await supabase
          .from("whatsapp_segments")
          .select("filter_json")
          .eq("id", campaign.segment_id)
          .maybeSingle();
        if (seg) {
        const count = await materializeCampaignRecipients(
            supabase,
            campaign.id,
            store,
            seg.filter_json as WhatsappSegmentFilter,
            campaign.max_recipients,
            {
              promotedCollectionHandles: collectionHandles,
              generationMode: generationMode === "existing_tryon" ? "existing_tryon" : "personalized_tryon",
              catalogProducts: catalogProducts.length ? catalogProducts : undefined,
            },
          );
          await supabase
            .from("whatsapp_campaigns")
            .update({
              stats: { pending: count, sent: 0, delivered: 0, read: 0, failed: 0 },
              updated_at: now,
            })
            .eq("id", campaign.id);
        }
      }
      return json({ campaign });
    }

    if (req.method === "GET" && segments[0] === "campaigns" && segments[1] && segments[2] === "stats") {
      const campaignId = segments[1];
      const { data: campaign } = await supabase
        .from("whatsapp_campaigns")
        .select("*")
        .eq("id", campaignId)
        .eq("store_platform", store.store_platform)
        .eq("store_key", store.store_key)
        .maybeSingle();
      if (!campaign) return json({ error: "Not found" }, 404);

      const { data: recipients } = await supabase
        .from("whatsapp_campaign_recipients")
        .select("status")
        .eq("campaign_id", campaignId);

      const stats = { pending: 0, sent: 0, delivered: 0, read: 0, failed: 0, cancelled: 0 };
      for (const r of recipients || []) {
        const s = String(r.status);
        if (s in stats) (stats as Record<string, number>)[s]++;
      }
      const delivered = stats.delivered + stats.read;
      return json({
        campaign,
        stats,
        messages_delivered: delivered,
        whatsapp_message_price_usd: WHATSAPP_MESSAGE_PRICE_USD,
        estimated_cost_usd: estimateCampaignMessageCostUsd(delivered),
        opt_in_count: await countSegmentProfiles(supabase, store, { has_marketing_consent: true }),
      });
    }

    if (req.method === "GET" && segments[0] === "metrics") {
      const optInCount = await countSegmentProfiles(supabase, store, {
        has_marketing_consent: true,
      });

      const { data: campaigns } = await supabase
        .from("whatsapp_campaigns")
        .select("stats, status")
        .eq("store_platform", store.store_platform)
        .eq("store_key", store.store_key);

      let totalSent = 0;
      let totalDelivered = 0;
      for (const c of campaigns || []) {
        const s = c.stats as Record<string, number> | null;
        if (s) {
          totalSent += Number(s.sent || 0) + Number(s.delivered || 0) + Number(s.read || 0);
          totalDelivered += Number(s.delivered || 0) + Number(s.read || 0);
        }
      }

      return json({
        opt_in_count: optInCount ?? 0,
        campaigns_total: campaigns?.length ?? 0,
        messages_sent: totalSent,
        messages_delivered: totalDelivered,
        whatsapp_message_price_usd: WHATSAPP_MESSAGE_PRICE_USD,
        estimated_cost_usd: estimateCampaignMessageCostUsd(totalDelivered),
        marketing_tryons_included: true,
      });
    }

    if (req.method === "PUT" && segments[0] === "automation") {
      const body = await req.json();
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from("whatsapp_automation_rules")
        .upsert(
          {
            store_platform: store.store_platform,
            store_key: store.store_key,
            post_tryon_enabled: Boolean(body.post_tryon_enabled),
            default_utility_template_id: body.default_utility_template_id || null,
            updated_at: now,
          },
          { onConflict: "store_platform,store_key" },
        )
        .select("*")
        .single();
      if (error) return json({ error: error.message }, 500);
      return json({ automation: data });
    }

    if (req.method === "GET" && segments[0] === "automation") {
      const { data } = await supabase
        .from("whatsapp_automation_rules")
        .select("*")
        .eq("store_platform", store.store_platform)
        .eq("store_key", store.store_key)
        .maybeSingle();
      return json({ automation: data || { post_tryon_enabled: false } });
    }

    return json({ error: "Not found" }, 404);
  } catch (err) {
    console.error("[whatsapp-admin]", err);
    const message = err instanceof Error ? err.message : "Internal server error";
    const clientError =
      /required|not found|fair_use|No products/i.test(message);
    return json({ error: message }, clientError ? 400 : 500);
  }
});
