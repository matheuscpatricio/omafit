import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { validateWidgetKey } from "../_shared/widget-key-auth.ts";
import { encryptPhoneE164 } from "../_shared/pii-crypto.ts";
import { maskPhoneE164, normalizePhoneE164 } from "../_shared/merchant-store-auth.ts";
import {
  deriveCurrentConsentStates,
  extractGoogleShopperFirstName,
  sanitizeShopperFirstName,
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
const GOOGLE_OAUTH_CLIENT_ID = String(
  Deno.env.get("GOOGLE_OAUTH_CLIENT_ID") || Deno.env.get("GOOGLE_CLIENT_ID") || ""
).trim();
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

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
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

async function getEnabledAuthProviders(): Promise<{ google: boolean; apple: boolean; email: boolean }> {
  try {
    const res = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/auth/v1/settings`, {
      headers: { apikey: SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY },
    });
    const json = (await res.json().catch(() => null)) as { external?: Record<string, boolean> } | null;
    return {
      google: Boolean(json?.external?.google),
      apple: Boolean(json?.external?.apple),
      email: json?.external?.email !== false,
    };
  } catch {
    return { google: true, apple: false, email: true };
  }
}

function renderOAuthCallbackHtml(): string {
  const exchangeUrl = `${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/shopper-account`;
  const anonKey = SUPABASE_ANON_KEY;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Omafit Sign In</title>
  <style>body{font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f8fafc;color:#111827;text-align:center;padding:24px}</style>
</head>
<body>
  <div id="status">Concluindo login na Omafit...</div>
  <script>
    (async function () {
      const statusEl = document.getElementById('status');
      try {
        const search = new URLSearchParams(window.location.search);
        const hash = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
        const accessToken = hash.get('access_token') || search.get('access_token') || '';
        const openerOrigin = search.get('opener_origin') || '*';
        const oauthNonce = search.get('oauth_nonce') || '';
        const shopDomain = search.get('shop_domain') || '';
        const publicId = search.get('public_id') || '';
        const deviceId = search.get('device_id') || '';
        const platform = search.get('platform') || 'shopify';
        const locale = search.get('locale') || 'pt-BR';
        const tryonSessionId = search.get('tryon_session_id') || '';
        const agentic = search.get('agentic') === '1';
        const phoneE164 = (search.get('phone_e164') || '').trim();

        if (!accessToken) {
          throw new Error(hash.get('error_description') || search.get('error_description') || 'Missing OAuth token');
        }

        const consents = [
          { scope: 'account_profile_storage', status: 'granted', consent_version: 'v1', platform, source: 'widget' }
        ];
        if (agentic) {
          consents.push({ scope: 'agentic_measurements_share', status: 'granted', consent_version: 'v1', platform, source: 'widget' });
        }
        if (phoneE164) {
          consents.push({ scope: 'merchant_reengagement_whatsapp', status: 'granted', consent_version: 'v1', shop_domain: shopDomain, platform, source: 'widget' });
        }

        const res = await fetch(${JSON.stringify(exchangeUrl)}, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': ${JSON.stringify(anonKey)},
            'Authorization': 'Bearer ' + ${JSON.stringify(anonKey)}
          },
          body: JSON.stringify({
            action: 'oauth-exchange',
            access_token: accessToken,
            shop_domain: shopDomain,
            public_id: publicId,
            device_id: deviceId,
            platform,
            locale,
            tryon_session_id: tryonSessionId || null,
            ...(phoneE164 ? { phone_e164: phoneE164 } : {}),
            consents
          })
        });
        const data = await res.json();
        if (!res.ok || !data || !data.session_token) {
          throw new Error((data && data.error) || 'OAuth exchange failed');
        }

        if (window.opener) {
          window.opener.postMessage({
            type: 'omafit-shopper-oauth-complete',
            oauth_nonce: oauthNonce,
            session_token: data.session_token,
            shopper: data.shopper
          }, openerOrigin === 'null' ? '*' : openerOrigin);
        }
        statusEl.textContent = 'Pronto! Você já pode voltar para a loja.';
        setTimeout(() => window.close(), 250);
      } catch (err) {
        statusEl.textContent = 'Não foi possível concluir o login. Você pode fechar esta janela.';
        if (window.opener) {
          window.opener.postMessage({
            type: 'omafit-shopper-oauth-error',
            oauth_nonce: oauthNonce,
            error: err && err.message ? err.message : 'oauth_error'
          }, openerOrigin === 'null' ? '*' : openerOrigin);
        }
      }
    })();
  </script>
</body>
</html>`;
}

async function upsertVerifiedShopperAndCreateSession(
  supabase: ReturnType<typeof createClient>,
  params: {
    authUserId: string;
    email: string;
    shopDomain: string;
    deviceId: string;
    phoneE164?: string | null;
    locale?: string | null;
    firstName?: string | null;
    tryonSessionId?: string | null;
    consents?: ConsentInput[];
    platform: string;
    ipHash: string;
    uaHash: string;
  }
) {
  const nowIso = new Date().toISOString();
  let phoneEncrypted: string | null = null;
  let phoneMasked: string | null = null;
  if (params.phoneE164) {
    const normalizedPhone = normalizePhoneE164(params.phoneE164);
    if (normalizedPhone) {
      phoneEncrypted = await encryptPhoneE164(normalizedPhone);
      phoneMasked = maskPhoneE164(normalizedPhone);
    }
  }
  const locale = params.locale ? String(params.locale).trim().slice(0, 16) : null;

  const { data: existingByAuth } = await supabase
    .from("shoppers")
    .select("id, phone_masked")
    .eq("auth_user_id", params.authUserId)
    .maybeSingle();

  let shopperId: string | null = existingByAuth?.id || null;
  let existingPhoneMasked: string | null = existingByAuth?.phone_masked || null;
  if (!shopperId) {
    const { data: existingByEmail } = await supabase
      .from("shoppers")
      .select("id, phone_masked")
      .eq("email", params.email)
      .maybeSingle();
    shopperId = existingByEmail?.id || null;
    existingPhoneMasked = existingByEmail?.phone_masked || null;
  }

  if (shopperId) {
    await supabase
      .from("shoppers")
      .update({
        auth_user_id: params.authUserId,
        email: params.email,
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
        auth_user_id: params.authUserId,
        email: params.email,
        email_verified_at: nowIso,
        phone_e164_encrypted: phoneEncrypted,
        phone_masked: phoneMasked || existingPhoneMasked,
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

  await supabase
    .from("shopper_devices")
    .upsert(
      { shopper_id: shopperId, shop_domain: params.shopDomain, device_id: params.deviceId, linked_at: nowIso },
      { onConflict: "shop_domain,device_id" }
    );

  await supabase
    .from("shopper_shop_profiles")
    .update({ shopper_id: shopperId })
    .eq("shop_domain", params.shopDomain)
    .eq("device_id", params.deviceId);

  await linkTryonSessionToShopper(supabase, {
    shopperId,
    shopDomain: params.shopDomain,
    tryonSessionId: params.tryonSessionId,
  });

  const effectiveConsents: ConsentInput[] = Array.isArray(params.consents)
    ? [...params.consents]
    : [];
  if (
    phoneEncrypted &&
    !effectiveConsents.some((c) => c?.scope === "merchant_reengagement_whatsapp")
  ) {
    effectiveConsents.push({
      scope: "merchant_reengagement_whatsapp",
      status: "granted",
      consent_version: "v1",
      shop_domain: params.shopDomain,
      platform: params.platform,
      source: "widget",
    });
  }
  if (effectiveConsents.length > 0) {
    await appendConsents(supabase, {
      shopperId,
      consents: effectiveConsents,
      defaultShopDomain: params.shopDomain,
      defaultPlatform: params.platform,
      defaultSource: "widget",
      ipHash: params.ipHash,
      uaHash: params.uaHash,
    });
  }

  const opaqueToken = generateOpaqueSessionToken();
  const tokenHash = await sha256Hex(opaqueToken);
  const expiresAt = new Date(Date.now() + SHOPPER_SESSION_TTL_SECONDS * 1000).toISOString();

  const { error: sessErr } = await supabase.from("shopper_sessions").insert({
    shopper_id: shopperId,
    token_hash: tokenHash,
    shop_domain: params.shopDomain,
    device_id: params.deviceId,
    expires_at: expiresAt,
  });
  if (sessErr) {
    throw new Error(`Failed to create shopper session: ${sessErr.message}`);
  }

  const consents = await listDerivedConsents(supabase, shopperId);
  return {
    ok: true,
    status: "verified",
    session_token: opaqueToken,
    expires_at: expiresAt,
    shopper: {
      id: shopperId,
      email_masked: maskEmail(params.email),
      phone_masked: phoneMasked,
      locale,
      first_name: sanitizeShopperFirstName(params.firstName),
      verified: true,
    },
    consents,
  };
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
    const pathAction = url.pathname
      .replace(/^\/functions\/v1\/shopper-account\/?/, "")
      .replace(/^\/shopper-account\/?/, "")
      .trim()
      .toLowerCase();

    const body = req.method === "POST" ? ((await req.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const action = String(body.action || url.searchParams.get("action") || pathAction || "").trim().toLowerCase();

    // 0. PROVIDERS (returns live enabled OAuth providers in Supabase Auth)
    if (action === "providers") {
      const baseProviders = await getEnabledAuthProviders();
      const googleClientId = baseProviders.google && GOOGLE_OAUTH_CLIENT_ID ? GOOGLE_OAUTH_CLIENT_ID : null;
      return jsonResponse(
        {
          ok: true,
          providers: { ...baseProviders, googleClientId },
          googleClientId,
        },
        200
      );
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const ipHash = await hmacSha256Hex(HASH_SECRET, getClientIp(req));
    const uaHash = await hmacSha256Hex(HASH_SECRET, req.headers.get("user-agent") || "unknown");

    // 1. OAUTH EXCHANGE (Google / Apple popup -> server-side JWT check -> opaque omf_ses_ token)
    if (action === "oauth-exchange") {
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const publicId = String(body.public_id || "").trim();
      const deviceId = String(body.device_id || "").trim();
      const accessToken = String(body.access_token || "").trim();

      if (!shopDomain || !publicId || !deviceId || !accessToken) {
        return jsonResponse({ error: "Missing OAuth exchange parameters" }, 400);
      }
      const widgetCheck = await validateWidgetKey(supabase, publicId, shopDomain);
      if (!widgetCheck.ok) {
        return jsonResponse({ error: "Invalid widget" }, 403);
      }

      const { data: userData, error: userErr } = await supabase.auth.getUser(accessToken);
      const email = normalizeShopperEmail(userData?.user?.email);
      if (userErr || !userData?.user?.id || !email) {
        return jsonResponse({ error: "invalid_oauth_token" }, 401);
      }

      const googleFirstName = extractGoogleShopperFirstName(userData.user);
      const result = await upsertVerifiedShopperAndCreateSession(supabase, {
        authUserId: userData.user.id,
        email,
        shopDomain,
        deviceId,
        phoneE164: body.phone_e164 ? String(body.phone_e164) : null,
        locale: body.locale ? String(body.locale) : null,
        firstName: googleFirstName,
        tryonSessionId: body.tryon_session_id ? String(body.tryon_session_id) : null,
        consents: Array.isArray(body.consents) ? (body.consents as ConsentInput[]) : [],
        platform: String(body.platform || "shopify"),
        ipHash,
        uaHash,
      });
      return jsonResponse(result, 200);
    }

    // 1b. OAUTH ID TOKEN (Google One Tap / FedCM inline -> signInWithIdToken -> opaque omf_ses_ token)
    if (action === "oauth-id-token") {
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const publicId = String(body.public_id || "").trim();
      const deviceId = String(body.device_id || "").trim();
      const idToken = String(body.id_token || body.token || "").trim();
      const nonce =
        typeof body.nonce === "string" && body.nonce.trim().length > 0
          ? body.nonce.trim()
          : undefined;

      if (!shopDomain || !publicId || !deviceId || !idToken) {
        return jsonResponse({ error: "Missing OAuth ID token parameters" }, 400);
      }
      const widgetCheck = await validateWidgetKey(supabase, publicId, shopDomain);
      if (!widgetCheck.ok) {
        return jsonResponse({ error: "Invalid widget" }, 403);
      }

      const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: signInData, error: signInErr } = await authClient.auth.signInWithIdToken({
        provider: "google",
        token: idToken,
        ...(nonce ? { nonce } : {}),
      });
      const email = normalizeShopperEmail(signInData?.user?.email);
      if (signInErr || !signInData?.user?.id || !email) {
        return jsonResponse({ error: "invalid_oauth_id_token" }, 401);
      }

      const googleFirstName = extractGoogleShopperFirstName(signInData.user);
      const result = await upsertVerifiedShopperAndCreateSession(supabase, {
        authUserId: signInData.user.id,
        email,
        shopDomain,
        deviceId,
        phoneE164: body.phone_e164 ? String(body.phone_e164) : null,
        locale: body.locale ? String(body.locale) : null,
        firstName: googleFirstName,
        tryonSessionId: body.tryon_session_id ? String(body.tryon_session_id) : null,
        consents: Array.isArray(body.consents) ? (body.consents as ConsentInput[]) : [],
        platform: String(body.platform || "shopify"),
        ipHash,
        uaHash,
      });
      return jsonResponse(result, 200);
    }

    // 1c. CAPTURE-CONFIG (public per-store widget capture toggles: email / WhatsApp; works via GET or POST)
    if (action === "capture-config") {
      const shopDomain = normalizeShopDomain(body.shop_domain || url.searchParams.get("shop_domain"));
      const publicId = String(body.public_id || url.searchParams.get("public_id") || "").trim();
      if (!shopDomain || !publicId) {
        return jsonResponse({ error: "shop_domain and public_id are required" }, 400);
      }
      const widgetCheck = await validateWidgetKey(supabase, publicId, shopDomain);
      if (!widgetCheck.ok) {
        return jsonResponse({ error: "Invalid widget" }, 403);
      }
      const { data: settingsRow } = await supabase
        .from("reengagement_settings")
        .select("capture_email_enabled, capture_whatsapp_enabled")
        .eq("shop_domain", shopDomain)
        .maybeSingle();
      return jsonResponse({
        ok: true,
        captureEmailEnabled: settingsRow?.capture_email_enabled !== false,
        captureWhatsappEnabled: settingsRow?.capture_whatsapp_enabled !== false,
      }, 200);
    }

    // 2. SAVE-EMAIL / SAVE-PHONE (frictionless widget flow: email+optional WhatsApp OR WhatsApp-only)
    if (action === "save-email" || action === "save-phone" || action === "save-whatsapp") {
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const publicId = String(body.public_id || "").trim();
      const deviceId = String(body.device_id || "").trim();

      if (!shopDomain || !publicId || !deviceId) {
        return jsonResponse({ error: "shop_domain, public_id, and device_id are required" }, 400);
      }
      const widgetCheck = await validateWidgetKey(supabase, publicId, shopDomain);
      if (!widgetCheck.ok) {
        return jsonResponse({ error: "Invalid widget" }, 403);
      }

      const rawEmailStr = String(body.email || "").trim();
      const email = rawEmailStr ? normalizeShopperEmail(rawEmailStr) : null;
      const normalizedPhoneOnlyCheck = body.phone_e164
        ? normalizePhoneE164(String(body.phone_e164))
        : null;

      if (rawEmailStr && !email) {
        return jsonResponse({ error: "invalid_email" }, 400);
      }
      if (email && isDisposableEmailDomain(email)) {
        return jsonResponse({ error: "disposable_email_not_allowed" }, 400);
      }
      if (!email && !normalizedPhoneOnlyCheck) {
        return jsonResponse({ error: rawEmailStr ? "invalid_email" : "invalid_contact" }, 400);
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

      const nowIso = new Date().toISOString();
      const locale = body.locale ? String(body.locale).trim().slice(0, 16) : null;
      let phoneEncrypted: string | null = null;
      let phoneMasked: string | null = null;
      if (body.phone_e164) {
        const normalizedPhone = normalizePhoneE164(String(body.phone_e164));
        if (normalizedPhone) {
          phoneEncrypted = await encryptPhoneE164(normalizedPhone);
          phoneMasked = maskPhoneE164(normalizedPhone);
        }
      }

      let pendingShopperId: string | null = null;
      if (email) {
        // Only create/update pending account if email is not already verified by another user
        const { data: existing } = await supabase
          .from("shoppers")
          .select("id, email_verified_at")
          .eq("email", email)
          .maybeSingle();

        if (!existing) {
          const { data: inserted, error: insertErr } = await supabase
            .from("shoppers")
            .insert({
              email,
              email_verified_at: null,
              phone_e164_encrypted: phoneEncrypted,
              phone_masked: phoneMasked,
              locale,
              updated_at: nowIso,
            })
            .select("id")
            .single();
          if (!insertErr && inserted?.id) {
            pendingShopperId = inserted.id;
          }
        } else if (!existing.email_verified_at) {
          pendingShopperId = existing.id;
          if (phoneEncrypted || locale) {
            await supabase
              .from("shoppers")
              .update({
                ...(phoneEncrypted
                  ? { phone_e164_encrypted: phoneEncrypted, phone_masked: phoneMasked }
                  : {}),
                ...(locale ? { locale } : {}),
                updated_at: nowIso,
              })
              .eq("id", pendingShopperId);
          }
        }
      } else if (phoneEncrypted) {
        // WhatsApp-only capture (no email required): reuse shopper linked to (shop_domain, device_id) or create phone-only shopper
        const { data: existingDev } = await supabase
          .from("shopper_devices")
          .select("shopper_id")
          .eq("shop_domain", shopDomain)
          .eq("device_id", deviceId)
          .maybeSingle();

        if (existingDev?.shopper_id) {
          const { data: devShopper } = await supabase
            .from("shoppers")
            .select("id, email_verified_at")
            .eq("id", existingDev.shopper_id)
            .maybeSingle();
          if (devShopper?.id && !devShopper.email_verified_at) {
            pendingShopperId = devShopper.id;
            await supabase
              .from("shoppers")
              .update({
                phone_e164_encrypted: phoneEncrypted,
                phone_masked: phoneMasked,
                ...(locale ? { locale } : {}),
                updated_at: nowIso,
                deleted_at: null,
              })
              .eq("id", pendingShopperId);
          }
        }

        if (!pendingShopperId) {
          const { data: inserted, error: insertErr } = await supabase
            .from("shoppers")
            .insert({
              email: null,
              email_verified_at: null,
              phone_e164_encrypted: phoneEncrypted,
              phone_masked: phoneMasked,
              locale,
              updated_at: nowIso,
            })
            .select("id")
            .single();
          if (!insertErr && inserted?.id) {
            pendingShopperId = inserted.id;
          }
        }
      }

      if (pendingShopperId) {
        await supabase
          .from("shopper_devices")
          .upsert(
            { shopper_id: pendingShopperId, shop_domain: shopDomain, device_id: deviceId, linked_at: nowIso },
            { onConflict: "shop_domain,device_id" }
          );

        await supabase
          .from("shopper_shop_profiles")
          .update({ shopper_id: pendingShopperId })
          .eq("shop_domain", shopDomain)
          .eq("device_id", deviceId);

        await linkTryonSessionToShopper(supabase, {
          shopperId: pendingShopperId,
          shopDomain,
          tryonSessionId: body.tryon_session_id ? String(body.tryon_session_id) : null,
        });

        const saveConsents: ConsentInput[] = Array.isArray(body.consents)
          ? [...(body.consents as ConsentInput[])]
          : [];
        if (
          phoneEncrypted &&
          !saveConsents.some((c) => c?.scope === "merchant_reengagement_whatsapp")
        ) {
          saveConsents.push({
            scope: "merchant_reengagement_whatsapp",
            status: "granted",
            consent_version: "v1",
            shop_domain: shopDomain,
            platform: String(body.platform || "shopify"),
            source: "widget",
          });
        }
        if (saveConsents.length > 0) {
          await appendConsents(supabase, {
            shopperId: pendingShopperId,
            consents: saveConsents,
            defaultShopDomain: shopDomain,
            defaultPlatform: String(body.platform || "shopify"),
            defaultSource: "widget",
            ipHash,
            uaHash,
          });
        }
      }

      if (!email) {
        return jsonResponse({
          ok: true,
          status: "saved_phone_only",
          email_masked: null,
          phone_masked: phoneMasked,
          message: "Saved! Your WhatsApp has been linked for this store.",
        }, 200);
      }

      // Send async confirmation magic link in background (does not block storefront result)
      const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      await authClient.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true, emailRedirectTo: "https://omafit-production.up.railway.app/oauth/shopper-confirmed" },
      }).catch((err) => console.warn("[shopper-account] async confirmation link warning:", err));

      // Neutral response (identical whether email existed or not)
      return jsonResponse({
        ok: true,
        status: "saved_pending_verification",
        email_masked: maskEmail(email),
        phone_masked: phoneMasked,
        message: "Saved! Check your inbox later to confirm your Omafit account.",
      }, 200);
    }

    // 3. REQUEST OTP (kept for explicit email login / agent authorization)
    if (action === "request-otp") {
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const publicId = String(body.public_id || "").trim();
      const deviceId = String(body.device_id || "").trim();

      if (!shopDomain || !publicId || !deviceId) {
        return jsonResponse({ error: "shop_domain, public_id, and device_id are required" }, 400);
      }
      const widgetCheck = await validateWidgetKey(supabase, publicId, shopDomain);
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

      const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error: otpError } = await authClient.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true, emailRedirectTo: "https://omafit-production.up.railway.app/oauth/shopper-confirmed" },
      });
      if (otpError) {
        console.warn("[shopper-account] signInWithOtp non-fatal error:", otpError.message);
      }

      return jsonResponse(NEUTRAL_OTP_RESPONSE, 200);
    }

    // 4. VERIFY OTP
    if (action === "verify-otp") {
      const shopDomain = normalizeShopDomain(body.shop_domain);
      const publicId = String(body.public_id || "").trim();
      const deviceId = String(body.device_id || "").trim();
      const email = normalizeShopperEmail(body.email);
      const otpCode = String(body.token || body.code || "").trim();

      if (!shopDomain || !publicId || !deviceId || !email || !/^\d{6,8}$/.test(otpCode)) {
        return jsonResponse({ error: "Invalid verification parameters" }, 400);
      }
      const widgetCheck = await validateWidgetKey(supabase, publicId, shopDomain);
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

      const result = await upsertVerifiedShopperAndCreateSession(supabase, {
        authUserId: verifyData.user.id,
        email,
        shopDomain,
        deviceId,
        phoneE164: body.phone_e164 ? String(body.phone_e164) : null,
        locale: body.locale ? String(body.locale) : null,
        firstName: null,
        tryonSessionId: body.tryon_session_id ? String(body.tryon_session_id) : null,
        consents: Array.isArray(body.consents) ? (body.consents as ConsentInput[]) : [],
        platform: String(body.platform || "shopify"),
        ipHash,
        uaHash,
      });
      return jsonResponse(result, 200);
    }

    // 5. SESSION CHECK
    if (action === "session") {
      const opaqueToken = extractOpaqueToken(req, body);
      const session = await resolveOpaqueSession(supabase, opaqueToken);
      if (!session) {
        return jsonResponse({ ok: false, authenticated: false }, 401);
      }

      const { data: shopper } = await supabase
        .from("shoppers")
        .select("id, auth_user_id, email, phone_masked, locale, email_verified_at, deleted_at")
        .eq("id", session.shopperId)
        .maybeSingle();

      if (!shopper || shopper.deleted_at) {
        return jsonResponse({ ok: false, authenticated: false }, 401);
      }

      let firstName: string | null = null;
      if (shopper.auth_user_id) {
        try {
          const { data: authUserData } = await supabase.auth.admin.getUserById(shopper.auth_user_id);
          firstName = extractGoogleShopperFirstName(authUserData?.user);
        } catch {
          firstName = null;
        }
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
          first_name: firstName,
          verified: Boolean(shopper.email_verified_at),
        },
        consents,
      });
    }

    // 6. CONSENTS (list / record / revoke — append-only)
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

    // 6b. UPDATE PHONE (authenticated shopper adds/updates WhatsApp after Google/Apple login)
    if (action === "update-phone") {
      const opaqueToken = extractOpaqueToken(req, body);
      const session = await resolveOpaqueSession(supabase, opaqueToken);
      if (!session) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }

      const normalizedPhone = body.phone_e164
        ? normalizePhoneE164(String(body.phone_e164))
        : null;
      if (!normalizedPhone) {
        return jsonResponse({ error: "invalid_phone" }, 400);
      }

      const nowIso = new Date().toISOString();
      const phoneEncrypted = await encryptPhoneE164(normalizedPhone);
      const phoneMasked = maskPhoneE164(normalizedPhone);

      const { data: shopper, error: updErr } = await supabase
        .from("shoppers")
        .update({
          phone_e164_encrypted: phoneEncrypted,
          phone_masked: phoneMasked,
          updated_at: nowIso,
        })
        .eq("id", session.shopperId)
        .is("deleted_at", null)
        .select("id, email, phone_masked, locale, email_verified_at")
        .maybeSingle();

      if (updErr || !shopper) {
        return jsonResponse({ error: "shopper_not_found" }, 404);
      }

      const shopDomain = normalizeShopDomain(body.shop_domain || session.shopDomain);
      const tryonSessionId = body.tryon_session_id ? String(body.tryon_session_id).trim() : null;
      if (tryonSessionId) {
        await linkTryonSessionToShopper(supabase, {
          shopperId: session.shopperId,
          shopDomain,
          tryonSessionId,
        });
      }

      const phoneHash = await sha256Hex(normalizedPhone);
      if (tryonSessionId && UUID_RE.test(tryonSessionId)) {
        await supabase
          .from("abandoned_tryons")
          .update({
            shopper_id: session.shopperId,
            phone_masked: phoneMasked,
            contact_phone_hash: phoneHash,
            updated_at: nowIso,
          })
          .eq("tryon_session_id", tryonSessionId)
          .is("phone_masked", null);
      }
      await supabase
        .from("abandoned_tryons")
        .update({
          phone_masked: phoneMasked,
          contact_phone_hash: phoneHash,
          updated_at: nowIso,
        })
        .eq("shopper_id", session.shopperId)
        .is("phone_masked", null);
      const platform = String(body.platform || "shopify");
      const updateConsents: ConsentInput[] = Array.isArray(body.consents)
        ? [...(body.consents as ConsentInput[])]
        : [];
      if (!updateConsents.some((c) => c?.scope === "merchant_reengagement_whatsapp")) {
        updateConsents.push({
          scope: "merchant_reengagement_whatsapp",
          status: "granted",
          consent_version: "v1",
          shop_domain: shopDomain,
          platform,
          source: "widget",
        });
      }

      await appendConsents(supabase, {
        shopperId: session.shopperId,
        consents: updateConsents,
        defaultShopDomain: shopDomain,
        defaultPlatform: platform,
        defaultSource: "widget",
        ipHash,
        uaHash,
      });

      const consents = await listDerivedConsents(supabase, session.shopperId);
      return jsonResponse(
        {
          ok: true,
          shopper: {
            id: shopper.id,
            email_masked: maskEmail(shopper.email),
            phone_masked: shopper.phone_masked,
            locale: shopper.locale,
            verified: Boolean(shopper.email_verified_at),
          },
          consents,
        },
        200
      );
    }

    // 7. LOGOUT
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
