import { z } from "zod";
import { applyFitFeedbackBias, computeSizeRecommendation } from "./sizingEngine.ts";
import type {
  FitFeedbackResult,
  FitProfile,
  McpAuthContext,
  McpDataAdapter,
  McpToolDefinition,
  McpToolRegistrar,
  McpToolResult,
} from "./types.ts";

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
  size: z.string().trim().min(1).max(24).describe("Size label as shown on the store (e.g. XS, S, M, L, XL, 38, 40)."),
  chest: MeasurementValueSchema.optional().describe("Chest circumference (number, range object, or string like '96-102')."),
  waist: MeasurementValueSchema.optional().describe("Waist circumference."),
  hips: MeasurementValueSchema.optional().describe("Hips circumference."),
  shoulder: MeasurementValueSchema.optional().describe("Shoulder width."),
  inseam: MeasurementValueSchema.optional().describe("Inseam length."),
  foot_length: MeasurementValueSchema.optional().describe("Foot length."),
  height: MeasurementValueSchema.optional().describe("Recommended height."),
  weight: MeasurementValueSchema.optional().describe("Recommended weight in kg."),
});

export const GetMyFitProfileInputSchema = z.object({}).strict();

export const RecommendSizeForProductInputSchema = z
  .object({
    garment_category: GarmentCategorySchema.describe(
      "Product category: tops, bottoms, dresses, outerwear, or footwear.",
    ),
    store_domain: z
      .string()
      .trim()
      .min(3)
      .max(200)
      .optional()
      .describe("Merchant store domain (e.g. mystore.com). If it is an Omafit partner store, its size chart is loaded automatically."),
    product_handle: z.string().trim().min(1).max(200).optional().describe("Optional product slug/handle for store-specific chart lookup."),
    collection_handle: z.string().trim().min(1).max(200).optional().describe("Optional collection slug/handle for store-specific chart lookup."),
    size_chart: z
      .array(SizeChartRowSchema)
      .min(1)
      .max(40)
      .optional()
      .describe("Size chart rows extracted from ANY store's product page when the store is not on Omafit."),
    unit: UnitSchema.default("cm").describe("Measurement unit used in size_chart ('cm' or 'in'). Defaults to 'cm'."),
    fit_preference_override: FitPreferenceSchema.optional().describe(
      "Optional per-item fit override ('tight', 'regular', 'loose') without changing the saved default.",
    ),
  })
  .strict();

export const UpdateMyMeasurementsInputSchema = z
  .object({
    height_cm: z.number().min(80).max(250).optional().describe("Height in centimeters (80–250)."),
    weight_kg: z.number().min(20).max(300).optional().describe("Weight in kilograms (20–300)."),
    chest_cm: z.number().min(50).max(200).optional().describe("Chest circumference in cm (50–200)."),
    waist_cm: z.number().min(40).max(200).optional().describe("Waist circumference in cm (40–200)."),
    hips_cm: z.number().min(50).max(220).optional().describe("Hips circumference in cm (50–220)."),
    shoulder_cm: z.number().min(25).max(80).optional().describe("Shoulder width in cm (25–80)."),
    inseam_cm: z.number().min(40).max(120).optional().describe("Inseam length in cm (40–120)."),
    foot_length_cm: z.number().min(15).max(40).optional().describe("Foot length in cm (15–40)."),
    gender: GenderSchema.optional().describe("Preferred garment sizing section: male, female, or unisex."),
    fit_preference: FitPreferenceSchema.optional().describe("Default fit preference: tight, regular, or loose."),
  })
  .strict()
  .refine((val) => Object.keys(val).length > 0, {
    message: "Provide at least one measurement or fit_preference field to update.",
  });

export const SubmitFitFeedbackInputSchema = z
  .object({
    garment_category: GarmentCategorySchema.describe("Category of the garment tried or purchased."),
    size_tried: z.string().trim().min(1).max(24).describe("Size label tried (e.g. M, 40)."),
    outcome: z.enum(["too_small", "perfect", "too_large"]).describe("How the garment fit the user."),
    store_domain: z.string().trim().min(3).max(200).optional().describe("Optional store domain."),
    product_name: z.string().trim().min(1).max(200).optional().describe("Optional garment name."),
    notes: z.string().trim().max(300).optional().describe("Optional short note (no PII)."),
  })
  .strict();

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

