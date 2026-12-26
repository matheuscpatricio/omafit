import test from "node:test";
import assert from "node:assert/strict";
import { createOmafitTools, registerOmafitTools } from "../src/tools/registerTools.ts";
import { renderOAuthAuthorizePage } from "../src/ui/consentPage.ts";
import { renderPrivacyPolicyPage, renderTermsOfServicePage } from "../src/ui/legalPages.ts";
import type {
  FitFeedbackInput,
  FitProfile,
  McpAuthContext,
  McpDataAdapter,
  McpToolDefinition,
  MeasurementUnit,
  SizeChartRowInput,
} from "../src/tools/types.ts";

function createInMemoryAdapter(initial?: {
  consentGranted?: boolean;
  profile?: Partial<FitProfile>;
  storeCharts?: Record<string, { rows: SizeChartRowInput[]; unit: MeasurementUnit }>;
}) {
  let consentGranted = initial?.consentGranted ?? true;
  let profile: FitProfile = {
    has_measurements: initial?.profile?.has_measurements ?? true,
    measurements: initial?.profile?.measurements ?? {
      height_cm: 178,
      weight_kg: 76,
      chest_cm: 99,
      waist_cm: 83,
      hips_cm: 98,
      shoulder_cm: 45,
      foot_length_cm: 26.5,
      gender: "male",
    },
    fit_preference: initial?.profile?.fit_preference ?? "regular",
    fit_bias_cm: initial?.profile?.fit_bias_cm ?? 0,
    updated_at: initial?.profile?.updated_at ?? "2026-12-26T15:00:00.000Z",
  };

  const storeCharts = initial?.storeCharts ?? {
    "omafit-partner.myshopify.com": {
      unit: "cm" as MeasurementUnit,
      rows: [
        { size: "S", chest: "88-94", waist: "74-79", shoulder: 42 },
        { size: "M", chest: "95-102", waist: "80-86", shoulder: 45 },
        { size: "L", chest: "103-110", waist: "87-94", shoulder: 48 },
      ],
    },
  };

  const accessLogs: Array<{ toolName: string; status: string }> = [];
  const feedbacks: FitFeedbackInput[] = [];

  const adapter: McpDataAdapter = {
    async hasActiveAgenticConsent() {
      return consentGranted;
    },
    async getFitProfile() {
      return structuredClone(profile);
    },
    async updateMeasurements(_shopperId, patch) {
      profile = {
        ...profile,
        has_measurements: true,
        measurements: {
          ...profile.measurements,
          ...patch,
        },
        fit_preference: patch.fit_preference ?? profile.fit_preference,
        updated_at: new Date().toISOString(),
      };
      return structuredClone(profile);
    },
    async lookupStoreSizeChart({ storeDomain }) {
      const key = storeDomain.trim().toLowerCase();
      return storeCharts[key] ?? null;
    },
    async recordFitFeedback(_shopperId, feedback, newBias) {
      feedbacks.push(feedback);
      profile = { ...profile, fit_bias_cm: newBias };
    },
    async logAgentAccess(entry) {
      accessLogs.push({ toolName: entry.toolName, status: entry.status });
    },
  };

  return {
    adapter,
    accessLogs,
    feedbacks,
    setConsent: (v: boolean) => {
      consentGranted = v;
    },
  };
}

const AUTH: McpAuthContext = {
  shopperId: "shopper-uuid-123",
  scopes: ["agentic_measurements_share"],
  clientId: "chatgpt-prod",
  clientName: "ChatGPT",
};

function getTool(tools: McpToolDefinition<any>[], name: string): McpToolDefinition<any> {
  const found = tools.find((t) => t.name === name);
  assert.ok(found, `Expected tool ${name} to be registered`);
  return found;
}

