import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createMcpHttpHandler } from "../src/app.js";
import { sha256Base64Url } from "../src/oauth/crypto.js";
import { InMemoryIdentityProvider, InMemoryMcpStore } from "../src/store/memoryStore.js";
import type { McpServerConfig, ToolRegistrar } from "../src/types.js";

interface TestHarness {
  server: Server;
  baseUrl: string;
  store: InMemoryMcpStore;
  identity: InMemoryIdentityProvider;
  close: () => Promise<void>;
}

async function startHarness(opts?: {
  openaiAppsChallengeToken?: string;
  museChallengeToken?: string;
  registerTools?: ToolRegistrar;
}): Promise<TestHarness> {
  const store = new InMemoryMcpStore();
  const identity = new InMemoryIdentityProvider();

  let baseUrl = "http://127.0.0.1:0";
  const config: McpServerConfig = {
    baseUrl,
    port: 0,
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "anon-key",
    supabaseServiceRoleKey: "service-role-key",
    openaiAppsChallengeToken: opts?.openaiAppsChallengeToken,
    museChallengeToken: opts?.museChallengeToken,
    authCodeTtlSeconds: 300,
    accessTokenTtlSeconds: 900,
    refreshTokenTtlSeconds: 3600,
    consentVersion: "2026-12-26-v1",
  };

  const server = createServer((req, res) => {
    const handler = createMcpHttpHandler({
      config: { ...config, baseUrl },
      store,
      identityProvider: identity,
      registerTools: opts?.registerTools,
    });
    handler(req, res);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    server,
    baseUrl,
    store,
    identity,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

let activeHarness: TestHarness | null = null;

afterEach(async () => {
  if (activeHarness) {
    await activeHarness.close();
    activeHarness = null;
  }
});

async function registerDcrClient(
  baseUrl: string,
  overrides: Record<string, unknown> = {},
): Promise<{ client_id: string; client_secret?: string; redirect_uris: string[] }> {
  const res = await fetch(`${baseUrl}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "ChatGPT Test Connector",
      redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
      token_endpoint_auth_method: "none",
      ...overrides,
    }),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { client_id: string; client_secret?: string; redirect_uris: string[] };
}

describe("Omafit Remote MCP OAuth 2.1 + Streamable HTTP Infrastructure", () => {
  it("exposes /health, /healthz, RFC 9728/8414 .well-known metadata, and OpenAI challenge", async () => {
    activeHarness = await startHarness({ openaiAppsChallengeToken: "openai-verify-xyz-123" });
    const { baseUrl } = activeHarness;

    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, service: "omafit-mcp" });

    const prm = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`);
    expect(prm.status).toBe(200);
    const prmJson = (await prm.json()) as Record<string, unknown>;
    expect(prmJson.resource).toBe(`${baseUrl}/mcp`);
    expect(prmJson.authorization_servers).toEqual([baseUrl]);

    const asm = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
    expect(asm.status).toBe(200);
    const asmJson = (await asm.json()) as Record<string, unknown>;
    expect(asmJson.issuer).toBe(baseUrl);
    expect(asmJson.authorization_endpoint).toBe(`${baseUrl}/oauth/authorize`);
    expect(asmJson.token_endpoint).toBe(`${baseUrl}/oauth/token`);
    expect(asmJson.registration_endpoint).toBe(`${baseUrl}/oauth/register`);
    expect(asmJson.revocation_endpoint).toBe(`${baseUrl}/oauth/revoke`);
    expect(asmJson.code_challenge_methods_supported).toEqual(["S256"]);

    const challenge = await fetch(`${baseUrl}/.well-known/openai-apps-challenge`);
    expect(challenge.status).toBe(200);
    expect(await challenge.text()).toBe("openai-verify-xyz-123");
  });

  it("returns 404 on /.well-known/openai-apps-challenge when env token is unset", async () => {
    activeHarness = await startHarness();
    const res = await fetch(`${activeHarness.baseUrl}/.well-known/openai-apps-challenge`);
    expect(res.status).toBe(404);
  });

  it("serves /.well-known/muse-challenge/<token> with the exact challenge body for the configured token", async () => {
    const token = "949adbab36acb1dad1641b0ef46c3049aa9f5b87ae946090b67a9ed400b48fc7";
    activeHarness = await startHarness({ museChallengeToken: token });
    const res = await fetch(activeHarness.baseUrl + "/.well-known/muse-challenge/" + token, {
      redirect: "manual",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("muse-challenge=" + token);
  });

  it("returns 404 on /.well-known/muse-challenge/<token> when the token mismatches or is unset", async () => {
    const token = "949adbab36acb1dad1641b0ef46c3049aa9f5b87ae946090b67a9ed400b48fc7";
    activeHarness = await startHarness({ museChallengeToken: token });
    const mismatch = await fetch(activeHarness.baseUrl + "/.well-known/muse-challenge/deadbeef");
    expect(mismatch.status).toBe(404);
    const prefix = await fetch(activeHarness.baseUrl + "/.well-known/muse-challenge/" + token + "00");
    expect(prefix.status).toBe(404);
    await activeHarness.close();

    activeHarness = await startHarness();
    const unset = await fetch(activeHarness.baseUrl + "/.well-known/muse-challenge/" + token);
    expect(unset.status).toBe(404);
  });

  it("validates DCR redirect_uris and rejects insecure schemes", async () => {
    activeHarness = await startHarness();
    const bad = await fetch(`${activeHarness.baseUrl}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Bad Client",
        redirect_uris: ["http://evil.example.com/cb"],
      }),
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe("invalid_redirect_uri");

    const local = await registerDcrClient(activeHarness.baseUrl, {
      redirect_uris: ["http://localhost:8787/callback"],
    });
    expect(local.client_id).toMatch(/^omf_cli_/);
  });

  it("completes full OAuth 2.1 + PKCE S256 flow, enforces single-use codes and hashes tokens", async () => {
    const testTools: ToolRegistrar = (server, auth) => {
      server.registerTool(
        "echo_context",
        {
          description: "Returns sanitized auth context for testing",
          inputSchema: { note: z.string().optional() },
          annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
        },
        async ({ note }) => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                shopperId: auth.shopperId,
                clientId: auth.clientId,
                scopes: auth.scopes,
                note: note ?? null,
              }),
            },
          ],
        }),
      );
    };

    activeHarness = await startHarness({ registerTools: testTools });
    const { baseUrl, store, identity } = activeHarness;

    const shopperId = "11111111-1111-4111-8111-111111111111";
    store.addShopper(shopperId);
    identity.registerPassword("reviewer@omafit.co", "demo-pass-123", {
      shopperId,
      authUserId: "auth-user-1",
    });

    const client = await registerDcrClient(baseUrl);
    const redirectUri = client.redirect_uris[0];
    const codeVerifier = "a".repeat(64);
    const codeChallenge = sha256Base64Url(codeVerifier);

    // 1. GET /oauth/authorize renders HTML login/consent page
    const authGet = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256&scope=measurements:read&state=st_123`,
      { redirect: "manual" },
    );
    expect(authGet.status).toBe(200);
    expect(await authGet.text()).toContain("ChatGPT Test Connector");

    // 2. POST /oauth/authorize with reviewer email/password + consent returns code
    const authPost = await fetch(`${baseUrl}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        scope: "measurements:read",
        state: "st_123",
        email: "reviewer@omafit.co",
        password: "demo-pass-123",
        consent_agentic_share: "true",
        decision: "approve",
      }),
      redirect: "manual",
    });
    expect(authPost.status).toBe(302);
    const location = new URL(authPost.headers.get("location") || "");
    const code = location.searchParams.get("code") || "";
    expect(code).toMatch(/^omf_code_/);
    expect(location.searchParams.get("state")).toBe("st_123");

    // Consent recorded in shopper_consents
    expect(await store.hasAgenticShareConsent(shopperId)).toBe(true);

    // 3. Wrong PKCE code_verifier fails (and consumes single-use code)
    const badPkce = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code,
        code_verifier: "b".repeat(64),
      }),
    });
    expect(badPkce.status).toBe(400);
    expect(((await badPkce.json()) as { error: string }).error).toBe("invalid_grant");

    // Replaying the same code also fails
    const replay = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code,
        code_verifier: codeVerifier,
      }),
    });
    expect(replay.status).toBe(400);

    // 4. Issue a fresh code via Supabase JWT token & exchange cleanly
    identity.registerToken("sb-jwt-token", { shopperId, authUserId: "auth-user-1" });
    const authPost2 = await fetch(`${baseUrl}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        scope: "measurements:read",
        state: "st_456",
        supabase_access_token: "sb-jwt-token",
        consent_agentic_share: "true",
        decision: "approve",
      }),
      redirect: "manual",
    });
    const code2 = new URL(authPost2.headers.get("location") || "").searchParams.get("code") || "";

    const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code: code2,
        code_verifier: codeVerifier,
      }),
    });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.headers.get("cache-control")).toBe("no-store");
    const tokens = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
    };
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.access_token).toMatch(/^omf_mcp_at_/);
    expect(tokens.refresh_token).toMatch(/^omf_mcp_rt_/);

    // Raw tokens are never stored as keys in oauth_tokens
    expect(store.tokens.has(tokens.access_token)).toBe(false);
    expect(store.tokens.has(tokens.refresh_token)).toBe(false);

    // 5. Unauthenticated /mcp returns 401 with RFC 9728 WWW-Authenticate header
    const unauthMcp = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(unauthMcp.status).toBe(401);
    expect(unauthMcp.headers.get("www-authenticate")).toContain(
      `resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
    );

    // 6. Authenticated /mcp tools/call works & logs to agent_access_log
    const mcpCall = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokens.access_token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "echo_context", arguments: { note: "hello" } },
      }),
    });
    expect(mcpCall.status).toBe(200);
    expect(mcpCall.headers.get("cache-control")).toBe("no-store");
    const callJson = (await mcpCall.json()) as {
      result: { content: Array<{ text: string }> };
    };
    const payload = JSON.parse(callJson.result.content[0].text) as Record<string, unknown>;
    expect(payload.shopperId).toBe(shopperId);
    expect(payload.clientId).toBe(client.client_id);
    expect(payload.email).toBeUndefined();
    expect(store.accessLogs.some((l) => l.toolName === "echo_context" && l.outcome === "allowed")).toBe(
      true,
    );

    // 7. Revoking agentic_measurements_share immediately blocks /mcp with 403 consent_required
    await store.recordAgenticShareConsent({
      shopperId,
      status: "revoked",
      consentVersion: "2026-12-26-v1",
      source: "shopper_settings",
    });

    const deniedMcp = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokens.access_token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }),
    });
    expect(deniedMcp.status).toBe(403);
    expect(((await deniedMcp.json()) as { error: string }).error).toBe("consent_required");
    expect(store.accessLogs.some((l) => l.outcome === "consent_denied")).toBe(true);
  });

  it("rotates refresh tokens, detects refresh reuse, and supports RFC 7009 revocation", async () => {
    activeHarness = await startHarness();
    const { baseUrl, store, identity } = activeHarness;

    const shopperId = "22222222-2222-4222-8222-222222222222";
    store.addShopper(shopperId);
    identity.registerToken("jwt-2", { shopperId, authUserId: "auth-2" });

    const client = await registerDcrClient(baseUrl);
    const redirectUri = client.redirect_uris[0];
    const verifier = "v".repeat(64);
    const challenge = sha256Base64Url(verifier);

    const authRes = await fetch(`${baseUrl}/oauth/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client.client_id,
        redirect_uri: redirectUri,
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: "measurements:read",
        supabase_access_token: "jwt-2",
        consent_agentic_share: "true",
      }),
      redirect: "manual",
    });
    const code = new URL(authRes.headers.get("location") || "").searchParams.get("code") || "";

    const initial = (await (
      await fetch(`${baseUrl}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: client.client_id,
          redirect_uri: redirectUri,
          code,
          code_verifier: verifier,
        }),
      })
    ).json()) as { access_token: string; refresh_token: string };

    // Rotate refresh token
    const rotatedRes = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: initial.refresh_token,
      }),
    });
    expect(rotatedRes.status).toBe(200);
    const rotated = (await rotatedRes.json()) as { access_token: string; refresh_token: string };
    expect(rotated.refresh_token).not.toBe(initial.refresh_token);

    // Reusing old refresh token triggers family revocation
    const reuseRes = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client.client_id,
        refresh_token: initial.refresh_token,
      }),
    });
    expect(reuseRes.status).toBe(400);

    // Newly rotated access token is now revoked as part of the family
    const afterReuse = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${rotated.access_token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(afterReuse.status).toBe(401);

    // Explicit /oauth/revoke returns 200 OK
    const revokeRes = await fetch(`${baseUrl}/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: client.client_id,
        token: initial.access_token,
      }),
    });
    expect(revokeRes.status).toBe(200);
  });
});
