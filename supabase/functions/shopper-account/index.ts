import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { validateWidgetKey } from "../_shared/widget-key-auth.ts";
import { encryptPhoneE164 } from "../_shared/pii-crypto.ts";
import { maskPhoneE164, normalizePhoneE164 } from "../_shared/merchant-store-auth.ts";
import {
  deriveCurrentConsentStates,
  generateOpaqueSessionToken,
  hmacSha256Hex,
  isDisposableEmailDomain,
  isValidConsentScope,
  maskEmail,
  NEUTRAL_OTP_RESPONSE,
  normalizeShopperEmail,
  OTP_RATE_LIMIT_MAX,
  OTP_RATE_LIMIT_WINDOW_MS,
  sha256Hex,
  SHOPPER_SESSION_TTL_SECONDS,
  type ConsentRowLike,
  type ShopperConsentScope,
  type ShopperConsentStatus,
} from "../_shared/shopper-account-utils.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const HASH_SECRET =
  Deno.env.get("OMAFIT_EDGE_SECRET") ||
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  "omafit-consent-hash-fallback";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for") || "";
  const first = fwd.split(",")[0]?.trim();
  return first || req.headers.get("cf-connecting-ip") || "unknown";
}

function normalizeShopDomain(raw: unknown): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
}

function extractOpaqueToken(req: Request, body: Record<string, unknown>): string {
  const auth = req.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const candidate = auth.slice(7).trim();
    if (candidate.startsWith("omf_ses_")) return candidate;
  }
  const fromBody = String(body.session_token || "").trim();
  return fromBody.startsWith("omf_ses_") ? fromBody : "";
}

async function checkAndRecordOtpRateLimit(
  supabase: ReturnType<typeof createClient>,
  keys: string[]
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const cutoffIso = new Date(Date.now() - OTP_RATE_LIMIT_WINDOW_MS).toISOString();
  for (const key of keys) {
    const { count, error } = await supabase
      .from("shopper_otp_rate_limits")
      .select("id", { count: "exact", head: true })
      .eq("rate_key", key)
      .gte("created_at", cutoffIso);

    if (error) {
      console.warn("[shopper-account] rate limit query failed:", error.message);
      continue;
    }
    if ((count ?? 0) >= OTP_RATE_LIMIT_MAX) {
      return { allowed: false, retryAfterSeconds: Math.ceil(OTP_RATE_LIMIT_WINDOW_MS / 1000) };
    }
  }

  await supabase.from("shopper_otp_rate_limits").insert(
    keys.map((rate_key) => ({ rate_key }))
  );
  return { allowed: true, retryAfterSeconds: 0 };
}

