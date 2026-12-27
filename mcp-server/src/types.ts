import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export type AgentAccessOutcome = "allowed" | "consent_denied" | "unauthorized" | "error";

export interface McpServerConfig {
  baseUrl: string;
  port: number;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  openaiAppsChallengeToken?: string;
  museChallengeToken?: string;
  authCodeTtlSeconds: number;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  consentVersion: string;
}

export interface OAuthClientRecord {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  tokenEndpointAuthMethod: "none" | "client_secret_post" | "client_secret_basic";
  scope: string;
  isActive: boolean;
  createdAt: string;
}

export interface OAuthCodeRecord {
  codeHash: string;
  clientId: string;
  shopperId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  resource: string | null;
  expiresAt: string;
  consumedAt: string | null;
}

export interface OAuthTokenRecord {
  id: string;
  tokenHash: string;
  tokenType: "access" | "refresh";
  familyId: string;
  clientId: string;
  shopperId: string;
  scope: string;
  resource: string | null;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AgentAccessLogInput {
  shopperId: string | null;
  clientId: string | null;
  tokenId: string | null;
  toolName: string;
  outcome: AgentAccessOutcome;
  metadata?: Record<string, unknown>;
}

/**
 * Authenticated, PII-free request context passed into every MCP tool.
 * Never includes shopper email, phone, or photo URLs.
 */
export interface McpAuthContext {
  shopperId: string;
  clientId: string;
  tokenId: string;
  scopes: string[];
  requestId: string;
  logAccess: (
    toolName: string,
    outcome: AgentAccessOutcome,
    metadata?: Record<string, unknown>,
  ) => Promise<void>;
}

export type ToolRegistrar = (server: McpServer, auth: McpAuthContext) => void;

export interface AuthorizePageParams {
  clientId: string;
  clientName: string;
  redirectUri: string;
  scope: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  resource?: string;
  errorMessage?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}

export type AuthorizePageRenderer = (params: AuthorizePageParams) => string;

export interface ShopperAuthResult {
  shopperId: string;
  authUserId: string;
}

export interface ShopperIdentityProvider {
  authenticateWithAccessToken(supabaseAccessToken: string): Promise<ShopperAuthResult | null>;
  authenticateWithPassword(email: string, password: string): Promise<ShopperAuthResult | null>;
}

export interface McpStore {
  createOAuthClient(input: Omit<OAuthClientRecord, "createdAt">): Promise<OAuthClientRecord>;
  getOAuthClient(clientId: string): Promise<OAuthClientRecord | null>;

  createAuthorizationCode(input: Omit<OAuthCodeRecord, "consumedAt">): Promise<void>;
  consumeAuthorizationCode(codeHash: string): Promise<OAuthCodeRecord | null>;

  createTokenPair(input: {
    familyId: string;
    clientId: string;
    shopperId: string;
    scope: string;
    resource: string | null;
    accessTokenHash: string;
    accessExpiresAt: string;
    refreshTokenHash: string;
    refreshExpiresAt: string;
  }): Promise<{ accessTokenId: string; refreshTokenId: string }>;

  getTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null>;
  touchTokenLastUsed(tokenId: string): Promise<void>;
  revokeTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null>;
  revokeTokenFamily(familyId: string): Promise<void>;

  isShopperActive(shopperId: string): Promise<boolean>;
  hasAgenticShareConsent(shopperId: string): Promise<boolean>;
  recordAgenticShareConsent(input: {
    shopperId: string;
    status: "granted" | "revoked";
    consentVersion: string;
    source: string;
    ipHash?: string | null;
    userAgentHash?: string | null;
  }): Promise<void>;

  logAgentAccess(entry: AgentAccessLogInput): Promise<void>;
}
