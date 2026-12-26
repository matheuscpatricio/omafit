import type {
  FitFeedbackInput,
  FitPreference,
  McpDataAdapter,
  MeasurementUnit,
  ShopperMeasurements,
  SizeChartRowInput,
} from "./types.ts";

export interface SupabaseAdapterConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
}

const FIT_INDEX_TO_PREF: Record<number, FitPreference> = {
  0: "tight",
  1: "regular",
  2: "loose",
};

const FIT_PREF_TO_INDEX: Record<FitPreference, number> = {
  tight: 0,
  regular: 1,
  loose: 2,
};

const GLOBAL_AGENT_SHOP_DOMAIN = "mcp.omafit.co";

function toOptionalNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

function normalizeGender(v: unknown): "male" | "female" | "unisex" | null {
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "male" || s === "masculino" || s === "m") return "male";
  if (s === "female" || s === "feminino" || s === "f") return "female";
  if (s === "unisex" || s === "unissex") return "unisex";
  return null;
}

function normalizeFitPreference(v: unknown): FitPreference {
  if (typeof v === "number" && v in FIT_INDEX_TO_PREF) return FIT_INDEX_TO_PREF[v];
  const s = String(v ?? "").trim().toLowerCase();
  if (s === "tight" || s === "justo" || s === "snug") return "tight";
  if (s === "loose" || s === "largo" || s === "relaxed" || s === "oversized") return "loose";
  return "regular";
}

function hasAnyMeasurement(m: ShopperMeasurements): boolean {
  return Boolean(
    m.chest_cm ||
      m.waist_cm ||
      m.hips_cm ||
      m.shoulder_cm ||
      m.inseam_cm ||
      m.foot_length_cm ||
      m.height_cm ||
      m.weight_kg,
  );
}

/**
 * Supabase REST implementation of McpDataAdapter.
 * Uses only existing Omafit shopper tables:
 * - public.shopper_consents (append-only, checks latest agentic_measurements_share = granted)
 * - public.shopper_shop_profiles (stores shopper measurement & calibration JSON)
 * - public.user_measurements (fallback latest try-on measurements)
 * - public.size_charts (Omafit merchant size tables)
 * - public.shopper_profile_events (fit feedback & calibration audit trail)
 * - public.agent_access_log (created in PR-1 migration)
 */
