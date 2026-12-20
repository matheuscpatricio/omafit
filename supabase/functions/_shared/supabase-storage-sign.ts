import type { SupabaseClient } from "npm:@supabase/supabase-js@2.49.1";
import { uploadWhatsappMedia } from "./meta-whatsapp.ts";

const SIGNED_URL_TTL_SECONDS = 3600;
/** TTL curto para a Meta baixar a imagem no envio WhatsApp (~15 min). */
export const META_WHATSAPP_IMAGE_TTL_SECONDS = 900;

const STORAGE_REF_PREFIX = "storage://";

function decodeStorageObjectPath(encodedPath: string): string {
  return encodedPath
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

export function parseSupabaseStorageObjectPath(pathname: string): { bucket: string; objectPath: string } | null {
  const signMatch = pathname.match(/^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/);
  if (signMatch) {
    const objectPath = decodeStorageObjectPath(signMatch[2].split("?")[0] || signMatch[2]);
    return { bucket: signMatch[1], objectPath };
  }

  const publicMatch = pathname.match(/^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
  if (publicMatch) {
    return { bucket: publicMatch[1], objectPath: decodeStorageObjectPath(publicMatch[2]) };
  }

  const directMatch = pathname.match(/^\/storage\/v1\/object\/(?!public\/|sign\/)([^/]+)\/(.+)$/);
  if (directMatch) {
    return { bucket: directMatch[1], objectPath: decodeStorageObjectPath(directMatch[2]) };
  }

  const renderMatch = pathname.match(/^\/storage\/v1\/render\/image\/public\/([^/]+)\/(.+)$/);
  if (renderMatch) {
    return { bucket: renderMatch[1], objectPath: decodeStorageObjectPath(renderMatch[2].split("?")[0] || renderMatch[2]) };
  }

  return null;
}

export function shouldSignSupabaseStorageObject(bucket: string, _objectPath: string): boolean {
  if (bucket === "self-hosted-results") return true;
  if (bucket === "tryon-images") return true;
  return false;
}

export function toStorageObjectReference(bucket: string, objectPath: string): string {
  return `${STORAGE_REF_PREFIX}${bucket}/${objectPath}`;
}

export function parseStorageObjectReference(value: string): { bucket: string; objectPath: string } | null {
  if (!value?.startsWith(STORAGE_REF_PREFIX)) return null;
  const rest = value.slice(STORAGE_REF_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  return { bucket: rest.slice(0, slash), objectPath: rest.slice(slash + 1) };
}

/**
 * Normaliza URL Supabase Storage para referência estável (sem token de assinatura).
 * URLs externas (AWS, CDN) permanecem inalteradas.
 */
export function normalizeImageStorageReference(rawUrl: string): string {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith(STORAGE_REF_PREFIX)) return trimmed;

  let pathname: string;
  try {
    pathname = new URL(trimmed).pathname;
  } catch {
    return trimmed;
  }

  const parsed = parseSupabaseStorageObjectPath(pathname);
  if (!parsed || !shouldSignSupabaseStorageObject(parsed.bucket, parsed.objectPath)) {
    return trimmed;
  }

  return toStorageObjectReference(parsed.bucket, parsed.objectPath);
}

async function createSignedUrl(
  supabase: SupabaseClient,
  bucket: string,
  objectPath: string,
  ttlSeconds: number,
): Promise<string | null> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(objectPath, ttlSeconds);
  if (error || !data?.signedUrl) {
    console.warn("[storage-sign] createSignedUrl failed bucket=", bucket);
    return null;
  }
  return data.signedUrl;
}

export async function signSupabaseStorageObjectUrlIfNeeded(
  supabase: SupabaseClient,
  rawUrl: string,
  projectUrl: string,
  ttlSeconds = SIGNED_URL_TTL_SECONDS,
): Promise<string> {
  const base = projectUrl.replace(/\/$/, "");
  if (!rawUrl) return rawUrl;

  if (rawUrl.startsWith(STORAGE_REF_PREFIX)) {
    const ref = parseStorageObjectReference(rawUrl);
    if (!ref) return rawUrl;
    const signed = await createSignedUrl(supabase, ref.bucket, ref.objectPath, ttlSeconds);
    return signed || rawUrl;
  }

  if (!base || (!rawUrl.startsWith(base) && !rawUrl.startsWith("http"))) {
    return rawUrl;
  }

  let pathname: string;
  try {
    pathname = new URL(rawUrl).pathname;
  } catch {
    return rawUrl;
  }

  const parsed = parseSupabaseStorageObjectPath(pathname);
  if (!parsed || !shouldSignSupabaseStorageObject(parsed.bucket, parsed.objectPath)) {
    return rawUrl;
  }

  const signed = await createSignedUrl(supabase, parsed.bucket, parsed.objectPath, ttlSeconds);
  return signed || rawUrl;
}

/** URL fresca e de curta duração para a Meta buscar a imagem no envio WhatsApp. */
export async function resolveImageUrlForMetaDelivery(
  supabase: SupabaseClient,
  rawUrl: string,
  projectUrl: string,
): Promise<string> {
  const normalized = normalizeImageStorageReference(rawUrl);
  return signSupabaseStorageObjectUrlIfNeeded(
    supabase,
    normalized,
    projectUrl,
    META_WHATSAPP_IMAGE_TTL_SECONDS,
  );
}

async function downloadImageBytes(
  supabase: SupabaseClient,
  rawUrl: string,
  projectUrl: string,
): Promise<{ bytes: Uint8Array; mimeType: string; filename: string } | null> {
  const normalized = normalizeImageStorageReference(rawUrl);
  const ref = parseStorageObjectReference(normalized);
  if (ref) {
    const { data, error } = await supabase.storage.from(ref.bucket).download(ref.objectPath);
    if (!error && data) {
      const bytes = new Uint8Array(await data.arrayBuffer());
      const mimeType = inferImageMimeType(ref.objectPath, data.type);
      const filename = ref.objectPath.split("/").pop() || "tryon.png";
      return { bytes, mimeType, filename };
    }
  }

  const signedUrl = await resolveImageUrlForMetaDelivery(supabase, rawUrl, projectUrl);
  if (!signedUrl.startsWith("https://")) return null;

  const res = await fetch(signedUrl);
  if (!res.ok) return null;

  const bytes = new Uint8Array(await res.arrayBuffer());
  const mimeType = inferImageMimeType(signedUrl, res.headers.get("content-type"));
  const filename = signedUrl.split("/").pop()?.split("?")[0] || "tryon.png";
  return { bytes, mimeType, filename };
}

function inferImageMimeType(objectPath: string, headerMime?: string | null): string {
  const fromHeader = String(headerMime || "").split(";")[0].trim().toLowerCase();
  if (fromHeader.startsWith("image/")) return fromHeader;
  const lower = objectPath.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

/** Faz upload da imagem do provador para a Meta (evita falha ao buscar URL privada). */
export async function resolveMarketingImageMediaId(params: {
  supabase: SupabaseClient;
  rawUrl: string;
  projectUrl: string;
  phoneNumberId: string;
  accessToken: string;
}): Promise<string | null> {
  const payload = await downloadImageBytes(params.supabase, params.rawUrl, params.projectUrl);
  if (!payload) return null;
  return uploadWhatsappMedia(
    params.phoneNumberId,
    params.accessToken,
    payload.bytes,
    payload.mimeType,
    payload.filename,
  );
}