test("registers all 4 MCP tools with valid annotations", () => {
  const { adapter } = createInMemoryAdapter();
  const registered: McpToolDefinition<any>[] = [];
  registerOmafitTools({ registerTool: (def) => registered.push(def) }, adapter);

  assert.deepEqual(
    registered.map((t) => t.name),
    [
      "get_my_fit_profile",
      "recommend_size_for_product",
      "update_my_measurements",
      "submit_fit_feedback",
    ],
  );

  const profileTool = getTool(registered, "get_my_fit_profile");
  assert.equal(profileTool.annotations.readOnlyHint, true);
  assert.equal(profileTool.annotations.destructiveHint, false);
  assert.equal(profileTool.annotations.openWorldHint, false);

  const recTool = getTool(registered, "recommend_size_for_product");
  assert.equal(recTool.annotations.readOnlyHint, true);
  assert.equal(recTool.annotations.destructiveHint, false);
  assert.equal(recTool.annotations.openWorldHint, true);

  const updateTool = getTool(registered, "update_my_measurements");
  assert.equal(updateTool.annotations.readOnlyHint, false);
  assert.equal(updateTool.annotations.destructiveHint, false);
  assert.equal(updateTool.annotations.idempotentHint, true);

  const feedbackTool = getTool(registered, "submit_fit_feedback");
  assert.equal(feedbackTool.annotations.readOnlyHint, false);
  assert.equal(feedbackTool.annotations.destructiveHint, false);
});

test("get_my_fit_profile returns measurements with zero PII or photo fields", async () => {
  const { adapter } = createInMemoryAdapter();
  const tools = createOmafitTools(adapter);
  const tool = getTool(tools, "get_my_fit_profile");

  const parsed = tool.inputSchema.parse({});
  const result = await tool.handler(parsed, AUTH);

  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent?.has_measurements, true);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("email"), false);
  assert.equal(serialized.includes("phone"), false);
  assert.equal(serialized.includes("photo"), false);
});

test("recommend_size_for_product uses Omafit partner store size chart from DB", async () => {
  const { adapter } = createInMemoryAdapter();
  const tools = createOmafitTools(adapter);
  const tool = getTool(tools, "recommend_size_for_product");

  const parsed = tool.inputSchema.parse({
    garment_category: "tops",
    store_domain: "omafit-partner.myshopify.com",
  });
  const result = await tool.handler(parsed, AUTH);

  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent?.source, "omafit_store");
  assert.equal(result.structuredContent?.recommended_size, "M");
  assert.equal(result.structuredContent?.confidence_level, "high");
  assert.ok(Number(result.structuredContent?.confidence) >= 0.8);
});

test("recommend_size_for_product works for any external store in inches or cm", async () => {
  const { adapter } = createInMemoryAdapter();
  const tools = createOmafitTools(adapter);
  const tool = getTool(tools, "recommend_size_for_product");

  // External US store chart in inches (chest 99cm ≈ 39in -> M)
  const parsed = tool.inputSchema.parse({
    garment_category: "tops",
    store_domain: "external-us-brand.com",
    unit: "in",
    size_chart: [
      { size: "S", chest: "35-37", waist: "29-31" },
      { size: "M", chest: "38-40", waist: "32-34" },
      { size: "L", chest: "41-43", waist: "35-37" },
    ],
  });
  const result = await tool.handler(parsed, AUTH);

  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent?.source, "external_size_chart");
  assert.equal(result.structuredContent?.recommended_size, "M");
  assert.ok(Array.isArray(result.structuredContent?.region_breakdown));
});

test("handles user without saved measurements gracefully", async () => {
  const { adapter } = createInMemoryAdapter({
    profile: { has_measurements: false, measurements: {} },
  });
  const tools = createOmafitTools(adapter);

  const profileRes = await getTool(tools, "get_my_fit_profile").handler({}, AUTH);
  assert.equal(profileRes.isError, undefined);
  assert.equal(profileRes.structuredContent?.has_measurements, false);
  assert.match(profileRes.content[0].text, /update_my_measurements/i);

  const recTool = getTool(tools, "recommend_size_for_product");
  const recInput = recTool.inputSchema.parse({
    garment_category: "tops",
    store_domain: "omafit-partner.myshopify.com",
  });
  const recRes = await recTool.handler(recInput, AUTH);
  assert.equal(recRes.isError, true);
  assert.equal(recRes.structuredContent?.error, "measurements_required");
});