function sanitizeFitProfile(profile: FitProfile): Record<string, unknown> {
  return {
    has_measurements: profile.has_measurements,
    measurements: {
      height_cm: profile.measurements.height_cm ?? null,
      weight_kg: profile.measurements.weight_kg ?? null,
      chest_cm: profile.measurements.chest_cm ?? null,
      waist_cm: profile.measurements.waist_cm ?? null,
      hips_cm: profile.measurements.hips_cm ?? null,
      shoulder_cm: profile.measurements.shoulder_cm ?? null,
      inseam_cm: profile.measurements.inseam_cm ?? null,
      foot_length_cm: profile.measurements.foot_length_cm ?? null,
      gender: profile.measurements.gender ?? null,
    },
    fit_preference: profile.fit_preference,
    fit_bias_cm: profile.fit_bias_cm,
    updated_at: profile.updated_at,
  };
}

async function assertConsent(
  adapter: McpDataAdapter,
  auth: McpAuthContext,
  toolName: string,
): Promise<McpToolResult | null> {
  const granted = await adapter.hasActiveAgenticConsent(auth.shopperId);
  if (!granted) {
    await adapter.logAgentAccess?.({
      shopperId: auth.shopperId,
      toolName,
      clientId: auth.clientId,
      status: "consent_revoked",
    });
    return errorResult(
      "consent_revoked",
      "Your Omafit agentic measurement sharing consent is revoked or inactive. Re-authorize Omafit to allow your assistant to access your fit profile.",
    );
  }
  return null;
}

