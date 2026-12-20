/**
 * Criptografia de campo para PII (telefone E.164, tokens WABA).
 * Formato: enc:v1:<base64(iv(12) + ciphertext + tag)>
 *
 * Secret: OMAFIT_PII_ENCRYPTION_KEY — 32 bytes em base64 (openssl rand -base64 32)
 */

import { isProductionRuntime } from "./security-env.ts";

const PREFIX = "enc:v1:";
const IV_BYTES = 12;

function getEncryptionKeyMaterial(): Uint8Array | null {
  const raw = (Deno.env.get("OMAFIT_PII_ENCRYPTION_KEY") || "").trim();
  if (!raw) return null;
  try {
    const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    if (bytes.length !== 32) {
      console.error("[pii-crypto] OMAFIT_PII_ENCRYPTION_KEY must decode to 32 bytes");
      return null;
    }
    return bytes;
  } catch {
    console.error("[pii-crypto] OMAFIT_PII_ENCRYPTION_KEY is not valid base64");
    return null;
  }
}

let cachedKey: CryptoKey | null | undefined;

async function getAesKey(): Promise<CryptoKey | null> {
  if (cachedKey !== undefined) return cachedKey;
  const material = getEncryptionKeyMaterial();
  if (!material) {
    cachedKey = null;
    return null;
  }
  cachedKey = await crypto.subtle.importKey(
    "raw",
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return cachedKey;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function isEncryptedPii(value: string | null | undefined): boolean {
  return Boolean(value && String(value).startsWith(PREFIX));
}

export class PiiEncryptionRequiredError extends Error {
  constructor() {
    super("OMAFIT_PII_ENCRYPTION_KEY is required in production");
    this.name = "PiiEncryptionRequiredError";
  }
}

export async function encryptPii(plaintext: string | null | undefined): Promise<string | null> {
  const text = plaintext != null ? String(plaintext).trim() : "";
  if (!text) return null;
  if (isEncryptedPii(text)) return text;

  const key = await getAesKey();
  if (!key) {
    if (isProductionRuntime()) throw new PiiEncryptionRequiredError();
    console.warn("[pii-crypto] OMAFIT_PII_ENCRYPTION_KEY missing — storing plaintext (dev only)");
    return text;
  }

  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encoded = new TextEncoder().encode(text);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  const packed = new Uint8Array(iv.length + cipher.byteLength);
  packed.set(iv, 0);
  packed.set(new Uint8Array(cipher), iv.length);
  return `${PREFIX}${bytesToBase64(packed)}`;
}

export async function decryptPii(ciphertext: string | null | undefined): Promise<string | null> {
  if (ciphertext == null || ciphertext === "") return null;
  const value = String(ciphertext);
  if (!isEncryptedPii(value)) return value;

  const key = await getAesKey();
  if (!key) {
    console.error("[pii-crypto] cannot decrypt: OMAFIT_PII_ENCRYPTION_KEY missing");
    return null;
  }

  try {
    const packed = base64ToBytes(value.slice(PREFIX.length));
    if (packed.length <= IV_BYTES) return null;
    const iv = packed.slice(0, IV_BYTES);
    const data = packed.slice(IV_BYTES);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
    return new TextDecoder().decode(plain);
  } catch {
    console.error("[pii-crypto] decrypt failed");
    return null;
  }
}

export async function encryptPhoneE164(phone: string | null | undefined): Promise<string | null> {
  return encryptPii(phone);
}

export async function decryptPhoneE164(phone: string | null | undefined): Promise<string | null> {
  return decryptPii(phone);
}

export async function encryptAccessToken(token: string | null | undefined): Promise<string | null> {
  return encryptPii(token);
}

export async function decryptAccessToken(token: string | null | undefined): Promise<string | null> {
  return decryptPii(token);
}

/** Descriptografa phone_e164 em linhas vindas do Postgres. */
export async function decryptProfilePhoneRow<T extends { phone_e164?: string | null }>(
  row: T | null,
): Promise<(T & { phone_e164?: string | null }) | null> {
  if (!row) return null;
  const phone = await decryptPhoneE164(row.phone_e164);
  return { ...row, phone_e164: phone };
}

export async function decryptProfilePhoneRows<T extends { phone_e164?: string | null }>(
  rows: T[],
): Promise<T[]> {
  return Promise.all(rows.map(async (row) => {
    const phone = await decryptPhoneE164(row.phone_e164);
    return { ...row, phone_e164: phone };
  }));
}

export async function decryptWhatsappConnectionRow<T extends { access_token?: string | null }>(
  row: T | null,
): Promise<T | null> {
  if (!row) return null;
  const access_token = await decryptAccessToken(row.access_token);
  return { ...row, access_token: access_token ?? undefined };
}
