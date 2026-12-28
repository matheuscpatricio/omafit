import {
  getSupabaseFunctionHeaders,
  getSupabaseFunctionUrl,
  getSupabaseProjectUrl,
} from './supabaseFunctions';
import { getOmafitCatalogRuntimeConfig } from './omafitEnv';

export const SHOPPER_SESSION_STORAGE_KEY = 'omafit_shopper_session_token_v1';
export const SHOPPER_ACCOUNT_TIMEOUT_MS = 10_000;

export type ShopperConsentScope =
  | 'account_profile_storage'
  | 'agentic_measurements_share'
  | 'merchant_reengagement_email'
  | 'merchant_reengagement_whatsapp';

export interface ShopperConsentInput {
  scope: ShopperConsentScope;
  status: 'granted' | 'revoked';
  consent_version: string;
  shop_domain?: string | null;
  platform?: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
  source?: string;
}

export interface ShopperSessionSummary {
  id: string;
  email_masked: string;
  phone_masked?: string | null;
  locale?: string | null;
  first_name?: string | null;
  verified?: boolean;
}

export interface ShopperCaptureConfig {
  captureEmailEnabled: boolean;
  captureWhatsappEnabled: boolean;
}

export type ShopperCaptureMode = 'both' | 'email_only' | 'whatsapp_only' | 'none';

export function resolveShopperCaptureConfig(
  raw?: {
    captureEmailEnabled?: boolean | null;
    captureWhatsappEnabled?: boolean | null;
    capture_email_enabled?: boolean | null;
    capture_whatsapp_enabled?: boolean | null;
  } | null,
): ShopperCaptureConfig {
  const emailRaw = raw?.captureEmailEnabled ?? raw?.capture_email_enabled;
  const whatsappRaw = raw?.captureWhatsappEnabled ?? raw?.capture_whatsapp_enabled;
  return {
    captureEmailEnabled: typeof emailRaw === 'boolean' ? emailRaw : true,
    captureWhatsappEnabled: typeof whatsappRaw === 'boolean' ? whatsappRaw : true,
  };
}

export function getShopperCaptureMode(config: ShopperCaptureConfig): ShopperCaptureMode {
  if (config.captureEmailEnabled && config.captureWhatsappEnabled) return 'both';
  if (config.captureEmailEnabled) return 'email_only';
  if (config.captureWhatsappEnabled) return 'whatsapp_only';
  return 'none';
}

export function shouldPromptWhatsappAfterSocialLogin(params: {
  captureWhatsappEnabled: boolean;
  submittedPhoneE164?: string | null;
  existingPhoneMasked?: string | null;
}): boolean {
  const hasExisting = Boolean(String(params.existingPhoneMasked || '').trim());
  return Boolean(params.captureWhatsappEnabled) && !params.submittedPhoneE164 && !hasExisting;
}

export interface ShopperAuthProviders {
  google: boolean;
  apple: boolean;
  email: boolean;
  googleClientId?: string | null;
  captureEmailEnabled?: boolean;
  captureWhatsappEnabled?: boolean;
  capture_email_enabled?: boolean;
  capture_whatsapp_enabled?: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Strictly accepts opaque storefront tokens (`omf_ses_...`) and rejects raw JWTs (`eyJ...`). */
export function isOpaqueShopperToken(token: unknown): token is string {
  if (typeof token !== 'string') return false;
  const trimmed = token.trim();
  return trimmed.startsWith('omf_ses_') && trimmed.length >= 20 && !trimmed.includes('.');
}

export function normalizeShopperEmailInput(raw: unknown): string | null {
  const normalized = String(raw || '').trim().toLowerCase();
  if (!normalized || normalized.length > 254 || !EMAIL_RE.test(normalized)) return null;
  return normalized;
}

const E164_RE = /^\+[1-9]\d{7,14}$/;

/**
 * Normalizes a shopper WhatsApp / phone input to E.164 (e.g. "+5511999999999").
 * In Portuguese ("pt"), 10- or 11-digit Brazilian numbers without country code default to "+55".
 * Returns null when empty or invalid.
 */
export function normalizeShopperPhoneToE164(
  raw: unknown,
  language: "pt" | "en" | "es" = "pt",
): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  let cleaned = trimmed.replace(/[\s().-]+/g, "");
  if (cleaned.startsWith("00")) {
    cleaned = "+" + cleaned.slice(2);
  }

  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1).replace(/\D/g, "");
    const candidate = "+" + digits;
    return E164_RE.test(candidate) ? candidate : null;
  }

  const digits = cleaned.replace(/\D/g, "");
  if (!digits) return null;

  if (language === "pt") {
    if (digits.length === 10 || digits.length === 11) {
      const candidate = "+55" + digits;
      return E164_RE.test(candidate) ? candidate : null;
    }
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
      const candidate = "+" + digits;
      return E164_RE.test(candidate) ? candidate : null;
    }
  }

  return null;
}

