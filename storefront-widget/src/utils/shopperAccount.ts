import {
  getSupabaseFunctionHeaders,
  getSupabaseFunctionUrl,
  getSupabaseProjectUrl,
} from './supabaseFunctions';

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

export interface ShopperAuthProviders {
  google: boolean;
  apple: boolean;
  email: boolean;
  googleClientId?: string | null;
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
      window.parent.postMessage({ type: 'omafit-shopper-session-sync', token: clean }, '*');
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
      window.parent.postMessage({ type: 'omafit-shopper-session-sync', token: null }, '*');
    }
  } catch {
    // Ignore
  }
}

export function buildShopperAccountConsents(params: {
  agenticShareChecked: boolean;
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

export async function fetchShopperAuthProviders(): Promise<ShopperAuthProviders> {
  const res = await postShopperAccount<{
    ok: boolean;
    providers?: ShopperAuthProviders;
    googleClientId?: string | null;
  }>({
    action: 'providers',
  });
  if (res.ok && res.data?.providers) {
    const rawId = res.data.providers.googleClientId ?? res.data.googleClientId ?? null;
    const googleClientId = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : null;
    return { ...res.data.providers, googleClientId };
  }
  return { google: true, apple: false, email: true, googleClientId: null };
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

export async function saveShopperEmailAsync(params: {
  shopDomain: string;
  publicId: string;
  deviceId: string;
  email: string;
  consents: ShopperConsentInput[];
  tryonSessionId?: string | null;
  locale?: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
}) {
  return postShopperAccount<{
    ok: boolean;
    status: string;
    email_masked?: string;
    message?: string;
  }>({
    action: 'save-email',
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    email: params.email,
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
      window.clearTimeout(timer);
      if (!api) googleGsiLoadPromise = null;
      resolve(api);
    };

    const timer = window.setTimeout(() => finish(getWindowGoogleAccountsId()), timeoutMs);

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
    ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
  });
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
}): Promise<'prompted' | 'fallback'> {
  const clientId = String(params.googleClientId || '').trim();
  if (!clientId) {
    params.onFallbackPopup();
    return 'fallback';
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
