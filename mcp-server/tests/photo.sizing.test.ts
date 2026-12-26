import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createMcpHttpHandler } from "../src/app.js";
import {
  createMeasureToken,
  InMemoryMeasureTokenStore,
  verifyMeasureToken,
} from "../src/photo/captureToken.js";
import {
  estimateMeasurementsInMemory,
  validatePhotoUrl,
} from "../src/photo/photoEstimator.js";
import { createEstimateMeasurementsFromPhotoTool } from "../src/photo/photoTool.js";
import { InMemoryIdentityProvider, InMemoryMcpStore } from "../src/store/memoryStore.js";
import type { FitProfile, McpDataAdapter, ShopperMeasurements } from "../src/tools/types.js";
import type { McpServerConfig } from "../src/types.js";
import { renderOAuthAuthorizePage } from "../src/ui/consentPage.js";
import { renderPrivacyPolicyPage } from "../src/ui/legalPages.js";

/** Builds a minimal valid PNG header buffer (320x480) for in-memory image tests. */
function createSyntheticPngBuffer(width = 320, height = 480): Buffer {
  const buf = Buffer.alloc(32);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR chunk length (13) + type "IHDR"
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function createFakeAdapter(initialConsent = true) {
  let consent = initialConsent;
  let profile: FitProfile = {
    has_measurements: false,
    measurements: {},
    fit_preference: "regular",
    fit_bias_cm: 0,
    updated_at: null,
  };
  const savedPatches: Array<Record<string, unknown>> = [];
  const logs: Array<Record<string, unknown>> = [];

  const adapter: McpDataAdapter = {
    async hasActiveAgenticConsent() {
      return consent;
    },
    async getFitProfile() {
      return profile;
    },
    async updateMeasurements(_shopperId, patch) {
      savedPatches.push({ ...patch });
      const { fit_preference, ...rest } = patch;
      profile = {
        ...profile,
        has_measurements: true,
        measurements: { ...profile.measurements, ...(rest as ShopperMeasurements) },
        fit_preference: fit_preference ?? profile.fit_preference,
        updated_at: new Date().toISOString(),
      };
      return profile;
    },
    async lookupStoreSizeChart() {
      return null;
    },
    async recordFitFeedback() {
      return;
    },
    async logAgentAccess(entry) {
      logs.push(entry as unknown as Record<string, unknown>);
    },
  };

  return {
    adapter,
    setConsent(next: boolean) {
      consent = next;
    },
    savedPatches,
    logs,
  };
}

let activeServer: Server | null = null;
afterEach(async () => {
  if (activeServer) {
    await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
    activeServer = null;
  }
});

describe("PR-3: 2-layer photo measurement capture & immediate disposal", () => {
  it("enforces signed single-use 10-minute capture tokens and blocks tampering/replay", () => {
    const store = new InMemoryMeasureTokenStore();
    const secret = "test-secret-key";
    const now = 1_700_000_000_000;

    const minted = createMeasureToken(
      { shopperId: "shopper-1", clientId: "client-1", ttlSeconds: 600 },
      secret,
      now,
    );

    const ok = verifyMeasureToken(minted.token, secret, store, now + 1000);
    expect(ok.ok).toBe(true);

    // Tampered token rejected
    const tampered = verifyMeasureToken(`${minted.token}x`, secret, store, now + 1000);
    expect(tampered.ok).toBe(false);

    // Expired after 10 minutes
    const expired = verifyMeasureToken(minted.token, secret, store, now + 601_000);
    expect(expired).toEqual({ ok: false, reason: "expired" });

    // Consumed once -> replay blocked
    store.markConsumed(minted.jti, now + 600_000, now);
    const replayed = verifyMeasureToken(minted.token, secret, store, now + 2000);
    expect(replayed).toEqual({ ok: false, reason: "already_used" });
  });

  it("zeroes photo buffer immediately in RAM and blocks SSRF photo URLs", () => {
    const png = createSyntheticPngBuffer(400, 600);
    const result = estimateMeasurementsInMemory(
      { height_cm: 176, weight_kg: 74, gender: "male" },
      png,
    );

    expect(result.photo_discarded).toBe(true);
    expect(result.image_format).toBe("png");
    expect(result.measurements.chest_cm).toBeGreaterThan(80);
    expect(result.measurements.waist_cm).toBeGreaterThan(65);
    // Buffer was zeroed in memory
    expect(png.every((b) => b === 0)).toBe(true);

    // SSRF checks
    expect(validatePhotoUrl("http://example.com/a.jpg").ok).toBe(false);
    expect(validatePhotoUrl("https://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validatePhotoUrl("https://127.0.0.1/photo.png").ok).toBe(false);
    expect(validatePhotoUrl("https://192.168.1.10/photo.png").ok).toBe(false);
    expect(validatePhotoUrl("https://cdn.example.com/temp-photo.jpg").ok).toBe(true);
  });

  it("tool Layer 1 processes base64 photo in memory, saves cm only, and recommends size", async () => {
    const fake = createFakeAdapter(true);
    const tool = createEstimateMeasurementsFromPhotoTool(fake.adapter, {
      baseUrl: "https://mcp.omafit.co",
      tokenSecret: "secret-123",
    });

    const pngB64 = createSyntheticPngBuffer(400, 600).toString("base64");
    const res = await tool.handler(
      {
        height_cm: 175,
        weight_kg: 73,
        gender: "male",
        photo_base64: pngB64,
        garment_category: "tops",
        unit: "cm",
        size_chart: [
          { size: "S", chest: "88-93", waist: "74-79" },
          { size: "M", chest: "94-100", waist: "80-86" },
          { size: "L", chest: "101-108", waist: "87-94" },
        ],
      },
      { shopperId: "shopper-42", scopes: ["measurements:write"], clientId: "chatgpt" },
    );

    expect(res.isError).toBeUndefined();
    expect(res.structuredContent?.mode).toBe("in_memory_photo");
    expect(res.structuredContent?.photo_discarded).toBe(true);
    expect(res.structuredContent?.recommendation).toBeTruthy();

    // Zero photo bytes/URLs stored in DB patches or logs
    expect(JSON.stringify(fake.savedPatches)).not.toContain(pngB64.slice(0, 12));
    expect(JSON.stringify(fake.logs)).not.toContain(pngB64.slice(0, 12));
  });

  it("tool Layer 2 returns 1-click /measure/:token link when client does not send a photo", async () => {
    const fake = createFakeAdapter(true);
    const tool = createEstimateMeasurementsFromPhotoTool(fake.adapter, {
      baseUrl: "https://mcp.omafit.co",
      tokenSecret: "secret-123",
    });

    const res = await tool.handler(
      { unit: "cm" },
      { shopperId: "shopper-42", scopes: ["measurements:write"], clientId: "muse" },
    );

    expect(res.isError).toBeUndefined();
    expect(res.structuredContent?.mode).toBe("capture_link");
    expect(String(res.structuredContent?.capture_url)).toMatch(
      /^https:\/\/mcp\.omafit\.co\/measure\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    );
    expect(res.structuredContent?.photo_retention).toBe("immediate_discard");
  });

  it("handles GET/POST /measure/:token end-to-end with single-use replay protection", async () => {
    const fake = createFakeAdapter(true);
    const tokenStore = new InMemoryMeasureTokenStore();
    const secret = "service-role-secret";
    const config: McpServerConfig = {
      baseUrl: "http://127.0.0.1:0",
      port: 0,
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon",
      supabaseServiceRoleKey: secret,
      authCodeTtlSeconds: 300,
      accessTokenTtlSeconds: 900,
      refreshTokenTtlSeconds: 3600,
      consentVersion: "2026-12-26-v1",
    };

    const handler = createMcpHttpHandler({
      config,
      store: new InMemoryMcpStore(),
      identityProvider: new InMemoryIdentityProvider(),
      toolAdapter: fake.adapter,
      measureTokenStore: tokenStore,
    });
    activeServer = createServer(handler);
    await new Promise<void>((resolve) => activeServer!.listen(0, "127.0.0.1", resolve));
    const { port } = activeServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const minted = createMeasureToken({ shopperId: "shopper-99", clientId: "chatgpt" }, secret);

    // GET renders capture page with explicit immediate disposal notice
    const getRes = await fetch(`${baseUrl}/measure/${minted.token}`);
    expect(getRes.status).toBe(200);
    const html = await getRes.text();
    expect(html).toContain("descartada imediatamente");

    // POST saves numeric cm measurements and consumes token
    const pngB64 = createSyntheticPngBuffer(320, 480).toString("base64");
    const postRes = await fetch(`${baseUrl}/measure/${minted.token}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        height_cm: 165,
        weight_kg: 60,
        gender: "female",
        photo_base64: pngB64,
      }),
    });
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as Record<string, unknown>;
    expect(postJson.ok).toBe(true);
    expect(postJson.photo_discarded).toBe(true);
    expect(fake.savedPatches).toHaveLength(1);
    expect(JSON.stringify(fake.savedPatches)).not.toContain("photo");

    // Second POST with same token is rejected (410 Gone)
    const replayRes = await fetch(`${baseUrl}/measure/${minted.token}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ height_cm: 165, weight_kg: 60 }),
    });
    expect(replayRes.status).toBe(410);
  });

  it("includes explicit immediate photo disposal copy in /privacy and OAuth consent UI", () => {
    const privacyHtml = renderPrivacyPolicyPage();
    expect(privacyHtml).toContain("deleted immediately");
    expect(privacyHtml).toContain("model training");

    const consentHtml = renderOAuthAuthorizePage({
      clientId: "cli-1",
      clientName: "ChatGPT",
      redirectUri: "https://chatgpt.com/cb",
      state: "st",
      scope: "measurements:read",
      codeChallenge: "ch",
      codeChallengeMethod: "S256",
      csrfToken: "csrf",
      authenticatedShopperEmailMasked: "m***@omafit.co",
    });
    expect(consentHtml).toContain("deleted immediately");
  });
});