/**
 * Formats a WhatsApp input with a friendly Brazilian mask when typing local digits in Portuguese,
 * while preserving explicit international "+..." inputs cleanly.
 */
export function formatShopperPhoneInput(
  raw: string,
  language: "pt" | "en" | "es" = "pt",
): string {
  const trimmedStart = raw.replace(/^\s+/, "");
  if (!trimmedStart) return "";
  if (trimmedStart.startsWith("+")) {
    const digits = trimmedStart.slice(1).replace(/[^\d\s-]/g, "");
    return "+" + digits.slice(0, 18);
  }
  if (language !== "pt") {
    return trimmedStart.replace(/[^\d+\s()-]/g, "").slice(0, 20);
  }
  const digits = trimmedStart.replace(/\D/g, "").slice(0, 13);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  return "+" + digits;
}


export function readOpaqueShopperToken(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SHOPPER_SESSION_STORAGE_KEY);
    if (!isOpaqueShopperToken(raw)) return null;
    return raw.trim();
  } catch {
    return null;
  }
}

export function writeOpaqueShopperToken(token: string): boolean {
  if (!isOpaqueShopperToken(token)) return false;
  const clean = token.trim();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SHOPPER_SESSION_STORAGE_KEY, clean);
    }
  } catch {
    // Partitioned storage fallback via postMessage below
  }
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      const target = resolveShopperOpenerOrigin();
      if (target) window.parent.postMessage({ type: 'omafit-shopper-session-sync', token: clean }, target);
    }
  } catch {
    // Ignore cross-origin postMessage restrictions
  }
  return true;
}

export function clearOpaqueShopperToken(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(SHOPPER_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
      const target = resolveShopperOpenerOrigin();
      if (target) window.parent.postMessage({ type: 'omafit-shopper-session-sync', token: null }, target);
    }
  } catch {
    // Ignore
  }
}

export function buildShopperAccountConsents(params: {
  agenticShareChecked: boolean;
  whatsappOptIn?: boolean;
  shopDomain?: string | null;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
  consentVersion?: string;
}): ShopperConsentInput[] {
  const version = params.consentVersion || 'v1';
  const list: ShopperConsentInput[] = [
    {
      scope: 'account_profile_storage',
      status: 'granted',
      consent_version: version,
      platform: params.platform,
      source: 'widget',
    },
  ];
  if (params.agenticShareChecked === true) {
    list.push({
      scope: 'agentic_measurements_share',
      status: 'granted',
      consent_version: version,
      platform: params.platform,
      source: 'widget',
    });
  }
  if (params.whatsappOptIn === true) {
    list.push({
      scope: 'merchant_reengagement_whatsapp',
      status: 'granted',
      consent_version: version,
      shop_domain: params.shopDomain ?? null,
      platform: params.platform,
      source: 'widget',
    });
  }
  return list;
}

export function getShopperOAuthCallbackUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_OMAFIT_OAUTH_CALLBACK_URL
      ? String((import.meta as any).env.VITE_OMAFIT_OAUTH_CALLBACK_URL).trim()
      : '';
  if (envUrl) return envUrl.replace(/\/+$/, '');
  return 'https://omafit-production.up.railway.app/oauth/shopper-callback';
}

export function getShopperOAuthOrigin(): string {
  return new URL(getShopperOAuthCallbackUrl()).origin;
}


function parseValidHttpOrigin(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "null") return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.origin || u.origin === "null") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the real store origin for OAuth popup postMessage targetOrigin.
 * Inside Shopify unsandboxed about:srcdoc iframes, window.location.origin is "null"
 * while the document inherits window.parent.location.origin.
 */
