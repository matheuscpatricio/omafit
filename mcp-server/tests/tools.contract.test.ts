import http from "node:http";
import { describe, expect, it } from "vitest";
import { createMcpHttpHandler } from "../src/app.js";
import { sha256Base64Url, sha256Hex } from "../src/oauth/crypto.js";
import { InMemoryMcpStore } from "../src/store/memoryStore.js";
import { createToolsRegistrar } from "../src/tools/index.js";
import { createOmafitTools, registerOmafitTools } from "../src/tools/registerTools.js";
import { createSupabaseMcpAdapter } from "../src/tools/supabaseAdapter.js";
import type {
  FitFeedbackInput,
  FitProfile,
  McpAuthContext,
  McpDataAdapter,
  McpToolDefinition,
  MeasurementUnit,
  SizeChartRowInput,
} from "../src/tools/types.js";
import { renderBrandedAuthorizePage, renderOAuthAuthorizePage } from "../src/ui/consentPage.js";
import { renderPrivacyPolicyPage, renderTermsOfServicePage } from "../src/ui/legalPages.js";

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
  expect(found).toBeDefined();
  return found!;
}

describe("Omafit MCP tools contract", () => {
  it("registers all 4 MCP tools with valid annotations", () => {
    const { adapter } = createInMemoryAdapter();
    const registered: McpToolDefinition<any>[] = [];
    registerOmafitTools({ registerTool: (def) => registered.push(def) }, adapter);

    expect(registered.map((t) => t.name)).toEqual([
      "get_my_fit_profile",
      "recommend_size_for_product",
      "update_my_measurements",
      "submit_fit_feedback",
    ]);

    expect(getTool(registered, "get_my_fit_profile").annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
    expect(getTool(registered, "recommend_size_for_product").annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: true,
    });
    expect(getTool(registered, "update_my_measurements").annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
    expect(getTool(registered, "submit_fit_feedback").annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
  });

  it("get_my_fit_profile returns measurements with zero PII or photo fields", async () => {
    const { adapter } = createInMemoryAdapter();
    const tool = getTool(createOmafitTools(adapter), "get_my_fit_profile");

    const result = await tool.handler(tool.inputSchema.parse({}), AUTH);
    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.has_measurements).toBe(true);

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("email");
    expect(serialized).not.toContain("phone");
    expect(serialized).not.toContain("photo");
  });

  it("recommend_size_for_product uses Omafit partner store size chart from DB", async () => {
    const { adapter } = createInMemoryAdapter();
    const tool = getTool(createOmafitTools(adapter), "recommend_size_for_product");

    const result = await tool.handler(
      tool.inputSchema.parse({
        garment_category: "tops",
        store_domain: "omafit-partner.myshopify.com",
      }),
      AUTH,
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.source).toBe("omafit_store");
    expect(result.structuredContent?.recommended_size).toBe("M");
    expect(result.structuredContent?.confidence_level).toBe("high");
    expect(Number(result.structuredContent?.confidence)).toBeGreaterThanOrEqual(0.8);
  });

  it("recommend_size_for_product works for any external store in inches or cm", async () => {
    const { adapter } = createInMemoryAdapter();
    const tool = getTool(createOmafitTools(adapter), "recommend_size_for_product");

    const result = await tool.handler(
      tool.inputSchema.parse({
        garment_category: "tops",
        store_domain: "external-us-brand.com",
        unit: "in",
        size_chart: [
          { size: "S", chest: "35-37", waist: "29-31" },
          { size: "M", chest: "38-40", waist: "32-34" },
          { size: "L", chest: "41-43", waist: "35-37" },
        ],
      }),
      AUTH,
    );

    expect(result.isError).toBeUndefined();
    expect(result.structuredContent?.source).toBe("external_size_chart");
    expect(result.structuredContent?.recommended_size).toBe("M");
    expect(Array.isArray(result.structuredContent?.region_breakdown)).toBe(true);
  });

  it("handles user without saved measurements gracefully", async () => {
    const { adapter } = createInMemoryAdapter({
      profile: { has_measurements: false, measurements: {} },
    });
    const tools = createOmafitTools(adapter);

    const profileRes = await getTool(tools, "get_my_fit_profile").handler({}, AUTH);
    expect(profileRes.isError).toBeUndefined();
    expect(profileRes.structuredContent?.has_measurements).toBe(false);
    expect(profileRes.content[0].text).toMatch(/update_my_measurements/i);

    const recTool = getTool(tools, "recommend_size_for_product");
    const recRes = await recTool.handler(
      recTool.inputSchema.parse({
        garment_category: "tops",
        store_domain: "omafit-partner.myshopify.com",
      }),
      AUTH,
    );
    expect(recRes.isError).toBe(true);
    expect(recRes.structuredContent?.error).toBe("measurements_required");
  });

  it("blocks all 4 tools immediately when agentic_measurements_share consent is revoked", async () => {
    const { adapter, accessLogs } = createInMemoryAdapter({ consentGranted: false });
    const tools = createOmafitTools(adapter);

    const results = [
      await getTool(tools, "get_my_fit_profile").handler({}, AUTH),
      await getTool(tools, "recommend_size_for_product").handler(
        { garment_category: "tops", store_domain: "omafit-partner.myshopify.com", unit: "cm" },
        AUTH,
      ),
      await getTool(tools, "update_my_measurements").handler({ chest_cm: 100 }, AUTH),
      await getTool(tools, "submit_fit_feedback").handler(
        { garment_category: "tops", size_tried: "M", outcome: "too_small" },
        AUTH,
      ),
    ];

    for (const res of results) {
      expect(res.isError).toBe(true);
      expect(res.structuredContent?.error).toBe("consent_revoked");
    }
    expect(accessLogs).toHaveLength(4);
    expect(accessLogs.every((l) => l.status === "consent_revoked")).toBe(true);
  });

  it("update_my_measurements and submit_fit_feedback update profile and calibrate fit bias", async () => {
    const { adapter, feedbacks } = createInMemoryAdapter();
    const tools = createOmafitTools(adapter);

    const updateTool = getTool(tools, "update_my_measurements");
    expect(() => updateTool.inputSchema.parse({})).toThrow();

    const updated = await updateTool.handler(
      updateTool.inputSchema.parse({ chest_cm: 104, fit_preference: "loose" }),
      AUTH,
    );
    expect(updated.isError).toBeUndefined();
    expect((updated.structuredContent?.measurements as Record<string, unknown>).chest_cm).toBe(104);
    expect(updated.structuredContent?.fit_preference).toBe("loose");

    const feedbackTool = getTool(tools, "submit_fit_feedback");
    const fbRes = await feedbackTool.handler(
      feedbackTool.inputSchema.parse({
        garment_category: "tops",
        size_tried: "M",
        outcome: "too_small",
        store_domain: "omafit-partner.myshopify.com",
      }),
      AUTH,
    );
    expect(fbRes.isError).toBeUndefined();
    expect(fbRes.structuredContent?.recorded).toBe(true);
    expect(fbRes.structuredContent?.updated_fit_bias_cm).toBe(1);
    expect(feedbacks).toHaveLength(1);
  });

  it("OAuth login/consent UI and /privacy + /terms pages render cleanly with HTML escaping", () => {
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

    expect(loginHtml).not.toContain("<script>alert(1)</script>");
    expect(loginHtml).toContain("Continue with Google");
    expect(loginHtml).toContain("Continue with Apple");
    expect(loginHtml).toContain('type="email"');
    expect(loginHtml).toContain('type="password"');

    const brandedHtml = renderBrandedAuthorizePage({
      clientId: "chatgpt",
      clientName: "ChatGPT",
      redirectUri: "https://chatgpt.com/connector_platform_oauth_redirect",
      scope: "measurements:read",
      state: "st-branded",
      codeChallenge: "chal",
      codeChallengeMethod: "S256",
      supabaseUrl: "https://example.supabase.co",
    });
    expect(brandedHtml).toContain("Continue with Google");
    expect(brandedHtml).toContain("Continue with Apple");
    expect(brandedHtml).toContain('name="consent_agentic_share"');
    expect(brandedHtml).toContain("/privacy");
    expect(brandedHtml).toContain("/terms");

    expect(renderPrivacyPolicyPage()).toContain("contato@omafit.co");
    expect(renderTermsOfServicePage()).toContain("https://mcp.omafit.co");
  });

  it("Supabase adapter queries and writes match the real Supabase schema", async () => {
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
    expect(profile.measurements.chest_cm).toBe(98);
    expect(profile.measurements.height_cm).toBe(178);

    const profileGet = calls.find((c) => c.url.includes("shopper_shop_profiles") && c.method === "GET");
    expect(profileGet?.url).toContain("select=measurements,updated_at");
    expect(profileGet?.url).not.toContain("profile_json");

    const umGet = calls.find((c) => c.url.includes("user_measurements") && c.method === "GET");
    expect(umGet?.url).toContain("select=gender,height,weight,fit_preference_index,created_at");
    expect(umGet?.url).not.toContain("chest");

    await sb.updateMeasurements("shopper-1", { chest_cm: 101 });
    const upsertCall = calls.find((c) => c.url.includes("shopper_shop_profiles") && c.method === "POST");
    expect(upsertCall?.url).toContain("on_conflict=shop_domain,device_id");
    expect(upsertCall?.body?.device_id).toBe("mcp:shopper-1");
    expect("platform" in (upsertCall?.body ?? {})).toBe(false);
    expect("profile_json" in (upsertCall?.body ?? {})).toBe(false);
    expect((upsertCall?.body?.measurements as Record<string, unknown>)?.chest_cm).toBe(101);

    await sb.recordFitFeedback(
      "shopper-1",
      { garment_category: "tops", size_tried: "M", outcome: "too_small", store_domain: "omafit-partner.myshopify.com" },
      1,
    );
    const fbCall = calls.find((c) => c.url.includes("/rest/v1/fit_feedback") && c.method === "POST");
    expect(fbCall?.body?.fit_result).toBe("small");
    expect(fbCall?.body?.recommendation_mode).toBe("mcp");
    expect(fbCall?.body?.recommended_size).toBe("M");

    const chart = await sb.lookupStoreSizeChart({ storeDomain: "omafit-partner.myshopify.com" });
    expect(chart?.unit).toBe("cm");
    expect(chart?.rows[0]?.size).toBe("M");
  });

  it("end-to-end HTTP wiring serves /privacy, /terms, branded /oauth/authorize, and all 4 MCP tools over POST /mcp", async () => {
    const store = new InMemoryMcpStore();
    store.activeShoppers.add("shopper-e2e");
    await store.recordAgenticShareConsent({ shopperId: "shopper-e2e", status: "granted", consentVersion: "v1", source: "test" });
    await store.createOAuthClient({
      clientId: "client-e2e",
      clientSecretHash: null,
      clientName: "ChatGPT",
      redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      tokenEndpointAuthMethod: "none",
      scope: "measurements:read measurements:write",
      isActive: true,
    });

    const accessToken = "e2e-access-token";
    await store.createTokenPair({
      familyId: "fam-e2e",
      clientId: "client-e2e",
      shopperId: "shopper-e2e",
      scope: "measurements:read measurements:write",
      resource: "https://mcp.omafit.co/mcp",
      accessTokenHash: sha256Hex(accessToken),
      accessExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      refreshTokenHash: sha256Hex("e2e-refresh-token"),
      refreshExpiresAt: new Date(Date.now() + 120_000).toISOString(),
    });

    const { adapter } = createInMemoryAdapter();
    const handler = createMcpHttpHandler({
      config: {
        baseUrl: "https://mcp.omafit.co",
        port: 0,
        supabaseUrl: "https://example.supabase.co",
        supabaseAnonKey: "anon",
        supabaseServiceRoleKey: "service",
        authCodeTtlSeconds: 300,
        accessTokenTtlSeconds: 900,
        refreshTokenTtlSeconds: 3600,
        consentVersion: "2026-12-26-v1",
      },
      store,
      identityProvider: {
        authenticateWithAccessToken: async () => null,
        authenticateWithPassword: async () => ({ shopperId: "shopper-e2e", authUserId: "auth-e2e" }),
      },
      registerTools: createToolsRegistrar(adapter),
    });

    const server = http.createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. /privacy & /terms render full legal pages (not redirects)
      const privacyRes = await fetch(`${base}/privacy`);
      expect(privacyRes.status).toBe(200);
      expect(await privacyRes.text()).toContain("Omafit Privacy Policy");

      const termsRes = await fetch(`${base}/terms`);
      expect(termsRes.status).toBe(200);
      expect(await termsRes.text()).toContain("Omafit Terms of Service");

      // 2. GET /oauth/authorize renders branded consent UI with Google/Apple + email/password
      const challenge = sha256Base64Url("verifier-string-for-pkce-s256-test-1234567890");
      const authUrl = `${base}/oauth/authorize?client_id=client-e2e&redirect_uri=${encodeURIComponent(
        "https://chatgpt.com/connector_platform_oauth_redirect",
      )}&response_type=code&state=s1&code_challenge=${challenge}&code_challenge_method=S256`;
      const authPageRes = await fetch(authUrl);
      expect(authPageRes.status).toBe(200);
      const authHtml = await authPageRes.text();
      expect(authHtml).toContain("Connect ChatGPT to Omafit");
      expect(authHtml).toContain("Continue with Google");

      // 3. POST /mcp tools/list exposes all 4 Omafit tools with annotations
      const listRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        result: { tools: Array<{ name: string; annotations?: Record<string, unknown> }> };
      };
      expect(listJson.result.tools.map((t) => t.name)).toEqual([
        "get_my_fit_profile",
        "recommend_size_for_product",
        "update_my_measurements",
        "submit_fit_feedback",
        "estimate_measurements_from_photo",
      ]);

      // 4. POST /mcp tools/call recommend_size_for_product returns size M for Omafit partner store
      const callRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "recommend_size_for_product",
            arguments: {
              garment_category: "tops",
              store_domain: "omafit-partner.myshopify.com",
            },
          },
        }),
      });
      expect(callRes.status).toBe(200);
      const callJson = (await callRes.json()) as {
        result: { structuredContent?: Record<string, unknown>; isError?: boolean };
      };
      expect(callJson.result.isError).toBeUndefined();
      expect(callJson.result.structuredContent?.recommended_size).toBe("M");
      expect(callJson.result.structuredContent?.source).toBe("omafit_store");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
