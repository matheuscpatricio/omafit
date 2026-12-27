import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const PREFIX = "v1";

/** Derives a 32-byte AES key from CRM_TOKEN_ENCRYPTION_KEY (hex, base64 or passphrase). */
export function deriveKey(secret: string): Buffer {
  if (!secret || secret.length < 16) {
    throw new Error("CRM_TOKEN_ENCRYPTION_KEY must be set and at least 16 characters long");
  }
  if (/^[0-9a-fA-F]{64}$/.test(secret)) return Buffer.from(secret, "hex");
  try {
    const b = Buffer.from(secret, "base64");
    if (b.length === 32 && b.toString("base64").replace(/=+$/, "") === secret.replace(/=+$/, "")) return b;
  } catch {
    // fall through to hashing
  }
  return createHash("sha256").update(secret, "utf8").digest();
}

/** AES-256-GCM encrypt. Output: "v1.<iv>.<tag>.<ciphertext>" (base64url parts). */
export function encryptToken(plaintext: string, secret: string): string {
  const key = deriveKey(secret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptToken(payload: string, secret: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== PREFIX) throw new Error("Invalid encrypted token format");
  const key = deriveKey(secret);
  const iv = Buffer.from(parts[1] ?? "", "base64url");
  const tag = Buffer.from(parts[2] ?? "", "base64url");
  const ct = Buffer.from(parts[3] ?? "", "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

/** HMAC-signed, expiring state token (used for the Google OAuth state parameter). */
export function signState(payload: Record<string, unknown>, secret: string, ttlSeconds = 600, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(now / 1000) + ttlSeconds, nonce: randomBytes(8).toString("hex") })).toString("base64url");
  const sig = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyState<T extends Record<string, unknown>>(state: string, secret: string, now = Date.now()): (T & { exp: number }) | null {
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { exp: number };
    if (typeof parsed.exp !== "number" || parsed.exp < Math.floor(now / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb) && a.length > 0;
}