export function resolveShopperOpenerOrigin(shopDomain?: string | null): string {
  if (typeof window !== "undefined") {
    const own = parseValidHttpOrigin(window.location?.origin);
    if (own) return own;
    try {
      const parentOrigin = parseValidHttpOrigin(window.parent?.location?.origin);
      if (parentOrigin) return parentOrigin;
    } catch {
      // Cross-origin parent
    }
    try {
      const ancestors = (window.location as unknown as { ancestorOrigins?: ArrayLike<string> })?.ancestorOrigins;
      if (ancestors && ancestors.length > 0) {
        const ancestor = parseValidHttpOrigin(ancestors[0]);
        if (ancestor) return ancestor;
      }
    } catch {
      // Not supported
    }
  }
  if (typeof document !== "undefined") {
    const refOrigin = parseValidHttpOrigin(document.referrer);
    if (refOrigin) return refOrigin;
  }
  const cleanDomain = String(shopDomain || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (cleanDomain) {
    const fallback = parseValidHttpOrigin("https://" + cleanDomain);
    if (fallback) return fallback;
  }
  return "";
}

export async function requestShopperOpenerSignature(origin: string, nonce: string): Promise<string | null> {
  const cfg = getOmafitCatalogRuntimeConfig();
  if (!cfg.baseUrl || !origin || !nonce) return null;
  try {
    const url = `${cfg.baseUrl}/api/widget/shopper-opener-origin?origin=${encodeURIComponent(origin)}&nonce=${encodeURIComponent(nonce)}`;
    const res = await fetch(url, { method: 'GET', credentials: 'omit' });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const signature = typeof data?.signature === 'string' ? data.signature.trim() : '';
    return signature || null;
  } catch {
    return null;
  }
}

export function generateOAuthNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Builds the Supabase Auth OAuth authorize URL for popup login (Google / Apple). */
export function buildShopperOAuthPopupUrl(params: {
  provider: 'google' | 'apple';
  shopDomain: string;
  publicId: string;
  deviceId: string;
  platform: 'shopify' | 'nuvemshop';
  locale: string;
  agenticShareChecked: boolean;
  tryonSessionId?: string | null;
  openerOrigin?: string;
  oauthNonce?: string;
  openerSignature?: string | null;
  phoneE164?: string | null;
}): string {
  const supabaseUrl = getSupabaseProjectUrl().replace(/\/$/, '');
  const callback = new URL(getShopperOAuthCallbackUrl());
  callback.searchParams.set('shop_domain', params.shopDomain);
  callback.searchParams.set('public_id', params.publicId);
  callback.searchParams.set('device_id', params.deviceId);
  callback.searchParams.set('platform', params.platform);
  callback.searchParams.set('locale', params.locale);
  callback.searchParams.set('agentic', params.agenticShareChecked ? '1' : '0');
  if (params.tryonSessionId) callback.searchParams.set('tryon_session_id', params.tryonSessionId);
  if (params.openerOrigin) callback.searchParams.set('opener_origin', params.openerOrigin);
  if (params.oauthNonce) callback.searchParams.set('oauth_nonce', params.oauthNonce);
  if (params.openerSignature) callback.searchParams.set('opener_sig', params.openerSignature);

  const authUrl = new URL(`${supabaseUrl}/auth/v1/authorize`);
  authUrl.searchParams.set('provider', params.provider);
  authUrl.searchParams.set('redirect_to', callback.toString());
  return authUrl.toString();
}

async function postShopperAccount<T>(
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
  timeoutMs = SHOPPER_ACCOUNT_TIMEOUT_MS,
): Promise<{ ok: boolean; status: number; data: T | null; errorCode?: string; timedOut?: boolean }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(getSupabaseFunctionUrl('shopper-account'), {
      method: 'POST',
      headers: {
        ...getSupabaseFunctionHeaders({ 'Content-Type': 'application/json' }),
        ...(extraHeaders || {}),
      },
      body: JSON.stringify(payload),
      signal: controller?.signal,
    });
    const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: json,
        errorCode: json?.error || `http_${res.status}`,
      };
    }
    return { ok: true, status: res.status, data: json };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: null,
      errorCode: isAbort ? 'timeout' : 'network_error',
      timedOut: isAbort,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchShopperAuthProviders(params?: {
  shopDomain?: string | null;
  publicId?: string | null;
}): Promise<ShopperAuthProviders> {
  const res = await postShopperAccount<{
    ok: boolean;
    providers?: ShopperAuthProviders;
    googleClientId?: string | null;
    captureEmailEnabled?: boolean;
    captureWhatsappEnabled?: boolean;
    capture_email_enabled?: boolean;
    capture_whatsapp_enabled?: boolean;
  }>({
    action: 'providers',
    ...(params?.shopDomain ? { shop_domain: params.shopDomain } : {}),
    ...(params?.publicId ? { public_id: params.publicId } : {}),
  });
  if (res.ok && res.data?.providers) {
    const rawId = res.data.providers.googleClientId ?? res.data.googleClientId ?? null;
    const googleClientId = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null;
    const captureEmail =
      res.data.captureEmailEnabled ??
      res.data.capture_email_enabled ??
      res.data.providers.captureEmailEnabled ??
      res.data.providers.capture_email_enabled;
    const captureWhatsapp =
      res.data.captureWhatsappEnabled ??
      res.data.capture_whatsapp_enabled ??
      res.data.providers.captureWhatsappEnabled ??
      res.data.providers.capture_whatsapp_enabled;
    return {
      ...res.data.providers,
      googleClientId,
      ...(typeof captureEmail === 'boolean' ? { captureEmailEnabled: captureEmail } : {}),
      ...(typeof captureWhatsapp === 'boolean' ? { captureWhatsappEnabled: captureWhatsapp } : {}),
    };
  }
  return { google: true, apple: false, email: true, googleClientId: null };
}

