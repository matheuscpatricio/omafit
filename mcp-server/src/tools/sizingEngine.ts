import type {
  FitPreference,
  GarmentCategory,
  MeasurementUnit,
  RegionBreakdown,
  ShopperMeasurements,
  SizeChartRange,
  SizeChartRowInput,
  SizeRecommendationResult,
} from "./types.js";

const INCH_TO_CM = 2.54;

type MetricKey = "chest" | "waist" | "hips" | "shoulder" | "inseam" | "foot_length" | "height" | "weight";

const CATEGORY_WEIGHTS: Record<GarmentCategory, Partial<Record<MetricKey, number>>> = {
  tops: { chest: 0.45, shoulder: 0.25, waist: 0.2, height: 0.05, weight: 0.05 },
  outerwear: { chest: 0.45, shoulder: 0.3, waist: 0.15, height: 0.05, weight: 0.05 },
  bottoms: { waist: 0.45, hips: 0.4, inseam: 0.1, height: 0.05 },
  dresses: { chest: 0.35, waist: 0.35, hips: 0.25, height: 0.05 },
  footwear: { foot_length: 1.0 },
};

const FIT_PREFERENCE_EASE_CM: Record<FitPreference, number> = {
  tight: -1.5,
  regular: 0,
  loose: 2.0,
};

export function parseMeasurementRange(
  raw: number | string | SizeChartRange | undefined,
  unit: MeasurementUnit,
  isWeight = false,
): SizeChartRange | null {
  if (raw == null) return null;
  const factor = !isWeight && unit === "in" ? INCH_TO_CM : 1;

  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const val = round1(raw * factor);
    return { min: val, max: val };
  }

  if (typeof raw === "object" && "min" in raw && "max" in raw) {
    const min = Number(raw.min);
    const max = Number(raw.max);
    if (Number.isFinite(min) && Number.isFinite(max) && min > 0 && max >= min) {
      return { min: round1(min * factor), max: round1(max * factor) };
    }
    return null;
  }

  if (typeof raw === "string") {
    const cleaned = raw.trim().replace(/,/g, ".");
    const rangeMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|a|to)\s*(\d+(?:\.\d+)?)/i);
    if (rangeMatch) {
      const a = Number(rangeMatch[1]);
      const b = Number(rangeMatch[2]);
      if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b >= a) {
        return { min: round1(a * factor), max: round1(b * factor) };
      }
    }
    const singleMatch = cleaned.match(/(\d+(?:\.\d+)?)/);
    if (singleMatch) {
      const v = Number(singleMatch[1]);
      if (Number.isFinite(v) && v > 0) {
        const scaled = round1(v * factor);
        return { min: scaled, max: scaled };
      }
    }
  }

  return null;
}