async function resolveOpaqueSession(
  supabase: ReturnType<typeof createClient>,
  opaqueToken: string
): Promise<{ sessionId: string; shopperId: string; shopDomain: string; deviceId: string } | null> {
  if (!opaqueToken.startsWith("omf_ses_")) return null;
  const tokenHash = await sha256Hex(opaqueToken);
  const { data: session, error } = await supabase
    .from("shopper_sessions")
    .select("id, shopper_id, shop_domain, device_id, expires_at, revoked_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error || !session || session.revoked_at) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) return null;

  await supabase
    .from("shopper_sessions")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", session.id);

  return {
    sessionId: session.id,
    shopperId: session.shopper_id,
    shopDomain: session.shop_domain,
    deviceId: session.device_id,
  };
}

async function linkTryonSessionToShopper(
  supabase: ReturnType<typeof createClient>,
  params: { shopperId: string; shopDomain: string; tryonSessionId?: string | null }
): Promise<void> {
  const sid = String(params.tryonSessionId || "").trim();
  if (!sid || !UUID_RE.test(sid)) return;
  await supabase
    .from("tryon_sessions")
    .update({ shopper_id: params.shopperId })
    .eq("id", sid)
    .is("shopper_id", null);
  await supabase
    .from("user_measurements")
    .update({ shopper_id: params.shopperId, shop_domain: params.shopDomain || null })
    .eq("tryon_session_id", sid)
    .is("shopper_id", null);
}

interface ConsentInput {
  scope: ShopperConsentScope;
  status: ShopperConsentStatus;
  consent_version: string;
  shop_domain?: string | null;
  platform?: string | null;
  source?: string | null;
}

async function appendConsents(
  supabase: ReturnType<typeof createClient>,
  params: {
    shopperId: string;
    consents: ConsentInput[];
    defaultShopDomain: string;
    defaultPlatform: string;
    defaultSource: string;
    ipHash: string;
    uaHash: string;
  }
): Promise<void> {
  const rows = params.consents
    .filter(
      (c) =>
        isValidConsentScope(c.scope) &&
        (c.status === "granted" || c.status === "revoked") &&
        String(c.consent_version || "").trim().length > 0
    )
    .map((c) => {
      const isGlobalScope =
        c.scope === "account_profile_storage" || c.scope === "agentic_measurements_share";
      const platformRaw = String(c.platform || params.defaultPlatform || "").trim().toLowerCase();
      const platform = ["shopify", "nuvemshop", "vtex", "omafit"].includes(platformRaw)
        ? platformRaw
        : null;
      return {
        shopper_id: params.shopperId,
        scope: c.scope,
        status: c.status,
        consent_version: String(c.consent_version).trim().slice(0, 64),
        shop_domain: isGlobalScope
          ? null
          : normalizeShopDomain(c.shop_domain || params.defaultShopDomain) || null,
        platform,
        source: String(c.source || params.defaultSource || "widget").trim().slice(0, 64),
        ip_hash: params.ipHash,
        user_agent_hash: params.uaHash,
      };
    });

  if (rows.length > 0) {
    const { error } = await supabase.from("shopper_consents").insert(rows);
    if (error) {
      throw new Error(`Failed to append shopper consents: ${error.message}`);
    }
  }
}

async function listDerivedConsents(
  supabase: ReturnType<typeof createClient>,
  shopperId: string
) {
  const { data, error } = await supabase
    .from("shopper_consents")
    .select("scope, status, consent_version, shop_domain, created_at")
    .eq("shopper_id", shopperId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Failed to read consents: ${error.message}`);
  return deriveCurrentConsentStates((data || []) as ConsentRowLike[]);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse({ error: "Service unavailable" }, 503);
  }

  try {
    const url = new URL(req.url);
    const pathAction = url.pathname.replace(/^\/functions\/v1\/shopper-account\/?/, "").replace(/^\/shopper-account\/?/, "").trim();
    const body = req.method === "POST" ? ((await req.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const action = String(body.action || pathAction || "").trim().toLowerCase();

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const ipHash = await hmacSha256Hex(HASH_SECRET, getClientIp(req));
    const uaHash = await hmacSha256Hex(HASH_SECRET, req.headers.get("user-agent") || "unknown");

    // 1. REQUEST OTP (neutral response, 5/15 min rate limit)
    if (action === "request-otp") {
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const publicId = String(body.public_id || "").trim();
      const deviceId = String(body.device_id || "").trim();

      if (!shopDomain || !publicId || !deviceId) {
        return jsonResponse({ error: "shop_domain, public_id, and device_id are required" }, 400);
      }
      const widgetCheck = await validateWidgetKey(supabase, { publicId, shopDomain });
      if (!widgetCheck.ok) {
        return jsonResponse({ error: "Invalid widget" }, 403);
      }

      const email = normalizeShopperEmail(body.email);
      if (!email) {
        return jsonResponse({ error: "invalid_email" }, 400);
      }
      if (isDisposableEmailDomain(email)) {
        return jsonResponse({ error: "disposable_email_not_allowed" }, 400);
      }

      const ipKey = await hmacSha256Hex(HASH_SECRET, `otp:ip:${getClientIp(req)}`);
      const deviceKey = await hmacSha256Hex(HASH_SECRET, `otp:dev:${shopDomain}:${deviceId}`);
      const rl = await checkAndRecordOtpRateLimit(supabase, [ipKey, deviceKey]);
      if (!rl.allowed) {
        return jsonResponse(
          { error: "rate_limit_exceeded", retry_after_seconds: rl.retryAfterSeconds },
          429
        );
      }

      // Send 6-digit OTP via Supabase Auth using isolated anon client
      const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error: otpError } = await authClient.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      });
      if (otpError) {
        console.warn("[shopper-account] signInWithOtp non-fatal error:", otpError.message);
      }

      // Always neutral response — never reveals whether email already has an account
      return jsonResponse(NEUTRAL_OTP_RESPONSE, 200);
    }

    // 2. VERIFY OTP -> upsert shopper, link device/profile/tryon, record granular consents, issue opaque token
    if (action === "verify-otp") {
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const publicId = String(body.public_id || "").trim();
      const deviceId = String(body.device_id || "").trim();
      const email = normalizeShopperEmail(body.email);
      const otpCode = String(body.token || body.code || "").trim();

      if (!shopDomain || !publicId || !deviceId || !email || !/^\d{6,8}$/.test(otpCode)) {
        return jsonResponse({ error: "Invalid verification parameters" }, 400);
      }
      const widgetCheck = await validateWidgetKey(supabase, { publicId, shopDomain });
      if (!widgetCheck.ok) {
        return jsonResponse({ error: "Invalid widget" }, 403);
      }

      const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: verifyData, error: verifyError } = await authClient.auth.verifyOtp({
        email,
        token: otpCode,
        type: "email",
      });
      if (verifyError || !verifyData?.user?.id) {
        return jsonResponse({ error: "invalid_or_expired_code" }, 401);
      }

      const authUserId = verifyData.user.id;
      const nowIso = new Date().toISOString();

      let phoneEncrypted: string | null = null;
      let phoneMasked: string | null = null;
      if (body.phone_e164) {
        const normalizedPhone = normalizePhoneE164(String(body.phone_e164));
        if (normalizedPhone) {
          phoneEncrypted = await encryptPhoneE164(normalizedPhone);
          phoneMasked = maskPhoneE164(normalizedPhone);
        }
      }

      const locale = body.locale ? String(body.locale).trim().slice(0, 16) : null;

      // Upsert shopper by auth_user_id
      const { data: existingShopper } = await supabase
        .from("shoppers")
        .select("id")
        .eq("auth_user_id", authUserId)
        .maybeSingle();

      let shopperId: string;
      if (existingShopper?.id) {
        shopperId = existingShopper.id;
        await supabase
          .from("shoppers")
          .update({
            email,
            email_verified_at: nowIso,
            ...(phoneEncrypted ? { phone_e164_encrypted: phoneEncrypted, phone_masked: phoneMasked } : {}),
            ...(locale ? { locale } : {}),
            updated_at: nowIso,
            deleted_at: null,
          })
          .eq("id", shopperId);
      } else {
        const { data: inserted, error: insertErr } = await supabase
          .from("shoppers")
          .insert({
            auth_user_id: authUserId,
            email,
            email_verified_at: nowIso,
            phone_e164_encrypted: phoneEncrypted,
            phone_masked: phoneMasked,
            locale,
            updated_at: nowIso,
          })
          .select("id")
          .single();
        if (insertErr || !inserted?.id) {
          throw new Error(`Failed to create shopper account: ${insertErr?.message}`);
        }
        shopperId = inserted.id;
      }

      // Link device -> shopper and backfill shopper_shop_profiles
      await supabase
        .from("shopper_devices")
        .upsert(
          { shopper_id: shopperId, shop_domain: shopDomain, device_id: deviceId, linked_at: nowIso },
          { onConflict: "shop_domain,device_id" }
        );

      await supabase
        .from("shopper_shop_profiles")
        .update({ shopper_id: shopperId })
        .eq("shop_domain", shopDomain)
        .eq("device_id", deviceId);

      // Link current try-on session & measurements if provided
      await linkTryonSessionToShopper(supabase, {
        shopperId,
        shopDomain,
        tryonSessionId: body.tryon_session_id ? String(body.tryon_session_id) : null,
      });

      // Record granular consents explicitly passed by client (agentic_measurements_share is never auto-granted)
      if (Array.isArray(body.consents) && body.consents.length > 0) {
        await appendConsents(supabase, {
          shopperId,
          consents: body.consents as ConsentInput[],
          defaultShopDomain: shopDomain,
          defaultPlatform: String(body.platform || "shopify"),
          defaultSource: "widget",
          ipHash,
          uaHash,
        });
      }

      // Issue short-lived opaque session token (NEVER return raw Supabase JWT to merchant localStorage)
      const opaqueToken = generateOpaqueSessionToken();
      const tokenHash = await sha256Hex(opaqueToken);
      const expiresAt = new Date(Date.now() + SHOPPER_SESSION_TTL_SECONDS * 1000).toISOString();

      const { error: sessErr } = await supabase.from("shopper_sessions").insert({
        shopper_id: shopperId,
        token_hash: tokenHash,
        shop_domain: shopDomain,
        device_id: deviceId,
        expires_at: expiresAt,
      });
      if (sessErr) {
        throw new Error(`Failed to create shopper session: ${sessErr.message}`);
      }

      const consents = await listDerivedConsents(supabase, shopperId);
      return jsonResponse({
        ok: true,
        status: "verified",
        session_token: opaqueToken,
        expires_at: expiresAt,
        shopper: {
          id: shopperId,
          email_masked: maskEmail(email),
          phone_masked: phoneMasked,
          locale,
        },
        consents,
      });
    }

    // 3. SESSION CHECK (returning verified shopper on device + optional try-on link)
    if (action === "session") {
      const opaqueToken = extractOpaqueToken(req, body);
      const session = await resolveOpaqueSession(supabase, opaqueToken);
      if (!session) {
        return jsonResponse({ ok: false, authenticated: false }, 401);
      }

      const { data: shopper } = await supabase
        .from("shoppers")
        .select("id, email, phone_masked, locale, email_verified_at, deleted_at")
        .eq("id", session.shopperId)
        .maybeSingle();

      if (!shopper || shopper.deleted_at) {
        return jsonResponse({ ok: false, authenticated: false }, 401);
      }

      if (body.tryon_session_id) {
        await linkTryonSessionToShopper(supabase, {
          shopperId: shopper.id,
          shopDomain: normalizeShopDomain(body.shop_domain || session.shopDomain),
          tryonSessionId: String(body.tryon_session_id),
        });
      }

      const consents = await listDerivedConsents(supabase, shopper.id);
      return jsonResponse({
        ok: true,
        authenticated: true,
        shopper: {
          id: shopper.id,
          email_masked: maskEmail(shopper.email),
          phone_masked: shopper.phone_masked,
          locale: shopper.locale,
          verified: Boolean(shopper.email_verified_at),
        },
        consents,
      });
    }

    // 4. CONSENTS (list / record / revoke — append-only)
    if (action === "consents" || action === "record-consent" || action === "revoke-consent") {
      const opaqueToken = extractOpaqueToken(req, body);
      const session = await resolveOpaqueSession(supabase, opaqueToken);
      if (!session) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }

      if (action === "record-consent" || action === "revoke-consent" || Array.isArray(body.consents)) {
        const list: ConsentInput[] = Array.isArray(body.consents)
          ? (body.consents as ConsentInput[])
          : [
              {
                scope: body.scope as ShopperConsentScope,
                status: action === "revoke-consent" ? "revoked" : ((body.status as ShopperConsentStatus) || "granted"),
                consent_version: String(body.consent_version || "v1"),
                shop_domain: body.shop_domain ? String(body.shop_domain) : session.shopDomain,
                platform: body.platform ? String(body.platform) : "shopify",
                source: body.source ? String(body.source) : "account",
              },
            ];

        await appendConsents(supabase, {
          shopperId: session.shopperId,
          consents: list,
          defaultShopDomain: session.shopDomain,
          defaultPlatform: String(body.platform || "shopify"),
          defaultSource: String(body.source || "account"),
          ipHash,
          uaHash,
        });
      }

      const consents = await listDerivedConsents(supabase, session.shopperId);
      return jsonResponse({ ok: true, consents });
    }

    // 5. LOGOUT (revoke opaque session)
    if (action === "logout") {
      const opaqueToken = extractOpaqueToken(req, body);
      if (opaqueToken.startsWith("omf_ses_")) {
        const tokenHash = await sha256Hex(opaqueToken);
        await supabase
          .from("shopper_sessions")
          .update({ revoked_at: new Date().toISOString() })
          .eq("token_hash", tokenHash);
      }
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "unknown_action" }, 400);
  } catch (error) {
    console.error("[shopper-account] error:", error);
    return jsonResponse(
      { error: error instanceof Error ? error.message : "Internal server error" },
      500
    );
  }
});