export async function fetchShopperCaptureConfig(params: {
  shopDomain: string;
  publicId: string;
}): Promise<ShopperCaptureConfig> {
  const res = await postShopperAccount<{
    ok: boolean;
    captureEmailEnabled?: boolean;
    captureWhatsappEnabled?: boolean;
    capture_email_enabled?: boolean;
    capture_whatsapp_enabled?: boolean;
  }>({
    action: 'capture-config',
    shop_domain: params.shopDomain,
    public_id: params.publicId,
  });
  if (res.ok && res.data) {
    return resolveShopperCaptureConfig(res.data);
  }
  return { captureEmailEnabled: true, captureWhatsappEnabled: true };
}

export async function checkShopperAccountSession(params: {
  sessionToken: string;
  shopDomain: string;
  tryonSessionId?: string | null;
}) {
  if (!isOpaqueShopperToken(params.sessionToken)) {
    return { ok: false, status: 401, data: null, errorCode: 'invalid_token' };
  }
  return postShopperAccount<{
    ok: boolean;
    authenticated: boolean;
    shopper?: ShopperSessionSummary;
  }>(
    {
      action: 'session',
      shop_domain: params.shopDomain,
      session_token: params.sessionToken,
      ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
    },
    { Authorization: `Bearer ${params.sessionToken}` },
  );
}

export async function updateShopperPhoneAsync(params: {
  sessionToken: string;
  shopDomain: string;
  publicId: string;
  deviceId: string;
  phoneE164: string;
  consents: ShopperConsentInput[];
  tryonSessionId?: string | null;
  locale?: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
}) {
  return postShopperAccount<{
    ok: boolean;
    status?: string;
    shopper?: ShopperSessionSummary | null;
    phone_masked?: string | null;
    message?: string;
  }>({
    action: 'update-phone',
    session_token: params.sessionToken,
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    phone_e164: params.phoneE164,
    consents: params.consents,
    locale: params.locale || 'pt-BR',
    platform: params.platform,
    ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
  });
}

export async function saveShopperEmailAsync(params: {
  shopDomain: string;
  publicId: string;
  deviceId: string;
  email?: string | null;
  phoneE164?: string | null;
  consents: ShopperConsentInput[];
  tryonSessionId?: string | null;
  locale?: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
}) {
  const cleanEmail = typeof params.email === 'string' ? params.email.trim() : '';
  return postShopperAccount<{
    ok: boolean;
    status: string;
    email_masked?: string;
    phone_masked?: string;
    message?: string;
  }>({
    action: 'save-email',
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    ...(cleanEmail ? { email: cleanEmail } : {}),
    ...(params.phoneE164 ? { phone_e164: params.phoneE164 } : {}),
    consents: params.consents,
    locale: params.locale || 'pt-BR',
    platform: params.platform,
    ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
  });
}

