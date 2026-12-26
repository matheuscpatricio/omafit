import { z } from "zod";
import { computeSizeRecommendation } from "../tools/sizingEngine.js";
import type {
  McpAuthContext,
  McpDataAdapter,
  McpToolDefinition,
  McpToolResult,
} from "../tools/types.js";
import { createMeasureToken, DEFAULT_MEASURE_TOKEN_TTL_SECONDS } from "./captureToken.js";
import {
  decodeBase64Photo,
  estimateMeasurementsInMemory,
  fetchPhotoInMemory,
} from "./photoEstimator.js";

const FitPreferenceSchema = z.enum(["tight", "regular", "loose"]);
const GarmentCategorySchema = z.enum(["tops", "bottoms", "dresses", "outerwear", "footwear"]);
const GenderSchema = z.enum(["male", "female", "unisex"]);
const UnitSchema = z.enum(["cm", "in"]);

const MeasurementValueSchema = z.union([
  z.number().positive().max(400),
  z.string().min(1).max(40),
  z.object({
    min: z.number().positive().max(400),
    max: z.number().positive().max(400),
  }),
]);

const SizeChartRowSchema = z.object({
  size: z.string().trim().min(1).max(24),
  chest: MeasurementValueSchema.optional(),
  waist: MeasurementValueSchema.optional(),
  hips: MeasurementValueSchema.optional(),
  shoulder: MeasurementValueSchema.optional(),
  inseam: MeasurementValueSchema.optional(),
  foot_length: MeasurementValueSchema.optional(),
  height: MeasurementValueSchema.optional(),
  weight: MeasurementValueSchema.optional(),
});

export const EstimateMeasurementsFromPhotoInputSchema = z
  .object({
    height_cm: z.number().min(120).max(230).optional().describe("User height in centimeters (120–230)."),
    weight_kg: z.number().min(30).max(250).optional().describe("User weight in kilograms (30–250)."),
    gender: GenderSchema.optional().describe("Preferred garment sizing section: male, female, or unisex."),
    fit_preference: FitPreferenceSchema.optional().describe("Default fit preference: tight, regular, or loose."),
    photo_url: z
      .string()
      .url()
      .max(2048)
      .optional()
      .describe("Optional temporary HTTPS photo URL provided by the chat client. Processed in RAM and immediately discarded."),
    photo_base64: z
      .string()
      .max(12_000_000)
      .optional()
      .describe("Optional base64-encoded JPEG/PNG/WebP photo. Processed in RAM and immediately discarded."),
    garment_category: GarmentCategorySchema.optional().describe(
      "Optional garment category to immediately compute a size recommendation after saving measurements.",
    ),
    store_domain: z.string().trim().min(3).max(200).optional().describe("Optional merchant store domain."),
    product_handle: z.string().trim().min(1).max(200).optional(),
    collection_handle: z.string().trim().min(1).max(200).optional(),
    size_chart: z.array(SizeChartRowSchema).min(1).max(40).optional(),
    unit: UnitSchema.optional(),
  })
  .strict();

export type EstimateMeasurementsFromPhotoInput = z.infer<
  typeof EstimateMeasurementsFromPhotoInputSchema
>;

export interface PhotoToolOptions {
  baseUrl: string;
  tokenSecret: string;
  tokenTtlSeconds?: number;
  fetchImpl?: typeof fetch;
}

function okResult(summary: string, data: Record<string, unknown>): McpToolResult {
  return {
    content: [{ type: "text", text: summary }],
    structuredContent: data,
  };
}

function errorResult(code: string, message: string): McpToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { error: code, message },
  };
}

