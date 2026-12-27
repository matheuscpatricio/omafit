import type { McpServerConfig } from "./types.js";

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): McpServerConfig {
  const baseUrl = (env.MCP_BASE_URL || "https://mcp.omafit.co").trim().replace(/\/+$/, "");
  const port = parsePositiveInt(env.PORT, 3000);
  const supabaseUrl = (env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const supabaseAnonKey = (env.SUPABASE_ANON_KEY || "").trim();
  const supabaseServiceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || "").trim();

  if (!supabaseUrl) {
    throw new Error("Missing required environment variable: SUPABASE_URL");
  }
  if (!supabaseServiceRoleKey) {
    throw new Error("Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY");
  }

  return {
    baseUrl,
    port,
    supabaseUrl,
    supabaseAnonKey,
    supabaseServiceRoleKey,
    openaiAppsChallengeToken: env.OPENAI_APPS_CHALLENGE_TOKEN?.trim() || undefined,
    museChallengeToken: env.MUSE_CHALLENGE_TOKEN?.trim() || undefined,
    authCodeTtlSeconds: parsePositiveInt(env.OAUTH_AUTH_CODE_TTL_SECONDS, 300),
    accessTokenTtlSeconds: parsePositiveInt(env.OAUTH_ACCESS_TOKEN_TTL_SECONDS, 900),
    refreshTokenTtlSeconds: parsePositiveInt(env.OAUTH_REFRESH_TOKEN_TTL_SECONDS, 2592000),
    consentVersion: (env.OAUTH_CONSENT_VERSION || "2026-12-26-v1").trim(),
  };
}
