import type { StorePlatform } from "./whatsapp-marketing-types.ts";

const PROXY_SECRET = Deno.env.get("OMAFIT_WHATSAPP_PROXY_SECRET") || "";

export interface VerifiedStoreContext {
  store_platform: StorePlatform;
  store_key: string;
  shop_domain?: string | null;
}

function normalizeStoreKey(platform: StorePlatform, key: string): string {
  const cleaned = key.trim().toLowerCase().replace(/^https?:\/\//, "");
  const nuvemshop = cleaned.match(/^nuvemshop\/([^/?#\s]+)/);
  if (nuvemshop) return `nuvemshop/${nuvemshop[1]}`;
  if (platform === "shopify") {
    return cleaned.replace(/\/.*$/, "");
  }
  return cleaned;
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeProxyPath(pathname: string): string {
  return pathname.replace(/\/functions\/v1\/whatsapp-admin/, "/whatsapp-admin");
}

export async function buildProxySignatureHeaders(
  method: string,
  pathname: string,
  store: Pick<VerifiedStoreContext, "store_platform" | "store_key">,
  bodyText = "",
): Promise<Record<string, string> | null> {
  if (!PROXY_SECRET) return null;
  const timestamp = String(Date.now());
  const payload = `${timestamp}.${method}.${pathname}.${bodyText}`;
  const signature = await hmacSha256Hex(PROXY_SECRET, payload);
  return {
    "Content-Type": "application/json",
    "X-Omafit-Store-Platform": store.store_platform,
    "X-Omafit-Store-Key": store.store_key,
    "X-Omafit-Proxy-Signature": signature,
    "X-Omafit-Proxy-Timestamp": timestamp,
  };
}

export async function verifyProxyRequest(req: Request): Promise<
  | { ok: true; store: VerifiedStoreContext }
  | { ok: false; status: number; error: string }
> {
  if (!PROXY_SECRET) {
    return { ok: false, status: 500, error: "Proxy secret not configured" };
  }

  const platform = req.headers.get("X-Omafit-Store-Platform")?.trim().toLowerCase();
  const storeKeyRaw = req.headers.get("X-Omafit-Store-Key")?.trim();
  const signature = req.headers.get("X-Omafit-Proxy-Signature")?.trim();
  const timestamp = req.headers.get("X-Omafit-Proxy-Timestamp")?.trim();

  if (platform !== "shopify" && platform !== "nuvemshop") {
    return { ok: false, status: 401, error: "Invalid store platform" };
  }
  if (!storeKeyRaw) {
    return { ok: false, status: 401, error: "Missing store key" };
  }
  if (!signature || !timestamp) {
    return { ok: false, status: 401, error: "Missing proxy signature" };
  }

  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) {
    return { ok: false, status: 401, error: "Signature expired" };
  }

  const store_key = normalizeStoreKey(platform, storeKeyRaw);
  const pathname = normalizeProxyPath(new URL(req.url).pathname);
  const bodyText = req.method === "GET" || req.method === "HEAD" ? "" : await req.clone().text();
  const payload = `${timestamp}.${req.method}.${pathname}.${bodyText}`;
  const expected = await hmacSha256Hex(PROXY_SECRET, payload);

  if (expected.length !== signature.length) {
    return { ok: false, status: 403, error: "Invalid signature" };
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  }
  if (diff !== 0) {
    return { ok: false, status: 403, error: "Invalid signature" };
  }

  return {
    ok: true,
    store: {
      store_platform: platform,
      store_key,
      shop_domain: store_key,
    },
  };
}

export function maskPhoneE164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "****";
  return `+${digits.slice(0, 2)} ****-${digits.slice(-4)}`;
}

export function normalizePhoneE164(raw: string, defaultCountry = "55"): string | null {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith(defaultCountry) && digits.length >= 12 && digits.length <= 13) {
    return `+${digits}`;
  }
  if (digits.length >= 10 && digits.length <= 11) {
    return `+${defaultCountry}${digits}`;
  }
  if (raw.trim().startsWith("+") && digits.length >= 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export function hasActiveMarketingConsent(row: {
  phone_e164?: string | null;
  marketing_whatsapp_consent_at?: string | null;
  marketing_whatsapp_revoked_at?: string | null;
}): boolean {
  return Boolean(
    row.phone_e164 &&
      row.marketing_whatsapp_consent_at &&
      !row.marketing_whatsapp_revoked_at,
  );
}
