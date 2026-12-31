import crypto from "node:crypto";
import { Buffer } from "node:buffer";

const PII_PREFIX = "enc:v1:";
const PII_IV_BYTES = 12;
const PII_TAG_BYTES = 16;

function getHashSecret(overrideSecret) {
  return String(
    overrideSecret ||
      process.env.OMAFIT_EDGE_SECRET ||
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      "omafit-reengagement-secret-dev",
  ).trim();
}

export function hashContactValue(normalizedValue, secret) {
  const clean = String(normalizedValue || "").trim().toLowerCase();
  if (!clean) return "";
  return crypto.createHmac("sha256", getHashSecret(secret)).update(clean).digest("hex");
}

/**
 * Node-side AES-256-GCM decrypt matching supabase/functions/_shared/pii-crypto.ts (`enc:v1:...`).
 */
export function decryptPiiNode(ciphertext, keyBase64Override) {
  if (ciphertext == null || ciphertext === "") return null;
  const value = String(ciphertext);
  if (!value.startsWith(PII_PREFIX)) return value;

  const rawKey = String(keyBase64Override ?? process.env.OMAFIT_PII_ENCRYPTION_KEY ?? "").trim();
  if (!rawKey) return null;

  try {
    const keyBuf = Buffer.from(rawKey, "base64");
    if (keyBuf.length !== 32) return null;
    const packed = Buffer.from(value.slice(PII_PREFIX.length), "base64");
    if (packed.length <= PII_IV_BYTES + PII_TAG_BYTES) return null;
    const iv = packed.subarray(0, PII_IV_BYTES);
    const tag = packed.subarray(packed.length - PII_TAG_BYTES);
    const encrypted = packed.subarray(PII_IV_BYTES, packed.length - PII_TAG_BYTES);
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyBuf, iv);
    decipher.setAuthTag(tag);
    const out = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return out.toString("utf8");
  } catch {
    return null;
  }
}


export function encryptPiiNode(plaintext, keyBase64Override) {
  const value = String(plaintext ?? "");
  if (!value) return null;
  const rawKey = String(keyBase64Override ?? process.env.OMAFIT_PII_ENCRYPTION_KEY ?? "").trim();
  if (!rawKey) return null;
  try {
    const keyBuf = Buffer.from(rawKey, "base64");
    if (keyBuf.length !== 32) return null;
    const iv = crypto.randomBytes(PII_IV_BYTES);
    const cipher = crypto.createCipheriv("aes-256-gcm", keyBuf, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PII_PREFIX + Buffer.concat([iv, encrypted, tag]).toString("base64");
  } catch {
    return null;
  }
}

function toBase64Url(input) {
  return Buffer.from(input, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input) {
  const normalized = String(input || "").replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(pad), "base64").toString("utf8");
}

export function createUnsubscribeToken(payload, secret) {
  const body = toBase64Url(JSON.stringify(payload));
  const sig = crypto
    .createHmac("sha256", getHashSecret(secret))
    .update(body)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${body}.${sig}`;
}

export function verifyUnsubscribeToken(token, secret) {
  const raw = String(token || "").trim();
  const dot = raw.indexOf(".");
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!body || !sig) return null;

  const expected = crypto
    .createHmac("sha256", getHashSecret(secret))
    .update(body)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(fromBase64Url(body));
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}
