import { fal } from "npm:@fal-ai/client";

export type TryOnProviderName = "fal" | "self_hosted";

export type TryOnCategory = "tops" | "bottoms" | "one-pieces";

export interface SubmitTryOnParams {
  provider: TryOnProviderName;
  providerApiKey?: string | null;
  resolveFallbackApiKey?: () => Promise<string | null>;
  fallbackToFal?: boolean;
  modelImageUrl: string;
  garmentImageUrl: string;
  category: TryOnCategory;
  sessionId?: string;
  publicId?: string;
  modelImageHash?: string | null;
}

export interface SubmitTryOnResult {
  requestId: string;
  providerStatus: string;
  usedProvider: TryOnProviderName;
  fallbackTriggered: boolean;
  fallbackReason?: string | null;
}

export interface TryOnStatusResult {
  providerStatus: string;
  dbStatus: "processing" | "completed" | "failed";
  output: string[] | null;
  error?: string | null;
}

const FAL_MODEL_ID = "fal-ai/fashn/tryon/v1.6";
const DEFAULT_SELF_HOSTED_SUBMIT_TIMEOUT_MS = 8000;
const DEFAULT_SELF_HOSTED_STATUS_TIMEOUT_MS = 8000;

export const SELF_HOSTED_ID_PREFIX = "sh__";
export const FAL_ID_PREFIX = "fal__";

function readEnv(name: string): string {
  try {
    return (Deno.env.get(name) || "").trim();
  } catch {
    return "";
  }
}

export function encodeProviderRequestId(provider: TryOnProviderName, rawRequestId: string): string {
  const id = String(rawRequestId || "").trim();
  if (!id) return id;
  if (id.startsWith(SELF_HOSTED_ID_PREFIX) || id.startsWith(FAL_ID_PREFIX)) {
    return id;
  }
  return provider === "self_hosted"
    ? `${SELF_HOSTED_ID_PREFIX}${id}`
    : `${FAL_ID_PREFIX}${id}`;
}

export function decodeProviderRequestId(
  requestId: string,
  fallbackProvider: TryOnProviderName,
): { provider: TryOnProviderName; rawRequestId: string } {
  const id = String(requestId || "").trim();
  if (id.startsWith(SELF_HOSTED_ID_PREFIX)) {
    return {
      provider: "self_hosted",
      rawRequestId: id.slice(SELF_HOSTED_ID_PREFIX.length),
    };
  }
  if (id.startsWith(FAL_ID_PREFIX)) {
    return {
      provider: "fal",
      rawRequestId: id.slice(FAL_ID_PREFIX.length),
    };
  }
  return {
    provider: fallbackProvider,
    rawRequestId: id,
  };
}

export function isFalFallbackEnabled(): boolean {
  const flag = readEnv("TRYON_FALLBACK_TO_FAL").toLowerCase();
  return flag !== "false" && flag !== "0" && flag !== "off";
}