export function createOmafitTools(adapter: McpDataAdapter): McpToolDefinition<any>[] {
  const getMyFitProfile: McpToolDefinition<z.infer<typeof GetMyFitProfileInputSchema>> = {
    name: "get_my_fit_profile",
    title: "Get My Omafit Fit Profile",
    description:
      "Read the authenticated shopper's saved body measurements and fit preference from Omafit. Never returns photos, email, phone, or other PII.",
    inputSchema: GetMyFitProfileInputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    handler: async (_input, auth) => {
      const blocked = await assertConsent(adapter, auth, "get_my_fit_profile");
      if (blocked) return blocked;

      const profile = await adapter.getFitProfile(auth.shopperId);
      const safe = sanitizeFitProfile(profile);

      await adapter.logAgentAccess?.({
        shopperId: auth.shopperId,
        toolName: "get_my_fit_profile",
        clientId: auth.clientId,
        status: "ok",
        metadata: { has_measurements: profile.has_measurements },
      });

      if (!profile.has_measurements) {
        return okResult(
          "No body measurements are saved in your Omafit fit profile yet. Ask the user for their measurements (e.g. chest, waist, hips, height, weight) and call update_my_measurements to save them.",
          safe,
        );
      }

      return okResult(
        `Loaded your Omafit fit profile (fit preference: ${profile.fit_preference}).`,
        safe,
      );
    },
  };

  const recommendSizeForProduct: McpToolDefinition<z.infer<typeof RecommendSizeForProductInputSchema>> = {
    name: "recommend_size_for_product",
    title: "Recommend Size for Product",
    description:
      "Recommend the ideal clothing or footwear size for the authenticated shopper. Uses the merchant's official size chart when store_domain is an Omafit partner store, or evaluates any external store's size_chart passed by the assistant.",
    inputSchema: RecommendSizeForProductInputSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    handler: async (input, auth) => {
      const blocked = await assertConsent(adapter, auth, "recommend_size_for_product");
      if (blocked) return blocked;

      const profile = await adapter.getFitProfile(auth.shopperId);
      if (!profile.has_measurements) {
        await adapter.logAgentAccess?.({
          shopperId: auth.shopperId,
          toolName: "recommend_size_for_product",
          clientId: auth.clientId,
          status: "error",
          metadata: { reason: "no_measurements" },
        });
        return errorResult(
          "measurements_required",
          "No body measurements are saved in your Omafit profile yet. Ask the user for their key measurements and call update_my_measurements first.",
        );
      }

      let rows = input.size_chart ?? null;
      let unit = input.unit ?? "cm";
      let source: "omafit_store" | "external_size_chart" = "external_size_chart";

      if (input.store_domain) {
        const storeChart = await adapter.lookupStoreSizeChart({
          storeDomain: input.store_domain,
          productHandle: input.product_handle,
          collectionHandle: input.collection_handle,
          gender: profile.measurements.gender,
        });
        if (storeChart?.rows?.length) {
          rows = storeChart.rows;
          unit = storeChart.unit;
          source = "omafit_store";
        }
      }

      if (!rows || !rows.length) {
        return errorResult(
          "size_chart_required",
          input.store_domain
            ? `No Omafit size chart was found for "${input.store_domain}". Please pass the product page's size_chart rows so Omafit can compute the ideal size.`
            : "Provide either an Omafit partner store_domain or the product's size_chart rows.",
        );
      }

      try {
        const recommendation = computeSizeRecommendation({
          measurements: profile.measurements,
          fitPreference: input.fit_preference_override ?? profile.fit_preference,
          fitBiasCm: profile.fit_bias_cm,
          garmentCategory: input.garment_category,
          rows,
          unit,
          source,
          storeDomain: input.store_domain ?? null,
        });

        await adapter.logAgentAccess?.({
          shopperId: auth.shopperId,
          toolName: "recommend_size_for_product",
          clientId: auth.clientId,
          status: "ok",
          metadata: {
            source,
            store_domain: input.store_domain ?? null,
            garment_category: input.garment_category,
            recommended_size: recommendation.recommended_size,
          },
        });

        const altText = recommendation.alternative_size
          ? ` Alternative: ${recommendation.alternative_size}.`
          : "";
        return okResult(
          `Recommended size: ${recommendation.recommended_size} (${recommendation.expected_fit} fit, ${Math.round(recommendation.confidence * 100)}% confidence).${altText}`,
          recommendation as unknown as Record<string, unknown>,
        );
      } catch (err) {
        const code = err instanceof Error ? err.message : "recommendation_failed";
        return errorResult(
          code,
          code === "no_overlapping_measurements"
            ? "Your saved measurements do not overlap with the columns in this size chart. Ask the user for the relevant measurement (e.g. chest, waist, hips, or foot length) and call update_my_measurements."
            : "Could not compute a size recommendation from the provided size chart.",
        );
      }
    },
  };

  const updateMyMeasurements: McpToolDefinition<z.infer<typeof UpdateMyMeasurementsInputSchema>> = {
    name: "update_my_measurements",
    title: "Update My Measurements",
    description:
      "Save or update the authenticated shopper's body measurements (in cm / kg) and default fit preference in Omafit.",
    inputSchema: UpdateMyMeasurementsInputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    handler: async (input, auth) => {
      const blocked = await assertConsent(adapter, auth, "update_my_measurements");
      if (blocked) return blocked;

      const updated = await adapter.updateMeasurements(auth.shopperId, input);
      const safe = sanitizeFitProfile(updated);

      await adapter.logAgentAccess?.({
        shopperId: auth.shopperId,
        toolName: "update_my_measurements",
        clientId: auth.clientId,
        status: "ok",
        metadata: { updated_fields: Object.keys(input) },
      });

      return okResult(
        `Updated your Omafit fit profile (${Object.keys(input).join(", ")}).`,
        safe,
      );
    },
  };

  const submitFitFeedback: McpToolDefinition<z.infer<typeof SubmitFitFeedbackInputSchema>> = {
    name: "submit_fit_feedback",
    title: "Submit Fit Feedback",
    description:
      "Record how a tried or purchased garment fit (too_small, perfect, or too_large) to calibrate future Omafit size recommendations.",
    inputSchema: SubmitFitFeedbackInputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    handler: async (input, auth) => {
      const blocked = await assertConsent(adapter, auth, "submit_fit_feedback");
      if (blocked) return blocked;

      const current = await adapter.getFitProfile(auth.shopperId);
      const newBias = applyFitFeedbackBias(current.fit_bias_cm, input.outcome);

      await adapter.recordFitFeedback(auth.shopperId, input, newBias);
      await adapter.logAgentAccess?.({
        shopperId: auth.shopperId,
        toolName: "submit_fit_feedback",
        clientId: auth.clientId,
        status: "ok",
        metadata: { outcome: input.outcome, garment_category: input.garment_category },
      });

      const payload: FitFeedbackResult = {
        recorded: true,
        outcome: input.outcome,
        updated_fit_bias_cm: newBias,
        message:
          input.outcome === "perfect"
            ? "Thanks! Your fit feedback was recorded and confirms your current sizing calibration."
            : `Thanks! Recorded "${input.outcome}" feedback and calibrated future recommendations (fit bias: ${newBias > 0 ? "+" : ""}${newBias} cm).`,
      };

      return okResult(payload.message, payload as unknown as Record<string, unknown>);
    },
  };

  return [getMyFitProfile, recommendSizeForProduct, updateMyMeasurements, submitFitFeedback];
}

/**
 * Registers all 4 Omafit MCP tools onto Phil's PR-1 MCP server registrar.
 */
export function registerOmafitTools(registrar: McpToolRegistrar, adapter: McpDataAdapter): void {
  for (const tool of createOmafitTools(adapter)) {
    registrar.registerTool(tool);
  }
}
