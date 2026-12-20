import { getSupabaseFunctionHeaders, getSupabaseFunctionUrl } from './supabaseFunctions';

export const SHOPPER_SESSION_STORAGE_KEY = 'omafit_shopper_session_token_v1';
export const SHOPPER_ACCOUNT_TIMEOUT_MS = 10_000;
export const SHOPPER_OTP_RESEND_COOLDOWN_SECONDS = 60;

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
  verified?: boolean;
}

export interface DerivedShopperConsent {
  scope: ShopperConsentScope;
  shop_domain: string | null;
  status: 'granted' | 'revoked';
  consent_version: string;
  updated_at: string;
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

/**
 * Builds granular consent records for verify-otp.
 * `agentic_measurements_share` is ONLY included when explicitly checked (never defaulted to true).
 */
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
    consents?: DerivedShopperConsent[];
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

export async function requestShopperAccountOtp(params: {
  shopDomain: string;
  publicId: string;
  deviceId: string;
  email: string;
}) {
  return postShopperAccount<{
    ok: boolean;
    status: string;
    cooldown_seconds?: number;
    message?: string;
    retry_after_seconds?: number;
  }>({
    action: 'request-otp',
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    email: params.email,
  });
}

export async function verifyShopperAccountOtp(params: {
  shopDomain: string;
  publicId: string;
  deviceId: string;
  email: string;
  code: string;
  consents: ShopperConsentInput[];
  tryonSessionId?: string | null;
  locale?: string;
  platform: 'shopify' | 'nuvemshop' | 'vtex' | 'omafit';
}) {
  return postShopperAccount<{
    ok: boolean;
    status: string;
    session_token?: string;
    expires_at?: string;
    shopper?: ShopperSessionSummary;
    consents?: DerivedShopperConsent[];
  }>({
    action: 'verify-otp',
    shop_domain: params.shopDomain,
    public_id: params.publicId,
    device_id: params.deviceId,
    email: params.email,
    token: params.code,
    consents: params.consents,
    locale: params.locale || 'pt-BR',
    platform: params.platform,
    ...(params.tryonSessionId ? { tryon_session_id: params.tryonSessionId } : {}),
  });
}