function getTimeoutMs(envVar: string, defaultMs: number): number {
  const raw = Number(readEnv(envVar));
  if (!Number.isFinite(raw) || raw <= 0) return defaultMs;
  return Math.min(Math.max(Math.floor(raw), 1000), 60000);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if ((err as Error)?.name === "AbortError") {
      throw new Error(`Self-hosted try-on request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function getSelfHostedConfig() {
  const baseUrl = readEnv("SELF_HOSTED_TRYON_URL").replace(/\/$/, "");
  const authToken = readEnv("SELF_HOSTED_TRYON_TOKEN");

  if (!baseUrl) {
    throw new Error("SELF_HOSTED_TRYON_URL is not configured.");
  }

  return { baseUrl, authToken };
}

function getAuthHeaders(authToken: string): HeadersInit {
  return authToken
    ? {
        Authorization: `Bearer ${authToken}`,
      }
    : {};
}

export async function resolveFalApiKey(
  // deno-lint-ignore no-explicit-any
  supabaseClient: any,
  userId?: string | null,
): Promise<string | null> {
  try {
    const { data: globalApiConfig } = await supabaseClient
      .from("api_config")
      .select("key_value")
      .eq("key_name", "global_fal_api_key")
      .maybeSingle();

    if (globalApiConfig?.key_value) {
      return globalApiConfig.key_value;
    }

    if (userId) {
      const { data: userApiConfigs } = await supabaseClient
        .from("api_config")
        .select("key_value")
        .eq("user_id", userId)
        .in("key_name", ["fal_api_key", "fashn_api_key"])
        .maybeSingle();

      if (userApiConfigs?.key_value) {
        return userApiConfigs.key_value;
      }
    }
  } catch (err) {
    console.warn("⚠️ Failed to query api_config for FAL key:", err);
  }

  const envKey = readEnv("FAL_KEY") || readEnv("FAL_API_KEY");
  return envKey || null;
}

export function resolveTryOnProvider(): TryOnProviderName {
  const provider = readEnv("TRYON_PROVIDER").toLowerCase().replace(/-/g, "_");
  const selfHostedUrl = readEnv("SELF_HOSTED_TRYON_URL");

  // fal explícito sempre vence
  if (provider === "fal") return "fal";

  // self_hosted: TRYON_PROVIDER=self_hosted (ou self-hosted) OU SELF_HOSTED_TRYON_URL configurado
  if (provider === "self_hosted" || selfHostedUrl) return "self_hosted";

  return "fal";
}

export function inferTryOnCategory(collectionHandle?: string | null): TryOnCategory {
  const normalized = (collectionHandle || "").toLowerCase();

  if (
    normalized.includes("lower") ||
    normalized.includes("bottom") ||
    normalized.includes("pants") ||
    normalized.includes("short") ||
    normalized.includes("skirt")
  ) {
    return "bottoms";
  }

  if (
    normalized.includes("full") ||
    normalized.includes("dress") ||
    normalized.includes("one-piece") ||
    normalized.includes("onepiece") ||
    normalized.includes("jumpsuit")
  ) {
    return "one-pieces";
  }

  return "tops";
}

async function submitToFal(params: {
  providerApiKey: string;
  modelImageUrl: string;
  garmentImageUrl: string;
  category: TryOnCategory;
}): Promise<{ requestId: string; providerStatus: string }> {
  fal.config({
    credentials: params.providerApiKey,
  });

  const result = await fal.queue.submit(FAL_MODEL_ID, {
    input: {
      model_image: params.modelImageUrl,
      garment_image: params.garmentImageUrl,
      // Use the category resolved by the edge function (tops/bottoms/one-pieces).
      category: params.category,
      mode: "performance",
      garment_photo_type: "auto",
      moderation_level: "none",
      num_samples: 1,
      segmentation_free: true,
      output_format: "png",
    },
  });

  return {
    requestId: encodeProviderRequestId("fal", result.request_id),
    providerStatus: "IN_PROGRESS",
  };
}

export async function submitTryOnJob(params: SubmitTryOnParams): Promise<SubmitTryOnResult> {
  if (params.provider === "self_hosted") {
    try {
      const { baseUrl, authToken } = getSelfHostedConfig();
      const timeoutMs = getTimeoutMs(
        "SELF_HOSTED_SUBMIT_TIMEOUT_MS",
        DEFAULT_SELF_HOSTED_SUBMIT_TIMEOUT_MS,
      );
      const response = await fetchWithTimeout(
        `${baseUrl}/jobs`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(authToken),
          },
          body: JSON.stringify({
            person_image_url: params.modelImageUrl,
            garment_image_url: params.garmentImageUrl,
            category: params.category,
            session_id: params.sessionId,
            public_id: params.publicId,
            ...(params.modelImageHash ? { model_image_hash: params.modelImageHash } : {}),
          }),
        },
        timeoutMs,
      );

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `Failed to submit to self-hosted try-on (HTTP ${response.status}): ${errorText}`,
        );
      }

      const payload = await response.json();
      if (!payload?.job_id) {
        throw new Error("Self-hosted try-on did not return job_id.");
      }

      return {
        requestId: encodeProviderRequestId("self_hosted", payload.job_id),
        providerStatus: payload.status || "queued",
        usedProvider: "self_hosted",
        fallbackTriggered: false,
      };
    } catch (selfHostedError) {
      const reason =
        selfHostedError instanceof Error ? selfHostedError.message : String(selfHostedError);
      const allowFallback = params.fallbackToFal ?? isFalFallbackEnabled();

      if (!allowFallback) {
        throw selfHostedError;
      }

      const fallbackKey =
        params.providerApiKey ||
        (params.resolveFallbackApiKey ? await params.resolveFallbackApiKey() : null) ||
        readEnv("FAL_KEY") ||
        readEnv("FAL_API_KEY") ||
        null;

      if (!fallbackKey) {
        console.error(
          "❌ Self-hosted try-on failed and no FAL API key is available for fallback:",
          reason,
        );
        throw selfHostedError;
      }

      console.warn(
        `⚠️ Self-hosted try-on submission failed (${reason}). Falling back to fal.ai.`,
      );

      const falRes = await submitToFal({
        providerApiKey: fallbackKey,
        modelImageUrl: params.modelImageUrl,
        garmentImageUrl: params.garmentImageUrl,
        category: params.category,
      });

      return {
        requestId: falRes.requestId,
        providerStatus: falRes.providerStatus,
        usedProvider: "fal",
        fallbackTriggered: true,
        fallbackReason: reason,
      };
    }
  }

  const falKey = params.providerApiKey || readEnv("FAL_KEY") || readEnv("FAL_API_KEY") || null;
  if (!falKey) {
    throw new Error(
      "FAL API key not configured. Please configure your API key in the dashboard settings.",
    );
  }

  const falRes = await submitToFal({
    providerApiKey: falKey,
    modelImageUrl: params.modelImageUrl,
    garmentImageUrl: params.garmentImageUrl,
    category: params.category,
  });

  return {
    requestId: falRes.requestId,
    providerStatus: falRes.providerStatus,
    usedProvider: "fal",
    fallbackTriggered: false,
  };
}

export async function getTryOnStatus(params: {
  provider: TryOnProviderName;
  requestId: string;
  providerApiKey?: string | null;
}): Promise<TryOnStatusResult> {
  const { provider: resolvedProvider, rawRequestId } = decodeProviderRequestId(
    params.requestId,
    params.provider,
  );

  if (resolvedProvider === "self_hosted") {
    const { baseUrl, authToken } = getSelfHostedConfig();
    const timeoutMs = getTimeoutMs(
      "SELF_HOSTED_STATUS_TIMEOUT_MS",
      DEFAULT_SELF_HOSTED_STATUS_TIMEOUT_MS,
    );
    const response = await fetchWithTimeout(
      `${baseUrl}/jobs/${encodeURIComponent(rawRequestId)}`,
      {
        headers: {
          ...getAuthHeaders(authToken),
        },
      },
      timeoutMs,
    );

    if (response.status === 404) {
      return {
        providerStatus: "NOT_FOUND",
        dbStatus: "failed",
        output: null,
        error: "Prediction not found - may have expired",
      };
    }

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Self-hosted status check failed (HTTP ${response.status}): ${errorText}`);
    }

    const payload = await response.json();
    const status = String(payload?.status || "processing").toLowerCase();

    if (status === "completed") {
      return {
        providerStatus: "COMPLETED",
        dbStatus: "completed",
        output: payload?.result_url ? [payload.result_url] : null,
      };
    }

    if (status === "failed") {
      return {
        providerStatus: "FAILED",
        dbStatus: "failed",
        output: null,
        error: payload?.error || "Self-hosted try-on job failed",
      };
    }

    return {
      providerStatus: status === "queued" ? "QUEUED" : "IN_PROGRESS",
      dbStatus: "processing",
      output: null,
    };
  }

  const falKey = params.providerApiKey || readEnv("FAL_KEY") || readEnv("FAL_API_KEY") || null;
  if (!falKey) {
    throw new Error("FAL API key not configured");
  }

  fal.config({
    credentials: falKey,
  });

  const statusResult = await fal.queue.status(FAL_MODEL_ID, {
    requestId: rawRequestId,
    logs: true,
  });

  if (statusResult.status === "COMPLETED") {
    const result = await fal.queue.result(FAL_MODEL_ID, {
      requestId: rawRequestId,
    });
    const imageUrl =
      result.data?.image?.url ||
      result.data?.images?.[0]?.url ||
      null;

    return {
      providerStatus: statusResult.status,
      dbStatus: imageUrl ? "completed" : "processing",
      output: imageUrl ? [imageUrl] : null,
    };
  }

  if (statusResult.status === "FAILED") {
    return {
      providerStatus: statusResult.status,
      dbStatus: "failed",
      output: null,
      error: "Fal.ai/FASHN processing failed",
    };
  }

  return {
    providerStatus: statusResult.status,
    dbStatus: "processing",
    output: null,
  };
}