const SHOPPER_FIRST_NAME_MAX_LEN = 30;
const SHOPPER_FIRST_NAME_STRICT_RE = /^\p{L}(?:[\p{L}'’\-]{0,28}\p{L})?$/u;

export function sanitizeShopperFirstName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('@') || /[\r\n\t]/.test(trimmed)) return null;
  if (trimmed.length > SHOPPER_FIRST_NAME_MAX_LEN) return null;
  if (!SHOPPER_FIRST_NAME_STRICT_RE.test(trimmed)) return null;
  return trimmed;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function prependShopperFirstNameGreeting(
  text: string,
  firstName: string | null | undefined,
  language: 'pt' | 'en' | 'es' = 'pt',
): string {
  const cleanText = String(text || '').trim();
  const safe = sanitizeShopperFirstName(firstName);
  if (!cleanText || !safe) return cleanText;
  const alreadyMentions = new RegExp(`(^|[^\p{L}])${escapeRegExp(safe)}([^\p{L}]|$)`, 'iu').test(
    cleanText,
  );
  if (alreadyMentions) return cleanText;
  if (language === 'en') return `Hi ${safe}! ${cleanText}`;
  if (language === 'es') return `¡Hola, ${safe}! ${cleanText}`;
  return `Oi, ${safe}! ${cleanText}`;
}

export interface GooglePromptMomentNotification {
  isNotDisplayed?: () => boolean;
  isSkippedMoment?: () => boolean;
  isDismissedMoment?: () => boolean;
  getDismissedReason?: () => string;
}

export interface GoogleAccountsIdApi {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    nonce?: string;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    use_fedcm_for_prompt?: boolean;
  }) => void;
  prompt: (momentListener?: (notification: GooglePromptMomentNotification) => void) => void;
  cancel?: () => void;
}

export const GOOGLE_GSI_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

let googleGsiLoadPromise: Promise<GoogleAccountsIdApi | null> | null = null;

function getWindowGoogleAccountsId(): GoogleAccountsIdApi | null {
  if (typeof window === 'undefined') return null;
  const g = (window as unknown as { google?: { accounts?: { id?: GoogleAccountsIdApi } } }).google;
  const api = g?.accounts?.id;
  if (api && typeof api.initialize === 'function' && typeof api.prompt === 'function') {
    return api;
  }
  return null;
}

export function resetGoogleIdentityLoaderForTests(): void {
  googleGsiLoadPromise = null;
}

export function loadGoogleIdentityScript(timeoutMs = 5000): Promise<GoogleAccountsIdApi | null> {
  const existing = getWindowGoogleAccountsId();
  if (existing) return Promise.resolve(existing);
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (googleGsiLoadPromise) return googleGsiLoadPromise;

  googleGsiLoadPromise = new Promise<GoogleAccountsIdApi | null>((resolve) => {
    let done = false;
    const finish = (api: GoogleAccountsIdApi | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!api) googleGsiLoadPromise = null;
      resolve(api);
    };

    const timer = setTimeout(() => finish(getWindowGoogleAccountsId()), timeoutMs);

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${GOOGLE_GSI_SCRIPT_URL}"]`,
    );
    if (existingScript) {
      existingScript.addEventListener('load', () => finish(getWindowGoogleAccountsId()), { once: true });
      existingScript.addEventListener('error', () => finish(null), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GOOGLE_GSI_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => finish(getWindowGoogleAccountsId());
    script.onerror = () => finish(null);
    (document.head || document.documentElement).appendChild(script);
  });

  return googleGsiLoadPromise;
}

