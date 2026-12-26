import type { z } from "zod";

export type FitPreference = "tight" | "regular" | "loose";
export type GarmentCategory = "tops" | "bottoms" | "dresses" | "outerwear" | "footwear";
export type MeasurementUnit = "cm" | "in";
export type FitFeedbackOutcome = "too_small" | "perfect" | "too_large";

/**
 * Authenticated shopper context injected by the OAuth 2.1 Bearer middleware (PR-1).
 * Contains only the internal shopper identifier and granted scopes — never raw PII or photos.
 */
export interface McpAuthContext {
  shopperId: string;
  scopes: string[];
  clientId?: string;
  clientName?: string;
}

export interface ShopperMeasurements {
  height_cm?: number | null;
  weight_kg?: number | null;
  chest_cm?: number | null;
  waist_cm?: number | null;
  hips_cm?: number | null;
  shoulder_cm?: number | null;
  inseam_cm?: number | null;
  foot_length_cm?: number | null;
  gender?: "male" | "female" | "unisex" | null;
}

export interface FitProfile {
  has_measurements: boolean;
  measurements: ShopperMeasurements;
  fit_preference: FitPreference;
  fit_bias_cm: number;
  updated_at: string | null;
}

export interface SizeChartRange {
  min: number;
  max: number;
}

export interface SizeChartRowInput {
  size: string;
  chest?: number | string | SizeChartRange;
  waist?: number | string | SizeChartRange;
  hips?: number | string | SizeChartRange;
  shoulder?: number | string | SizeChartRange;
  inseam?: number | string | SizeChartRange;
  foot_length?: number | string | SizeChartRange;
  height?: number | string | SizeChartRange;
  weight?: number | string | SizeChartRange;
}

export interface RegionBreakdown {
  region: "chest" | "waist" | "hips" | "shoulder" | "inseam" | "foot_length" | "height" | "weight";
  user_value: number;
  chart_min: number;
  chart_max: number;
  delta_cm: number;
  fit: "tight" | "ideal" | "loose";
}

export interface SizeRecommendationResult {
  recommended_size: string;
  alternative_size: string | null;
  confidence: number;
  confidence_level: "high" | "medium" | "low";
  expected_fit: "snug" | "ideal" | "relaxed";
  source: "omafit_store" | "external_size_chart";
  store_domain: string | null;
  garment_category: GarmentCategory;
  region_breakdown: RegionBreakdown[];
  notes: string[];
}

export interface FitFeedbackInput {
  store_domain?: string;
  product_name?: string;
  garment_category: GarmentCategory;
  size_tried: string;
  outcome: FitFeedbackOutcome;
  notes?: string;
}

export interface FitFeedbackResult {
  recorded: boolean;
  outcome: FitFeedbackOutcome;
  updated_fit_bias_cm: number;
  message: string;
}

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
}

export interface McpToolResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface McpToolDefinition<TInput = unknown> {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodType<TInput, z.ZodTypeDef, unknown>;
  annotations: McpToolAnnotations;
  handler: (input: TInput, auth: McpAuthContext) => Promise<McpToolResult>;
}

/**
 * Minimal MCP Server interface compatible with @modelcontextprotocol/sdk McpServer
 * and custom Streamable HTTP routers.
 */
export interface McpToolRegistrar {
  registerTool: (def: McpToolDefinition<any>) => void;
}

/**
 * Data access contract injected into the 4 MCP tools.
 * Keeps tool handlers 100% unit-testable and decoupled from Supabase transport.
 */
export interface McpDataAdapter {
  hasActiveAgenticConsent(shopperId: string): Promise<boolean>;
  getFitProfile(shopperId: string): Promise<FitProfile>;
  updateMeasurements(
    shopperId: string,
    patch: Partial<ShopperMeasurements> & { fit_preference?: FitPreference },
  ): Promise<FitProfile>;
  lookupStoreSizeChart(params: {
    storeDomain: string;
    productHandle?: string;
    collectionHandle?: string;
    gender?: "male" | "female" | "unisex" | null;
  }): Promise<{ rows: SizeChartRowInput[]; unit: MeasurementUnit } | null>;
  recordFitFeedback(
    shopperId: string,
    feedback: FitFeedbackInput,
    newFitBiasCm: number,
  ): Promise<void>;
  logAgentAccess?(entry: {
    shopperId: string;
    toolName: string;
    clientId?: string;
    status: "ok" | "consent_revoked" | "error";
    metadata?: Record<string, unknown>;
  }): Promise<void>;
}