export function createSupabaseMcpAdapter(config: SupabaseAdapterConfig): McpDataAdapter {
  const baseUrl = config.supabaseUrl.replace(/\/+$/, "");
  const fetchFn = config.fetchImpl ?? fetch;

  async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetchFn(`${baseUrl}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Supabase REST error (${res.status}): ${body.slice(0, 240)}`);
    }

    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  return {
    async hasActiveAgenticConsent(shopperId: string): Promise<boolean> {
      const rows = await rest<Array<{ status: string }>>(
        `shopper_consents?shopper_id=eq.${encodeURIComponent(shopperId)}&scope=eq.agentic_measurements_share&select=status&order=created_at.desc&limit=1`,
      );
      return rows?.[0]?.status === "granted";
    },

    async getFitProfile(shopperId: string) {
      const [profiles, legacyRows] = await Promise.all([
        rest<Array<{ profile_json?: Record<string, unknown>; updated_at?: string }>>(
          `shopper_shop_profiles?shopper_id=eq.${encodeURIComponent(shopperId)}&select=profile_json,updated_at&order=updated_at.desc&limit=5`,
        ).catch(() => []),
        rest<Array<Record<string, unknown>>>(
          `user_measurements?shopper_id=eq.${encodeURIComponent(shopperId)}&select=gender,height,weight,fit_preference_index,chest,waist,hips,shoulder,inseam,foot_length,created_at&order=created_at.desc&limit=1`,
        ).catch(() => []),
      ]);

      const merged: ShopperMeasurements = {};
      let fitPreference: FitPreference = "regular";
      let fitBiasCm = 0;
      let updatedAt: string | null = null;

      // Start from legacy user_measurements if present
      const legacy = legacyRows?.[0];
      if (legacy) {
        merged.height_cm = toOptionalNum(legacy.height);
        merged.weight_kg = toOptionalNum(legacy.weight);
        merged.chest_cm = toOptionalNum(legacy.chest);
        merged.waist_cm = toOptionalNum(legacy.waist);
        merged.hips_cm = toOptionalNum(legacy.hips);
        merged.shoulder_cm = toOptionalNum(legacy.shoulder);
        merged.inseam_cm = toOptionalNum(legacy.inseam);
        merged.foot_length_cm = toOptionalNum(legacy.foot_length);
        merged.gender = normalizeGender(legacy.gender);
        if (legacy.fit_preference_index != null) {
          fitPreference = normalizeFitPreference(legacy.fit_preference_index);
        }
        updatedAt = typeof legacy.created_at === "string" ? legacy.created_at : null;
      }

      // Overlay most recent shopper_shop_profiles entry (MCP profile takes priority)
      const latestProfile = profiles?.[0];
      if (latestProfile?.profile_json && typeof latestProfile.profile_json === "object") {
        const pj = latestProfile.profile_json;
        const m = (pj.measurements as Record<string, unknown> | undefined) ?? pj;
        merged.height_cm = toOptionalNum(m.height_cm ?? m.height) ?? merged.height_cm ?? null;
        merged.weight_kg = toOptionalNum(m.weight_kg ?? m.weight) ?? merged.weight_kg ?? null;
        merged.chest_cm = toOptionalNum(m.chest_cm ?? m.chest) ?? merged.chest_cm ?? null;
        merged.waist_cm = toOptionalNum(m.waist_cm ?? m.waist) ?? merged.waist_cm ?? null;
        merged.hips_cm = toOptionalNum(m.hips_cm ?? m.hips) ?? merged.hips_cm ?? null;
        merged.shoulder_cm = toOptionalNum(m.shoulder_cm ?? m.shoulder) ?? merged.shoulder_cm ?? null;
        merged.inseam_cm = toOptionalNum(m.inseam_cm ?? m.inseam) ?? merged.inseam_cm ?? null;
        merged.foot_length_cm = toOptionalNum(m.foot_length_cm ?? m.foot_length) ?? merged.foot_length_cm ?? null;
        merged.gender = normalizeGender(m.gender) ?? merged.gender ?? null;
        if (pj.fit_preference != null || pj.fit_preference_index != null) {
          fitPreference = normalizeFitPreference(pj.fit_preference ?? pj.fit_preference_index);
        }
        if (typeof pj.fit_bias_cm === "number" && Number.isFinite(pj.fit_bias_cm)) {
          fitBiasCm = pj.fit_bias_cm;
        }
        if (typeof latestProfile.updated_at === "string") {
          updatedAt = latestProfile.updated_at;
        }
      }

      return {
        has_measurements: hasAnyMeasurement(merged),
        measurements: merged,
        fit_preference: fitPreference,
        fit_bias_cm: fitBiasCm,
        updated_at: updatedAt,
      };
    },

    async updateMeasurements(shopperId, patch) {
      const current = await this.getFitProfile(shopperId);
      const nextMeasurements: ShopperMeasurements = {
        ...current.measurements,
        ...(patch.height_cm !== undefined ? { height_cm: patch.height_cm } : {}),
        ...(patch.weight_kg !== undefined ? { weight_kg: patch.weight_kg } : {}),
        ...(patch.chest_cm !== undefined ? { chest_cm: patch.chest_cm } : {}),
        ...(patch.waist_cm !== undefined ? { waist_cm: patch.waist_cm } : {}),
        ...(patch.hips_cm !== undefined ? { hips_cm: patch.hips_cm } : {}),
        ...(patch.shoulder_cm !== undefined ? { shoulder_cm: patch.shoulder_cm } : {}),
        ...(patch.inseam_cm !== undefined ? { inseam_cm: patch.inseam_cm } : {}),
        ...(patch.foot_length_cm !== undefined ? { foot_length_cm: patch.foot_length_cm } : {}),
        ...(patch.gender !== undefined ? { gender: patch.gender } : {}),
      };
      const nextPref = patch.fit_preference ?? current.fit_preference;
      const now = new Date().toISOString();

      await rest(
        `shopper_shop_profiles?on_conflict=shopper_id,shop_domain`,
        {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({
            shopper_id: shopperId,
            shop_domain: GLOBAL_AGENT_SHOP_DOMAIN,
            platform: "mcp",
            profile_json: {
              measurements: nextMeasurements,
              fit_preference: nextPref,
              fit_preference_index: FIT_PREF_TO_INDEX[nextPref],
              fit_bias_cm: current.fit_bias_cm,
            },
            updated_at: now,
          }),
        },
      );

      return {
        has_measurements: hasAnyMeasurement(nextMeasurements),
        measurements: nextMeasurements,
        fit_preference: nextPref,
        fit_bias_cm: current.fit_bias_cm,
        updated_at: now,
      };
    },

    async lookupStoreSizeChart({ storeDomain, productHandle, collectionHandle, gender }) {
      const cleanDomain = storeDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      const rows = await rest<Array<Record<string, unknown>>>(
        `size_charts?shop_domain=eq.${encodeURIComponent(cleanDomain)}&select=*&limit=20`,
      ).catch(() => []);

      if (!rows?.length) return null;

      // Prefer exact product_handle match, then collection_handle, then gender, then first row
      const pick =
        (productHandle && rows.find((r) => String(r.product_handle ?? "").toLowerCase() === productHandle.toLowerCase())) ||
        (collectionHandle && rows.find((r) => String(r.collection_handle ?? "").toLowerCase() === collectionHandle.toLowerCase())) ||
        (gender && rows.find((r) => normalizeGender(r.gender) === gender)) ||
        rows[0];

      const rawSizes = (pick.sizes ?? pick.rows ?? pick.chart_data ?? pick.measurements) as unknown;
      const unit: MeasurementUnit = String(pick.unit ?? "cm").toLowerCase().startsWith("in") ? "in" : "cm";

      if (Array.isArray(rawSizes)) {
        return {
          unit,
          rows: rawSizes.filter((r): r is SizeChartRowInput => Boolean(r && typeof r === "object" && "size" in r)),
        };
      }

      if (rawSizes && typeof rawSizes === "object") {
        const converted: SizeChartRowInput[] = Object.entries(rawSizes as Record<string, Record<string, unknown>>).map(
          ([size, metrics]) => ({
            size,
            chest: metrics?.chest as number | string | undefined,
            waist: metrics?.waist as number | string | undefined,
            hips: metrics?.hips as number | string | undefined,
            shoulder: metrics?.shoulder as number | string | undefined,
            inseam: metrics?.inseam as number | string | undefined,
            foot_length: metrics?.foot_length as number | string | undefined,
            height: metrics?.height as number | string | undefined,
            weight: metrics?.weight as number | string | undefined,
          }),
        );
        return converted.length ? { unit, rows: converted } : null;
      }

      return null;
    },

    async recordFitFeedback(shopperId: string, feedback: FitFeedbackInput, newFitBiasCm: number) {
      const current = await this.getFitProfile(shopperId);
      const now = new Date().toISOString();

      await Promise.all([
        rest(`shopper_shop_profiles?on_conflict=shopper_id,shop_domain`, {
          method: "POST",
          headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({
            shopper_id: shopperId,
            shop_domain: GLOBAL_AGENT_SHOP_DOMAIN,
            platform: "mcp",
            profile_json: {
              measurements: current.measurements,
              fit_preference: current.fit_preference,
              fit_preference_index: FIT_PREF_TO_INDEX[current.fit_preference],
              fit_bias_cm: newFitBiasCm,
            },
            updated_at: now,
          }),
        }),
        rest(`shopper_profile_events`, {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            shopper_id: shopperId,
            shop_domain: feedback.store_domain ?? GLOBAL_AGENT_SHOP_DOMAIN,
            event_type: "mcp_fit_feedback",
            payload: {
              garment_category: feedback.garment_category,
              size_tried: feedback.size_tried,
              outcome: feedback.outcome,
              product_name: feedback.product_name ?? null,
              notes: feedback.notes ?? null,
              updated_fit_bias_cm: newFitBiasCm,
            },
          }),
        }).catch(() => undefined),
      ]);
    },

    async logAgentAccess(entry) {
      await rest(`agent_access_log`, {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          shopper_id: entry.shopperId,
          tool_name: entry.toolName,
          client_id: entry.clientId ?? null,
          status: entry.status,
          metadata: entry.metadata ?? {},
        }),
      }).catch(() => undefined);
    },
  };
}