export async function generateGoogleIdTokenNonce(): Promise<{
  rawNonce: string | null;
  hashedNonce: string | null;
}> {
  try {
    if (typeof crypto === 'undefined' || !crypto.getRandomValues) {
      return { rawNonce: null, hashedNonce: null };
    }
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const rawNonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    if (!crypto.subtle?.digest || typeof TextEncoder === 'undefined') {
      return { rawNonce: null, hashedNonce: null };
    }
    const encoded = new TextEncoder().encode(rawNonce);
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    const hashedNonce = Array.from(new Uint8Array(hashBuffer), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
    return { rawNonce, hashedNonce };
  } catch {
    return { rawNonce: null, hashedNonce: null };
  }
}

export async function exchangeGoogleIdToken(params: {
  idToken: string;
  nonce?: string | null;
  shopDomain: string;
  publicId: string;
  deviceId: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
  locale?: string;
  consents: ShopperConsentInput[];
  phoneE164?: string | null;
  tryonSessionId?: string | null;
}) {
  return postShopperAccount<{
    ok: boolean;
    status?: string;
    session_token?: string;
    expires_at?: string;
    shopper?: ShopperSessionSummary;
  }>({
    action: 'oauth-id-token',
    id_token: params.idToken,
    ...(params.nonce ? { nonce: params.nonce } : {}),
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    platform: params.platform,
    locale: params.locale || 'pt-BR',
    consents: params.consents,
    ...(params.phoneE164 ? { phone_e164: params.phoneE164 } : {}),
    ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
  });
}


export const GOOGLE_FEDCM_BRIDGE_IFRAME_ID = "omafit-google-fedcm-bridge";

export function getGoogleFedCmBridgeUrl(): string {
  return `${getShopperOAuthOrigin()}/oauth/google-fedcm`;
}

export function shouldUseGoogleFedCmBridge(
  currentOrigin?: string | null,
  bridgeOrigin?: string | null,
): boolean {
  const targetOrigin = String(bridgeOrigin ?? getShopperOAuthOrigin()).trim();
  if (!targetOrigin) return false;
  const actualOrigin =
    currentOrigin !== undefined
      ? String(currentOrigin || "").trim()
      : typeof window !== "undefined" && typeof window.location?.origin === "string"
        ? window.location.origin
        : "";
  if (!actualOrigin || actualOrigin === "null") return true;
  return actualOrigin !== targetOrigin;
}

let googleFedCmBridgeReadyPromise: Promise<HTMLIFrameElement | null> | null = null;

export function resetGoogleFedCmBridgeForTests(): void {
  googleFedCmBridgeReadyPromise = null;
  if (typeof document !== "undefined") {
    const existing = document.getElementById(GOOGLE_FEDCM_BRIDGE_IFRAME_ID);
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  }
}

export function preloadGoogleFedCmBridgeIframe(
  timeoutMs = 5000,
): Promise<HTMLIFrameElement | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(null);
  }
  const existing = document.getElementById(
    GOOGLE_FEDCM_BRIDGE_IFRAME_ID,
  ) as HTMLIFrameElement | null;
  if (existing && existing.dataset.omafitReady === "1") {
    return Promise.resolve(existing);
  }
  if (googleFedCmBridgeReadyPromise) return googleFedCmBridgeReadyPromise;

  const bridgeOrigin = getShopperOAuthOrigin();
  const bridgeUrl = getGoogleFedCmBridgeUrl();

  googleFedCmBridgeReadyPromise = new Promise<HTMLIFrameElement | null>((resolve) => {
    let done = false;
    const iframe = existing || document.createElement("iframe");

    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("message", onReadyMessage);
    };

    const finish = (el: HTMLIFrameElement | null) => {
      if (done) return;
      done = true;
      cleanup();
      if (el) {
        el.dataset.omafitReady = "1";
      } else {
        googleFedCmBridgeReadyPromise = null;
      }
      resolve(el);
    };

    const onReadyMessage = (event: MessageEvent) => {
      if (event.origin !== bridgeOrigin) return;
      if (event.data?.type === "omafit-google-fedcm-ready") {
        finish(iframe);
      }
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    window.addEventListener("message", onReadyMessage);

    if (!existing) {
      iframe.id = GOOGLE_FEDCM_BRIDGE_IFRAME_ID;
      iframe.title = "Google Sign-In";
      iframe.setAttribute("allow", "identity-credentials-get");
      iframe.allow = "identity-credentials-get";
      iframe.setAttribute("aria-hidden", "true");
      iframe.tabIndex = -1;
      iframe.style.position = "fixed";
      iframe.style.width = "1px";
      iframe.style.height = "1px";
      iframe.style.opacity = "0";
      iframe.style.pointerEvents = "none";
      iframe.style.border = "0";
      iframe.style.left = "-9999px";
      iframe.style.top = "-9999px";
      iframe.addEventListener("load", () => finish(iframe), { once: true });
      iframe.addEventListener("error", () => finish(null), { once: true });
      iframe.src = bridgeUrl;
      (document.body || document.documentElement).appendChild(iframe);
    } else {
      iframe.addEventListener("load", () => finish(iframe), { once: true });
      iframe.addEventListener("error", () => finish(null), { once: true });
    }
  });

  return googleFedCmBridgeReadyPromise;
}

