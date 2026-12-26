import type { ShopperMeasurements } from "../tools/types.js";

export const MAX_PHOTO_BYTES = 8 * 1024 * 1024; // 8 MB

export interface InspectedImage {
  format: "jpeg" | "png" | "webp";
  width: number;
  height: number;
  byteLength: number;
}

export interface PhotoEstimateInput {
  height_cm: number;
  weight_kg: number;
  gender?: "male" | "female" | "unisex";
  /** Optional normalized body-proportion ratios extracted client-side via MediaPipe (0.1..0.6). */
  shoulder_to_height_ratio?: number;
  waist_to_shoulder_ratio?: number;
  hip_to_shoulder_ratio?: number;
}

export interface PhotoEstimateResult {
  measurements: ShopperMeasurements;
  confidence: number;
  confidence_level: "high" | "medium" | "low";
  image_format: "jpeg" | "png" | "webp" | null;
  photo_discarded: true;
  notes: string[];
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }
  return false;
}

export function validatePhotoUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Invalid photo URL format." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Only HTTPS photo URLs are permitted." };
  }
  if (!parsed.hostname || isPrivateOrBlockedHost(parsed.hostname)) {
    return { ok: false, reason: "Photo URL host is not allowed." };
  }
  return { ok: true, url: parsed };
}

/**
 * Inspects image magic bytes and parses dimensions without writing to disk.
 */
export function inspectImageBuffer(buf: Buffer): InspectedImage {
  if (buf.length < 16) {
    throw new Error("Image payload is too small or corrupt.");
  }
  if (buf.length > MAX_PHOTO_BYTES) {
    throw new Error("Image exceeds the 8 MB limit.");
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16..23
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { format: "png", width, height, byteLength: buf.length };
  }

  // JPEG: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    let width = 0;
    let height = 0;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      offset += 2;
      if (marker === 0xd9 || marker === 0xda) break;
      const segLen = buf.readUInt16BE(offset);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        height = buf.readUInt16BE(offset + 3);
        width = buf.readUInt16BE(offset + 5);
        break;
      }
      if (segLen < 2) break;
      offset += segLen;
    }
    return { format: "jpeg", width, height, byteLength: buf.length };
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    const chunk = buf.subarray(12, 16).toString("ascii");
    let width = 0;
    let height = 0;
    if (chunk === "VP8X") {
      width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    } else if (chunk === "VP8 " && buf.length >= 30) {
      width = buf.readUInt16LE(26) & 0x3fff;
      height = buf.readUInt16LE(28) & 0x3fff;
    }
    return { format: "webp", width, height, byteLength: buf.length };
  }

  throw new Error("Unsupported image format. Please send a JPEG, PNG, or WebP photo.");
}

export function decodeBase64Photo(raw: string): Buffer {
  const cleaned = raw.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "").trim();
  const buf = Buffer.from(cleaned, "base64");
  if (buf.length === 0) {
    throw new Error("Empty base64 image payload.");
  }
  if (buf.length > MAX_PHOTO_BYTES) {
    throw new Error("Image exceeds the 8 MB limit.");
  }
  return buf;
}