function getUserMetric(measurements: ShopperMeasurements, key: MetricKey): number | null {
  switch (key) {
    case "chest":
      return measurements.chest_cm ?? null;
    case "waist":
      return measurements.waist_cm ?? null;
    case "hips":
      return measurements.hips_cm ?? null;
    case "shoulder":
      return measurements.shoulder_cm ?? null;
    case "inseam":
      return measurements.inseam_cm ?? null;
    case "foot_length":
      return measurements.foot_length_cm ?? null;
    case "height":
      return measurements.height_cm ?? null;
    case "weight":
      return measurements.weight_kg ?? null;
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Computes the ideal size for a shopper given their body measurements, fit preference,
 * feedback calibration bias, garment category, and a structured size chart.
 */
export function computeSizeRecommendation(params: {
  measurements: ShopperMeasurements;
  fitPreference: FitPreference;
  fitBiasCm?: number;
  garmentCategory: GarmentCategory;
  rows: SizeChartRowInput[];
  unit?: MeasurementUnit;
  source: "omafit_store" | "external_size_chart";
  storeDomain?: string | null;
}): SizeRecommendationResult {
  const {
    measurements,
    fitPreference,
    fitBiasCm = 0,
    garmentCategory,
    rows,
    unit = "cm",
    source,
    storeDomain = null,
  } = params;

  if (!rows.length) {
    throw new Error("size_chart_empty");
  }

  const weights = CATEGORY_WEIGHTS[garmentCategory] ?? CATEGORY_WEIGHTS.tops;
  const totalEaseCm = (FIT_PREFERENCE_EASE_CM[fitPreference] ?? 0) + clamp(fitBiasCm, -4, 4);

  interface ScoredRow {
    size: string;
    score: number;
    matchedWeight: number;
    totalWeight: number;
    avgSignedDelta: number;
    breakdown: RegionBreakdown[];
  }

  const scored: ScoredRow[] = [];

  for (const row of rows) {
    const sizeLabel = String(row.size || "").trim();
    if (!sizeLabel) continue;

    let penalty = 0;
    let matchedWeight = 0;
    let totalWeight = 0;
    let signedDeltaWeighted = 0;
    const breakdown: RegionBreakdown[] = [];

    for (const [metricKey, weight] of Object.entries(weights) as Array<[MetricKey, number]>) {
      totalWeight += weight;
      const userVal = getUserMetric(measurements, metricKey);
      const isWeight = metricKey === "weight";
      const range = parseMeasurementRange(row[metricKey], unit, isWeight);
      if (userVal == null || !range) continue;

      matchedWeight += weight;
      const targetVal = isWeight || metricKey === "height" ? userVal : userVal + totalEaseCm;
      const midpoint = (range.min + range.max) / 2;
      const halfSpan = Math.max((range.max - range.min) / 2, isWeight ? 2.5 : 1.5);

      let dist = 0;
      if (targetVal < range.min) dist = range.min - targetVal;
      else if (targetVal > range.max) dist = targetVal - range.max;
      else dist = Math.abs(targetVal - midpoint) * 0.2;

      // Penalize too-tight garments slightly more than slightly loose ones for comfort
      const tightnessMultiplier = targetVal > range.max ? 1.25 : 1.0;
      const normalizedError = (dist * tightnessMultiplier) / halfSpan;
      penalty += normalizedError * weight;

      const signedDelta = round1(targetVal - midpoint);
      signedDeltaWeighted += signedDelta * weight;

      let regionFit: "tight" | "ideal" | "loose" = "ideal";
      if (targetVal > range.max + 0.5) regionFit = "tight";
      else if (targetVal < range.min - 0.5) regionFit = "loose";

      breakdown.push({
        region: metricKey,
        user_value: round1(userVal),
        chart_min: range.min,
        chart_max: range.max,
        delta_cm: signedDelta,
        fit: regionFit,
      });
    }

    if (matchedWeight > 0) {
      scored.push({
        size: sizeLabel,
        score: penalty / matchedWeight,
        matchedWeight,
        totalWeight,
        avgSignedDelta: signedDeltaWeighted / matchedWeight,
        breakdown,
      });
    }
  }

  if (!scored.length) {
    throw new Error("no_overlapping_measurements");
  }

  scored.sort((a, b) => a.score - b.score);
  const best = scored[0];
  const second = scored[1] ?? null;

  const coverageRatio = Math.min(1, best.matchedWeight / Math.max(best.totalWeight, 0.01));
  const rawConfidence = Math.exp(-best.score * 0.55) * (0.55 + 0.45 * coverageRatio);
  const confidence = round2(clamp(rawConfidence, 0.2, 0.99));
  const confidenceLevel: "high" | "medium" | "low" =
    confidence >= 0.78 ? "high" : confidence >= 0.55 ? "medium" : "low";

  let expectedFit: "snug" | "ideal" | "relaxed" = "ideal";
  if (best.avgSignedDelta > 1.5) expectedFit = "snug";
  else if (best.avgSignedDelta < -1.5) expectedFit = "relaxed";

  const notes: string[] = [];
  if (fitPreference !== "regular") {
    notes.push(`Adjusted for your "${fitPreference}" fit preference.`);
  }
  if (Math.abs(fitBiasCm) >= 0.5) {
    notes.push(`Calibrated using your previous fit feedback (${fitBiasCm > 0 ? "+" : ""}${round1(fitBiasCm)} cm).`);
  }
  if (second && Math.abs(second.score - best.score) < 0.35) {
    notes.push(`Size ${second.size} is a close alternative if you prefer a different drape.`);
  }
  if (coverageRatio < 0.5) {
    notes.push("Adding more body measurements (e.g. chest, waist, hips) will increase recommendation confidence.");
  }

  return {
    recommended_size: best.size,
    alternative_size: second ? second.size : null,
    confidence,
    confidence_level: confidenceLevel,
    expected_fit: expectedFit,
    source,
    store_domain: storeDomain,
    garment_category: garmentCategory,
    region_breakdown: best.breakdown,
    notes,
  };
}

export function applyFitFeedbackBias(currentBiasCm: number, outcome: "too_small" | "perfect" | "too_large"): number {
  const delta = outcome === "too_small" ? 1.0 : outcome === "too_large" ? -1.0 : 0;
  return round1(clamp(currentBiasCm + delta, -4, 4));
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