async function attemptGoogleFedCmViaBridge(params: {
  clientId: string;
  shopDomain: string;
  publicId: string;
  deviceId: string;
  platform: "shopify" | "nuvemshop" | "vtex" | "omafit";
  locale?: string;
  consents: ShopperConsentInput[];
  phoneE164?: string | null;
  tryonSessionId?: string | null;
  onVerified: (shopper: ShopperSessionSummary, opaqueToken: string) => void;
  onFallbackPopup: () => void;
  onCancelled?: () => void;
  onError?: (errorCode: string) => void;
  preloadBridge?: () => Promise<HTMLIFrameElement | null>;
  bridgeTimeoutMs?: number;
}): Promise<"prompted" | "fallback"> {
  if (typeof window === "undefined") {
    params.onFallbackPopup();
    return "fallback";
  }

  const bridgeOrigin = getShopperOAuthOrigin();
  const iframe = await (params.preloadBridge
    ? params.preloadBridge()
    : preloadGoogleFedCmBridgeIframe());
  const contentWindow = iframe?.contentWindow;
  if (!iframe || !contentWindow) {
    params.onFallbackPopup();
    return "fallback";
  }

  const { rawNonce, hashedNonce } = await generateGoogleIdTokenNonce();
  const requestId = generateOAuthNonce();
  const parentOrigin = resolveShopperOpenerOrigin(params.shopDomain);
  const openerSignature = parentOrigin ? await requestShopperOpenerSignature(parentOrigin, requestId) : null;
  let settled = false;

  const cleanup = () => {
    clearTimeout(timer);
    window.removeEventListener("message", onBridgeMessage);
  };

  const onBridgeMessage = (event: MessageEvent) => {
    if (settled) return;
    if (event.origin !== bridgeOrigin) return;
    if (event.data?.requestId !== requestId) return;
    if (event.data?.type === "omafit-google-fedcm-displayed") {
      clearTimeout(timer);
      return;
    }
    if (event.data?.type !== "omafit-google-fedcm-result") return;

    settled = true;
    cleanup();

    const status = String(event.data?.status || "");
    if (status === "credential") {
      const credential = String(event.data?.credential || "").trim();
      if (!credential) {
        params.onFallbackPopup();
        return;
      }
      void exchangeGoogleIdToken({
        idToken: credential,
        nonce: rawNonce,
        shopDomain: params.shopDomain,
        publicId: params.publicId,
        deviceId: params.deviceId,
        platform: params.platform,
        locale: params.locale,
        consents: params.consents,
        phoneE164: params.phoneE164,
        tryonSessionId: params.tryonSessionId,
      }).then((res) => {
        const token = res.data?.session_token;
        const shopper = res.data?.shopper;
        if (res.ok && isOpaqueShopperToken(token) && shopper) {
          writeOpaqueShopperToken(token);
          params.onVerified(shopper, token);
        } else {
          params.onError?.(res.errorCode || "oauth_id_token_failed");
        }
      });
      return;
    }

    if (status === "cancelled") {
      params.onCancelled?.();
      return;
    }

    params.onFallbackPopup();
  };

  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    cleanup();
    params.onFallbackPopup();
  }, params.bridgeTimeoutMs ?? 12000);

  window.addEventListener("message", onBridgeMessage);

  try {
    contentWindow.postMessage(
      {
        type: "omafit-google-fedcm-start",
        requestId,
        clientId: params.clientId,
        shopDomain: params.shopDomain,
        openerNonce: requestId,
        ...(openerSignature ? { openerSignature } : {}),
        ...(hashedNonce ? { hashedNonce } : {}),
      },
      bridgeOrigin,
    );
    return "prompted";
  } catch {
    if (!settled) {
      settled = true;
      cleanup();
      params.onFallbackPopup();
    }
    return "fallback";
  }
}