test("blocks all 4 tools immediately when agentic_measurements_share consent is revoked", async () => {
  const { adapter, accessLogs } = createInMemoryAdapter({ consentGranted: false });
  const tools = createOmafitTools(adapter);

  const r1 = await getTool(tools, "get_my_fit_profile").handler({}, AUTH);
  const r2 = await getTool(tools, "recommend_size_for_product").handler(
    { garment_category: "tops", store_domain: "omafit-partner.myshopify.com", unit: "cm" },
    AUTH,
  );
  const r3 = await getTool(tools, "update_my_measurements").handler({ chest_cm: 100 }, AUTH);
  const r4 = await getTool(tools, "submit_fit_feedback").handler(
    { garment_category: "tops", size_tried: "M", outcome: "too_small" },
    AUTH,
  );

  for (const res of [r1, r2, r3, r4]) {
    assert.equal(res.isError, true);
    assert.equal(res.structuredContent?.error, "consent_revoked");
  }
  assert.equal(accessLogs.length, 4);
  assert.ok(accessLogs.every((l) => l.status === "consent_revoked"));
});

test("update_my_measurements and submit_fit_feedback update profile and calibrate fit bias", async () => {
  const { adapter, feedbacks } = createInMemoryAdapter();
  const tools = createOmafitTools(adapter);

  const updateTool = getTool(tools, "update_my_measurements");
  assert.throws(() => updateTool.inputSchema.parse({}));

  const updateInput = updateTool.inputSchema.parse({ chest_cm: 104, fit_preference: "loose" });
  const updated = await updateTool.handler(updateInput, AUTH);
  assert.equal(updated.isError, undefined);
  assert.equal((updated.structuredContent?.measurements as Record<string, unknown>).chest_cm, 104);
  assert.equal(updated.structuredContent?.fit_preference, "loose");

  const feedbackTool = getTool(tools, "submit_fit_feedback");
  const fbInput = feedbackTool.inputSchema.parse({
    garment_category: "tops",
    size_tried: "M",
    outcome: "too_small",
    store_domain: "omafit-partner.myshopify.com",
  });
  const fbRes = await feedbackTool.handler(fbInput, AUTH);
  assert.equal(fbRes.isError, undefined);
  assert.equal(fbRes.structuredContent?.recorded, true);
  assert.equal(fbRes.structuredContent?.updated_fit_bias_cm, 1);
  assert.equal(feedbacks.length, 1);
});

test("OAuth login/consent UI and /privacy + /terms pages render cleanly with HTML escaping", () => {
  const loginHtml = renderOAuthAuthorizePage({
    clientName: 'ChatGPT <script>alert(1)</script>',
    clientId: "chatgpt",
    redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
    state: "st-1",
    scope: "agentic_measurements_share",
    codeChallenge: "chal",
    codeChallengeMethod: "S256",
    csrfToken: "csrf-1",
    googleLoginUrl: "/oauth/google",
    appleLoginUrl: "/oauth/apple",
  });

  assert.equal(loginHtml.includes("<script>alert(1)</script>"), false);
  assert.match(loginHtml, /Continue with Google/);
  assert.match(loginHtml, /Continue with Apple/);
  assert.match(loginHtml, /type="email"/);
  assert.match(loginHtml, /type="password"/);

  const consentHtml = renderOAuthAuthorizePage({
    clientName: "Muse",
    clientId: "muse",
    redirectUri: "https://muse.ai/oauth/callback",
    state: "st-2",
    scope: "agentic_measurements_share",
    codeChallenge: "chal",
    codeChallengeMethod: "S256",
    csrfToken: "csrf-2",
    authenticatedShopperEmailMasked: "m***@omafit.co",
  });

  assert.match(consentHtml, /agentic_measurements_share/);
  assert.match(consentHtml, /never shares your photos/i);
  assert.match(consentHtml, /value="approve"/);
  assert.match(consentHtml, /value="deny"/);

  const privacyHtml = renderPrivacyPolicyPage();
  const termsHtml = renderTermsOfServicePage();
  assert.match(privacyHtml, /contato@omafit\.co/);
  assert.match(privacyHtml, /agentic_measurements_share/);
  assert.match(termsHtml, /https:\/\/mcp\.omafit\.co/);
});