export function createEstimateMeasurementsFromPhotoTool(
  adapter: McpDataAdapter,
  options: PhotoToolOptions,
): McpToolDefinition<EstimateMeasurementsFromPhotoInput> {
  return {
    name: "estimate_measurements_from_photo",
    title: "Estimate Measurements From Photo",
    description:
      "Estimates and saves the shopper's body measurements in cm from a temporary photo (discarded immediately in memory — never stored). When the chat client cannot pass image bytes/URLs, returns a secure one-time 10-minute link (/measure/:token) for 1-click capture on Omafit.",
    inputSchema: EstimateMeasurementsFromPhotoInputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    handler: async (input: EstimateMeasurementsFromPhotoInput, auth: McpAuthContext): Promise<McpToolResult> => {
      const consentOk = await adapter.hasActiveAgenticConsent(auth.shopperId);
      if (!consentOk) {
        await adapter.logAgentAccess?.({
          shopperId: auth.shopperId,
          toolName: "estimate_measurements_from_photo",
          clientId: auth.clientId,
          status: "consent_revoked",
        });
        return errorResult(
          "consent_required",
          "O compartilhamento de medidas com agentes (agentic_measurements_share) foi revogado. Reautorize o conector Omafit para continuar.",
        );
      }

      const hasPhotoInput = Boolean(input.photo_url || input.photo_base64);
      const hasHeightWeight =
        typeof input.height_cm === "number" && typeof input.weight_kg === "number";

      // Layer 2: Universal fallback when client doesn't pass photo or height/weight is missing
      if (!hasPhotoInput || !hasHeightWeight) {
        const origin = options.baseUrl.replace(/\/+$/, "");
        const ttlSeconds = options.tokenTtlSeconds ?? DEFAULT_MEASURE_TOKEN_TTL_SECONDS;
        const minted = createMeasureToken(
          {
            shopperId: auth.shopperId,
            clientId: auth.clientId || "mcp_client",
            storeDomain: input.store_domain,
            garmentCategory: input.garment_category,
            ttlSeconds,
          },
          options.tokenSecret,
        );
        const captureUrl = `${origin}/measure/${minted.token}`;

        await adapter.logAgentAccess?.({
          shopperId: auth.shopperId,
          toolName: "estimate_measurements_from_photo",
          clientId: auth.clientId,
          status: "ok",
          metadata: { mode: "capture_link_fallback", ttl_seconds: ttlSeconds },
        });

        return okResult(
          `Envie sua foto e altura/peso pelo link seguro da Omafit (uso único, válido por 10 minutos): ${captureUrl}. A foto é processada em memória e descartada imediatamente — salvamos apenas suas medidas em cm. Se preferir não enviar foto, você também pode informar sua altura e peso aqui no chat.`,
          {
            mode: "capture_link",
            capture_url: captureUrl,
            expires_at: minted.expiresAt,
            photo_retention: "immediate_discard",
            manual_alternative_available: true,
          },
        );
      }

      // Layer 1: Process temporary photo strictly in memory and discard immediately
      let photoBuffer: Buffer | null = null;
      try {
        photoBuffer = input.photo_base64
          ? decodeBase64Photo(input.photo_base64)
          : await fetchPhotoInMemory(input.photo_url!, options.fetchImpl);

        const estimated = estimateMeasurementsInMemory(
          {
            height_cm: input.height_cm!,
            weight_kg: input.weight_kg!,
            gender: input.gender,
          },
          photoBuffer,
        );

        const updatedProfile = await adapter.updateMeasurements(auth.shopperId, {
          ...estimated.measurements,
          ...(input.fit_preference ? { fit_preference: input.fit_preference } : {}),
        });

        let recommendation = null;
        if (input.garment_category && (input.store_domain || input.size_chart)) {
          let rows = input.size_chart ?? null;
          let unit = input.unit ?? "cm";
          let source: "omafit_store" | "external_size_chart" = "external_size_chart";

          if (input.store_domain) {
            const storeChart = await adapter.lookupStoreSizeChart({
              storeDomain: input.store_domain,
              productHandle: input.product_handle,
              collectionHandle: input.collection_handle,
              gender: updatedProfile.measurements.gender,
            });
            if (storeChart) {
              rows = storeChart.rows;
              unit = storeChart.unit;
              source = "omafit_store";
            }
          }

          if (rows && rows.length > 0) {
            recommendation = computeSizeRecommendation({
              measurements: updatedProfile.measurements,
              fitPreference: updatedProfile.fit_preference,
              fitBiasCm: updatedProfile.fit_bias_cm,
              garmentCategory: input.garment_category,
              rows,
              unit,
              source,
              storeDomain: input.store_domain ?? null,
            });
          }
        }

        await adapter.logAgentAccess?.({
          shopperId: auth.shopperId,
          toolName: "estimate_measurements_from_photo",
          clientId: auth.clientId,
          status: "ok",
          metadata: {
            mode: "in_memory_photo",
            photo_discarded: true,
            confidence_level: estimated.confidence_level,
            recommended_size: recommendation?.recommended_size ?? null,
          },
        });

        const summary = recommendation
          ? `Medidas calculadas e salvas (foto descartada imediatamente). Tamanho recomendado: ${recommendation.recommended_size} (confiança ${Math.round(recommendation.confidence * 100)}%).`
          : `Medidas estimadas e salvas com sucesso (peito ${updatedProfile.measurements.chest_cm} cm, cintura ${updatedProfile.measurements.waist_cm} cm, quadril ${updatedProfile.measurements.hips_cm} cm). A foto foi descartada imediatamente em memória.`;

        return okResult(summary, {
          mode: "in_memory_photo",
          photo_discarded: true,
          confidence: estimated.confidence,
          confidence_level: estimated.confidence_level,
          measurements: updatedProfile.measurements,
          ...(recommendation ? { recommendation } : {}),
        });
      } catch (err) {
        if (photoBuffer) photoBuffer.fill(0);
        const msg = err instanceof Error ? err.message : "Failed to process photo.";
        await adapter.logAgentAccess?.({
          shopperId: auth.shopperId,
          toolName: "estimate_measurements_from_photo",
          clientId: auth.clientId,
          status: "error",
          metadata: { reason: msg },
        });
        return errorResult("photo_processing_failed", msg);
      }
    },
  };
}