export async function attemptGoogleFedCmSignIn(params: {
  googleClientId: string | null | undefined;
  shopDomain: string;
  publicId: string;
  deviceId: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
  locale?: string;
  consents: ShopperConsentInput[];
  tryonSessionId?: string | null;
  onVerified: (shopper: ShopperSessionSummary, opaqueToken: string) => void;
  onFallbackPopup: () => void;
  onCancelled?: () => void;
  onError?: (errorCode: string) => void;
  loadGsi?: () => Promise<GoogleAccountsIdApi | null>;
  useBridge?: boolean;
  preloadBridge?: () => Promise<HTMLIFrameElement | null>;
  bridgeTimeoutMs?: number;
}): Promise<'prompted' | 'fallback'> {
  const clientId = String(params.googleClientId || '').trim();
  if (!clientId) {
    params.onFallbackPopup();
    return 'fallback';
  }

  const shouldBridge =
    params.useBridge !== undefined
      ? params.useBridge
      : !params.loadGsi && shouldUseGoogleFedCmBridge();
  if (shouldBridge) {
    return attemptGoogleFedCmViaBridge({
      clientId,
      shopDomain: params.shopDomain,
      publicId: params.publicId,
      deviceId: params.deviceId,
      platform: params.platform,
      locale: params.locale,
      consents: params.consents,
      tryonSessionId: params.tryonSessionId,
      onVerified: params.onVerified,
      onFallbackPopup: params.onFallbackPopup,
      onCancelled: params.onCancelled,
      onError: params.onError,
      preloadBridge: params.preloadBridge,
      bridgeTimeoutMs: params.bridgeTimeoutMs,
    });
  }

  const gsiApi = await (params.loadGsi ? params.loadGsi() : loadGoogleIdentityScript());
  if (!gsiApi) {
    params.onFallbackPopup();
    return 'fallback';
  }

  const { rawNonce, hashedNonce } = await generateGoogleIdTokenNonce();
  let settled = false;

  try {
    gsiApi.initialize({
      client_id: clientId,
      ...(hashedNonce ? { nonce: hashedNonce } : {}),
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
      callback: (response) => {
        if (settled) return;
        settled = true;
        const credential = String(response?.credential || '').trim();
        if (!credential) {
          params.onFallbackPopup();
          return;
        }
        void exchangeGoogleIdToken({
          idToken: credential,
          nonce: rawNonce,
          shopDomain: params.shopDomain,
          publicId: params.publicId,
          deviceId: params.deviceId,
          platform: params.platform,
          locale: params.locale,
          consents: params.consents,
          tryonSessionId: params.tryonSessionId,
        }).then((res) => {
          const token = res.data?.session_token;
          const shopper = res.data?.shopper;
          if (res.ok && isOpaqueShopperToken(token) && shopper) {
            writeOpaqueShopperToken(token);
            params.onVerified(shopper, token);
          } else {
            params.onError?.(res.errorCode || 'oauth_id_token_failed');
          }
        });
      },
    });

    gsiApi.prompt((notification) => {
      if (settled) return;
      const notDisplayed =
        typeof notification?.isNotDisplayed === 'function' && notification.isNotDisplayed();
      const skipped =
        typeof notification?.isSkippedMoment === 'function' && notification.isSkippedMoment();
      if (notDisplayed || skipped) {
        settled = true;
        params.onFallbackPopup();
        return;
      }
      const dismissed =
        typeof notification?.isDismissedMoment === 'function' && notification.isDismissedMoment();
      if (dismissed) {
        const reason =
          typeof notification?.getDismissedReason === 'function'
            ? notification.getDismissedReason()
            : '';
        if (reason !== 'credential_returned') {
          settled = true;
          params.onCancelled?.();
        }
      }
    });

    return 'prompted';
  } catch {
    if (!settled) {
      settled = true;
      params.onFallbackPopup();
    }
    return 'fallback';
  }
}