import { createSupabaseMcpAdapter } from "../src/tools/supabaseAdapter.ts";

test("Supabase adapter queries and writes match the real Supabase schema", async () => {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, method, body });

    if (url.includes("/rest/v1/shopper_shop_profiles?")) {
      if (method === "GET") {
        return new Response(
          JSON.stringify([
            {
              measurements: { chest_cm: 98, waist_cm: 82, fit_preference: "regular", fit_bias_cm: 0 },
              updated_at: "2026-12-26T15:00:00.000Z",
            },
          ]),
          { status: 200 },
        );
      }
      return new Response("", { status: 201 });
    }

    if (url.includes("/rest/v1/user_measurements?")) {
      return new Response(
        JSON.stringify([{ gender: "male", height: 178, weight: 76, fit_preference_index: 1, created_at: "2026-12-20T00:00:00Z" }]),
        { status: 200 },
      );
    }

    if (url.includes("/rest/v1/size_charts?")) {
      return new Response(
        JSON.stringify([
          {
            shop_domain: "omafit-partner.myshopify.com",
            product_handle: null,
            collection_handle: null,
            gender: "male",
            sizes: [{ size: "M", chest: "95-102", waist: "80-86" }],
            measurement_names: ["chest", "waist"],
          },
        ]),
        { status: 200 },
      );
    }

    return new Response("", { status: 201 });
  };

  const sb = createSupabaseMcpAdapter({
    supabaseUrl: "https://example.supabase.co",
    serviceRoleKey: "test-key",
    fetchImpl: mockFetch,
  });

  const profile = await sb.getFitProfile("shopper-1");
  assert.equal(profile.measurements.chest_cm, 98);
  assert.equal(profile.measurements.height_cm, 178);

  const profileGet = calls.find((c) => c.url.includes("shopper_shop_profiles") && c.method === "GET");
  assert.ok(profileGet?.url.includes("select=measurements,updated_at"));
  assert.equal(profileGet?.url.includes("profile_json"), false);

  const umGet = calls.find((c) => c.url.includes("user_measurements") && c.method === "GET");
  assert.ok(umGet?.url.includes("select=gender,height,weight,fit_preference_index,created_at"));
  assert.equal(umGet?.url.includes("chest"), false);

  await sb.updateMeasurements("shopper-1", { chest_cm: 101 });
  const upsertCall = calls.find((c) => c.url.includes("shopper_shop_profiles") && c.method === "POST");
  assert.ok(upsertCall?.url.includes("on_conflict=shop_domain,device_id"));
  assert.equal(upsertCall?.body?.device_id, "mcp:shopper-1");
  assert.equal("platform" in (upsertCall?.body ?? {}), false);
  assert.equal("profile_json" in (upsertCall?.body ?? {}), false);
  assert.equal((upsertCall?.body?.measurements as Record<string, unknown>)?.chest_cm, 101);

  await sb.recordFitFeedback(
    "shopper-1",
    { garment_category: "tops", size_tried: "M", outcome: "too_small", store_domain: "omafit-partner.myshopify.com" },
    1,
  );
  const fbCall = calls.find((c) => c.url.includes("/rest/v1/fit_feedback") && c.method === "POST");
  assert.equal(fbCall?.body?.fit_result, "small");
  assert.equal(fbCall?.body?.recommendation_mode, "mcp");
  assert.equal(fbCall?.body?.recommended_size, "M");

  const chart = await sb.lookupStoreSizeChart({ storeDomain: "omafit-partner.myshopify.com" });
  assert.equal(chart?.unit, "cm");
  assert.equal(chart?.rows[0]?.size, "M");
});
