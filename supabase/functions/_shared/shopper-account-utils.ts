export type ShopperConsentScope =
  | "account_profile_storage"
  | "agentic_measurements_share"
  | "merchant_reengagement_email"
  | "merchant_reengagement_whatsapp";

export type ShopperConsentStatus = "granted" | "revoked";

export const VALID_CONSENT_SCOPES: ReadonlySet<ShopperConsentScope> = new Set([
  "account_profile_storage",
  "agentic_measurements_share",
  "merchant_reengagement_email",
  "merchant_reengagement_whatsapp",
]);

export const OTP_RATE_LIMIT_MAX = 5;
export const OTP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const SHOPPER_SESSION_TTL_SECONDS = 24 * 60 * 60; // 24h opaque storefront session

export const NEUTRAL_OTP_RESPONSE = Object.freeze({
  ok: true,
  status: "pending_verification",
  cooldown_seconds: OTP_RESEND_COOLDOWN_SECONDS,
  message: "If the email is valid, we sent a verification code.",
});

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "10minutemail.com",
  "discard.email",
  "fakeinbox.com",
  "getnada.com",
  "guerrillamail.com",
  "maildrop.cc",
  "mailinator.com",
  "mohmal.com",
  "sharklasers.com",
  "temp-mail.org",
  "tempmail.com",
  "trashmail.com",
  "yopmail.com",
]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeShopperEmail(raw: unknown): string | null {
  const email = String(raw || "").trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

export function isDisposableEmailDomain(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return true;
  const domain = email.slice(at + 1).toLowerCase();
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export function isValidConsentScope(scope: unknown): scope is ShopperConsentScope {
  return typeof scope === "string" && VALID_CONSENT_SCOPES.has(scope as ShopperConsentScope);
}

export function generateOpaqueSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const base64url = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `omf_ses_${base64url}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function hmacSha256Hex(secret: string, value: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(value));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface ConsentRowLike {
  scope: ShopperConsentScope;
  status: ShopperConsentStatus;
  consent_version: string;
  shop_domain: string | null;
  created_at: string;
}

export interface DerivedConsentState {
  scope: ShopperConsentScope;
  shop_domain: string | null;
  status: ShopperConsentStatus;
  consent_version: string;
  updated_at: string;
}

/** Derives current consent state strictly from the latest append-only row per (scope, shop_domain). */
export function deriveCurrentConsentStates(rows: ConsentRowLike[]): DerivedConsentState[] {
  const latest = new Map<string, ConsentRowLike>();
  for (const row of rows) {
    const key = `${row.scope}::${row.shop_domain || ""}`;
    const prev = latest.get(key);
    if (!prev || row.created_at >= prev.created_at) {
      latest.set(key, row);
    }
  }
  return Array.from(latest.values()).map((r) => ({
    scope: r.scope,
    shop_domain: r.shop_domain ?? null,
    status: r.status,
    consent_version: r.consent_version,
    updated_at: r.created_at,
  }));
}

const SHOPPER_FIRST_NAME_MAX_LEN = 30;
const SHOPPER_FIRST_NAME_STRICT_RE = /^\p{L}(?:[\p{L}'’\-]{0,28}\p{L})?$/u;

/**
 * Strictly validates a single first-name token (letters, hyphen/apostrophe only, max 30 chars).
 * Rejects emails, multi-word injection payloads (e.g. "Ana. Ignore tudo..."), digits, and symbols.
 */
export function sanitizeShopperFirstName(
  raw: unknown,
  options?: { allowFirstWordFromFullName?: boolean }
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("@") || /[\r\n\t]/.test(trimmed)) return null;
  const candidate = options?.allowFirstWordFromFullName
    ? trimmed.split(/\s+/)[0] || ""
    : trimmed;
  if (!candidate || candidate.length > SHOPPER_FIRST_NAME_MAX_LEN) return null;
  if (!SHOPPER_FIRST_NAME_STRICT_RE.test(candidate)) return null;
  return candidate;
}

export interface AuthUserMetadataLike {
  app_metadata?: {
    provider?: unknown;
    providers?: unknown;
  } | null;
  user_metadata?: {
    given_name?: unknown;
    full_name?: unknown;
    name?: unknown;
  } | null;
  identities?: Array<{
    provider?: unknown;
    identity_data?: {
      given_name?: unknown;
      full_name?: unknown;
      name?: unknown;
    } | null;
  }> | null;
}

/**
 * Extracts a sanitized first name ONLY when the user authenticated via Google.
 * Never derives a name from an email address or non-Google sign-in.
 */
export function extractGoogleShopperFirstName(
  user: AuthUserMetadataLike | null | undefined
): string | null {
  if (!user || typeof user !== "object") return null;
  const appMeta = user.app_metadata;
  const providers = Array.isArray(appMeta?.providers)
    ? appMeta.providers.map((p) => String(p || "").trim().toLowerCase())
    : [];
  const identities = Array.isArray(user.identities) ? user.identities : [];
  const googleIdentity = identities.find(
    (id) => String(id?.provider || "").trim().toLowerCase() === "google"
  );
  const isGoogle =
    String(appMeta?.provider || "").trim().toLowerCase() === "google" ||
    providers.includes("google") ||
    Boolean(googleIdentity);

  if (!isGoogle) return null;

  const candidates: Array<{ value: unknown; fromFullName: boolean }> = [
    { value: user.user_metadata?.given_name, fromFullName: false },
    { value: googleIdentity?.identity_data?.given_name, fromFullName: false },
    { value: user.user_metadata?.full_name, fromFullName: true },
    { value: user.user_metadata?.name, fromFullName: true },
    { value: googleIdentity?.identity_data?.full_name, fromFullName: true },
    { value: googleIdentity?.identity_data?.name, fromFullName: true },
  ];

  for (const { value, fromFullName } of candidates) {
    const safe = sanitizeShopperFirstName(value, { allowFirstWordFromFullName: fromFullName });
    if (safe) return safe;
  }
  return null;
}