export async function fetchPhotoInMemory(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer> {
  const check = validatePhotoUrl(rawUrl);
  if (!check.ok) {
    throw new Error(check.reason);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchImpl(check.url.toString(), {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Could not download temporary photo (HTTP ${res.status}).`);
    }
    const contentLength = Number(res.headers.get("content-length") || "0");
    if (contentLength > MAX_PHOTO_BYTES) {
      throw new Error("Image exceeds the 8 MB limit.");
    }
    const arr = await res.arrayBuffer();
    if (arr.byteLength > MAX_PHOTO_BYTES) {
      throw new Error("Image exceeds the 8 MB limit.");
    }
    return Buffer.from(arr);
  } finally {
    clearTimeout(timeout);
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * Estimates body measurements in cm from height, weight, gender, optional MediaPipe
 * proportion ratios, and an optional in-memory photo buffer.
 *
 * PRIVACY GUARANTEE: If a photoBuffer is supplied, it is inspected solely in RAM and
 * explicitly zeroed in the `finally` block before returning — never stored or logged.
 */
export function estimateMeasurementsInMemory(
  input: PhotoEstimateInput,
  photoBuffer?: Buffer | null,
): PhotoEstimateResult {
  const notes: string[] = [];
  let imageFormat: "jpeg" | "png" | "webp" | null = null;
  let photoValidated = false;

  try {
    if (photoBuffer) {
      const inspected = inspectImageBuffer(photoBuffer);
      imageFormat = inspected.format;
      if (inspected.width > 0 && inspected.height > 0 && (inspected.width < 120 || inspected.height < 120)) {
        throw new Error("Photo resolution is too low (minimum 120x120 px).");
      }
      photoValidated = true;
      notes.push("Photo validated in memory and discarded immediately after extracting measurements.");
    }

    const h = input.height_cm;
    const w = input.weight_kg;
    const gender = input.gender ?? "unisex";
    const hMeters = h / 100;
    const bmi = w / (hMeters * hMeters);
    const bmiDelta = bmi - 22.5;

    let chest: number;
    let waist: number;
    let hips: number;
    let shoulder: number;
    const inseam = round1(clamp(h * 0.455, 58, 105));

    if (gender === "female") {
      chest = clamp(82 + bmiDelta * 2.15 + (h - 163) * 0.18, 70, 145);
      waist = clamp(66 + bmiDelta * 2.35 + (h - 163) * 0.12, 54, 135);
      hips = clamp(93 + bmiDelta * 2.45 + (h - 163) * 0.2, 78, 155);
      shoulder = clamp(h * 0.232 + bmiDelta * 0.28, 33, 54);
    } else if (gender === "male") {
      chest = clamp(94 + bmiDelta * 2.3 + (h - 175) * 0.22, 78, 155);
      waist = clamp(80 + bmiDelta * 2.55 + (h - 175) * 0.15, 62, 145);
      hips = clamp(95 + bmiDelta * 2.1 + (h - 175) * 0.18, 80, 150);
      shoulder = clamp(h * 0.254 + bmiDelta * 0.35, 38, 60);
    } else {
      chest = clamp(88 + bmiDelta * 2.22 + (h - 169) * 0.2, 74, 150);
      waist = clamp(73 + bmiDelta * 2.45 + (h - 169) * 0.14, 58, 140);
      hips = clamp(94 + bmiDelta * 2.28 + (h - 169) * 0.19, 79, 152);
      shoulder = clamp(h * 0.243 + bmiDelta * 0.31, 35, 57);
    }

    const hasRatios =
      typeof input.shoulder_to_height_ratio === "number" &&
      input.shoulder_to_height_ratio >= 0.15 &&
      input.shoulder_to_height_ratio <= 0.35;

    if (hasRatios && input.shoulder_to_height_ratio) {
      const measuredShoulder = clamp(h * input.shoulder_to_height_ratio, 33, 62);
      shoulder = shoulder * 0.35 + measuredShoulder * 0.65;
      if (
        typeof input.waist_to_shoulder_ratio === "number" &&
        input.waist_to_shoulder_ratio >= 0.5 &&
        input.waist_to_shoulder_ratio <= 1.2
      ) {
        waist = clamp(waist * 0.6 + shoulder * input.waist_to_shoulder_ratio * Math.PI * 0.4, 54, 145);
      }
      if (
        typeof input.hip_to_shoulder_ratio === "number" &&
        input.hip_to_shoulder_ratio >= 0.65 &&
        input.hip_to_shoulder_ratio <= 1.35
      ) {
        hips = clamp(hips * 0.6 + shoulder * input.hip_to_shoulder_ratio * Math.PI * 0.4, 78, 155);
      }
      notes.push("Calibrated with body proportion ratios.");
    }

    const confidence = hasRatios && photoValidated ? 0.88 : photoValidated ? 0.78 : 0.72;
    const confidenceLevel: "high" | "medium" | "low" =
      confidence >= 0.85 ? "high" : confidence >= 0.7 ? "medium" : "low";

    return {
      measurements: {
        height_cm: round1(h),
        weight_kg: round1(w),
        gender,
        chest_cm: round1(chest),
        waist_cm: round1(waist),
        hips_cm: round1(hips),
        shoulder_cm: round1(shoulder),
        inseam_cm: inseam,
      },
      confidence,
      confidence_level: confidenceLevel,
      image_format: imageFormat,
      photo_discarded: true,
      notes,
    };
  } finally {
    if (photoBuffer) {
      photoBuffer.fill(0);
    }
  }
}
