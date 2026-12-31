import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  getTryOnStatus,
  inferTryOnCategory,
  resolveTryOnProvider,
  submitTryOnJob,
  type TryOnCategory,
} from "./tryon-provider.ts";

const TRYON_REMOTE_IMAGE_MAX_DIMENSION = 1024;

function optimizeTryOnInputUrl(rawUrl: string): string {
  if (!rawUrl || rawUrl.startsWith("data:") || rawUrl.startsWith("blob:")) return rawUrl;
  try {
    const url = new URL(rawUrl);
    const marker = "/storage/v1/object/public/";
    if (url.pathname.includes(marker)) {
      const publicPath = url.pathname.split(marker)[1];
      if (publicPath) {
        const optimized = new URL(`/storage/v1/render/image/public/${publicPath}`, url.origin);
        optimized.searchParams.set("width", String(TRYON_REMOTE_IMAGE_MAX_DIMENSION));
        optimized.searchParams.set("quality", "75");
        return optimized.toString();
      }
    }
    if (url.hostname.includes("shopify.com")) {
      const w = Number(url.searchParams.get("width") || "0");
      if (!w || w > TRYON_REMOTE_IMAGE_MAX_DIMENSION) {
        url.searchParams.set("width", String(TRYON_REMOTE_IMAGE_MAX_DIMENSION));
      }
      return url.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

async function resolveShopUserId(supabase: SupabaseClient, shopDomain: string): Promise<string | null> {
  const domain = String(shopDomain || "").trim().toLowerCase();
  if (!domain) return null;
  const { data } = await supabase
    .from("shopify_shops")
    .select("user_id")
    .eq("shop_domain", domain)
    .maybeSingle();
  return data?.user_id ? String(data.user_id) : null;
}

async function resolveFalApiKey(supabase: SupabaseClient, userId: string | null): Promise<string | null> {
  const { data: globalApiConfig } = await supabase
    .from("api_config")
    .select("key_value")
    .eq("key_name", "global_fal_api_key")
    .maybeSingle();
  if (globalApiConfig?.key_value) return String(globalApiConfig.key_value);

  if (userId) {
    const { data: userApiConfigs } = await supabase
      .from("api_config")
      .select("key_value")
      .eq("user_id", userId)
      .in("key_name", ["fal_api_key", "fashn_api_key"])
      .maybeSingle();
    if (userApiConfigs?.key_value) return String(userApiConfigs.key_value);
  }
  return null;
}

export async function resolveWidgetPublicId(
  supabase: SupabaseClient,
  shopDomain: string,
): Promise<string | null> {
  const { data } = await supabase
    .from("widget_keys")
    .select("public_id")
    .eq("shop_domain", shopDomain)
    .eq("status", "active")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (data?.public_id) return String(data.public_id);

  const { data: legacy } = await supabase
    .from("widget_keys")
    .select("public_id")
    .eq("domain", shopDomain)
    .eq("status", "active")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return legacy?.public_id ? String(legacy.public_id) : null;
}

/**
 * Incrementa uso de imagens do provador PDP (não usar para campanhas WhatsApp).
 */
export async function incrementShopTryonUsage(supabase: SupabaseClient, shopDomain: string): Promise<void> {
  const { data: shop } = await supabase
    .from("shopify_shops")
    .select("images_used_month")
    .eq("shop_domain", shopDomain)
    .maybeSingle();
  if (!shop) return;
  await supabase
    .from("shopify_shops")
    .update({
      images_used_month: Number(shop.images_used_month || 0) + 1,
      updated_at: new Date().toISOString(),
    })
    .eq("shop_domain", shopDomain);
}

export async function startCampaignTryOnJob(params: {
  supabase: SupabaseClient;
  shopDomain: string;
  publicId: string;
  modelImageUrl: string;
  garmentImageUrl: string;
  collectionHandle?: string | null;
}): Promise<{ jobId: string }> {
  const provider = resolveTryOnProvider();
  const shopUserId = await resolveShopUserId(params.supabase, params.shopDomain);
  const falApiKey = provider === "fal" ? await resolveFalApiKey(params.supabase, shopUserId) : null;
  if (provider === "fal" && !falApiKey) {
    throw new Error("FAL API key not configured");
  }

  const category: TryOnCategory = inferTryOnCategory(params.collectionHandle || null);
  const result = await submitTryOnJob({
    provider,
    providerApiKey: falApiKey,
    modelImageUrl: optimizeTryOnInputUrl(params.modelImageUrl),
    garmentImageUrl: optimizeTryOnInputUrl(params.garmentImageUrl),
    category,
    publicId: params.publicId,
  });

  return { jobId: result.requestId };
}

export async function pollCampaignTryOnJob(params: {
  supabase: SupabaseClient;
  jobId: string;
  shopDomain?: string | null;
}): Promise<{ status: "processing" | "completed" | "failed"; imageUrl?: string; error?: string }> {
  try {
    const provider = resolveTryOnProvider();
    const shopUserId = params.shopDomain
      ? await resolveShopUserId(params.supabase, params.shopDomain)
      : null;
    const falApiKey = provider === "fal" ? await resolveFalApiKey(params.supabase, shopUserId) : null;

    const status = await getTryOnStatus({
      provider,
      requestId: params.jobId,
      providerApiKey: falApiKey,
    });

    if (status.dbStatus === "completed" && status.output?.[0]) {
      return { status: "completed", imageUrl: status.output[0] };
    }
    if (status.dbStatus === "failed") {
      return { status: "failed", error: status.error || "generation_failed" };
    }
    return { status: "processing" };
  } catch (err) {
    return {
      status: "failed",
      error: err instanceof Error ? err.message : "generation_poll_failed",
    };
  }
}

function countTemplateVariables(text: string): number {
  const matches = String(text || "").match(/\{\{(\d+)\}\}/g) || [];
  if (!matches.length) return 0;
  const indices = matches.map((token) => Number(token.replace(/\D/g, "")));
  return Math.max(...indices);
}

function textParameters(values: string[], count: number): Array<{ type: "text"; text: string }> {
  const parameters: Array<{ type: "text"; text: string }> = [];
  for (let i = 0; i < count; i++) {
    parameters.push({ type: "text", text: String(values[i] || "—").slice(0, 120) });
  }
  return parameters;
}

export function buildMarketingTemplateComponents(params: {
  templateComponents?: unknown[] | null;
  imageUrl?: string;
  imageMediaId?: string;
  productTitle: string;
  shopName?: string;
  /** URL assinada de opt-out (requer botão dinâmico no template Meta). */
  optOutUrl?: string | null;
  optOutButtonIndex?: number;
}): unknown[] {
  const bodyTexts = [
    params.productTitle,
    params.shopName || "nossa loja",
    params.productTitle,
  ];
  const imageHeader = params.imageMediaId
    ? { id: params.imageMediaId }
    : params.imageUrl
    ? { link: params.imageUrl }
    : null;
  const defs = Array.isArray(params.templateComponents) ? params.templateComponents : [];
  const built: unknown[] = [];

  for (const def of defs) {
    const row = def as Record<string, unknown>;
    const type = String(row.type || "").toUpperCase();

    if (type === "HEADER") {
      const format = String(row.format || "").toUpperCase();
      if (format === "IMAGE" && imageHeader) {
        built.push({
          type: "header",
          parameters: [{ type: "image", image: imageHeader }],
        });
        continue;
      }
      const headerVars = countTemplateVariables(String(row.text || ""));
      if (format === "TEXT" && headerVars > 0) {
        built.push({
          type: "header",
          parameters: textParameters(bodyTexts, headerVars),
        });
      }
      continue;
    }

    if (type === "BODY") {
      const bodyVars = countTemplateVariables(String(row.text || ""));
      if (bodyVars > 0) {
        built.push({
          type: "body",
          parameters: textParameters(bodyTexts, bodyVars),
        });
      }
      continue;
    }

    if (
      type === "BUTTONS" &&
      params.optOutUrl &&
      params.optOutButtonIndex != null &&
      Number.isFinite(params.optOutButtonIndex)
    ) {
      const buttons = row.buttons as Array<Record<string, unknown>> | undefined;
      const button = buttons?.[params.optOutButtonIndex];
      const buttonUrl = String(button?.url || "");
      if (button && buttonUrl.includes("{{")) {
        built.push({
          type: "button",
          sub_type: "url",
          index: String(params.optOutButtonIndex),
          parameters: [{ type: "text", text: params.optOutUrl.slice(0, 2000) }],
        });
      }
    }
  }

  if (!built.length && imageHeader) {
    built.push({
      type: "header",
      parameters: [{ type: "image", image: imageHeader }],
    });
    built.push({
      type: "body",
      parameters: textParameters(bodyTexts, 2),
    });
  }

  return built;
}
