import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  AgentAccessLogInput,
  McpServerConfig,
  McpStore,
  OAuthClientRecord,
  OAuthCodeRecord,
  OAuthTokenRecord,
  ShopperAuthResult,
  ShopperIdentityProvider,
} from "../types.js";

function mapClientRow(row: Record<string, unknown>): OAuthClientRecord {
  return {
    clientId: String(row.client_id),
    clientSecretHash: row.client_secret_hash ? String(row.client_secret_hash) : null,
    clientName: String(row.client_name),
    redirectUris: Array.isArray(row.redirect_uris) ? row.redirect_uris.map(String) : [],
    grantTypes: Array.isArray(row.grant_types) ? row.grant_types.map(String) : [],
    responseTypes: Array.isArray(row.response_types) ? row.response_types.map(String) : [],
    tokenEndpointAuthMethod: row.token_endpoint_auth_method as OAuthClientRecord["tokenEndpointAuthMethod"],
    scope: String(row.scope),
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

function mapCodeRow(row: Record<string, unknown>): OAuthCodeRecord {
  return {
    codeHash: String(row.code_hash),
    clientId: String(row.client_id),
    shopperId: String(row.shopper_id),
    redirectUri: String(row.redirect_uri),
    scope: String(row.scope),
    codeChallenge: String(row.code_challenge),
    codeChallengeMethod: "S256",
    resource: row.resource ? String(row.resource) : null,
    expiresAt: String(row.expires_at),
    consumedAt: row.consumed_at ? String(row.consumed_at) : null,
  };
}

function mapTokenRow(row: Record<string, unknown>): OAuthTokenRecord {
  return {
    id: String(row.id),
    tokenHash: String(row.token_hash),
    tokenType: row.token_type as "access" | "refresh",
    familyId: String(row.family_id),
    clientId: String(row.client_id),
    shopperId: String(row.shopper_id),
    scope: String(row.scope),
    resource: row.resource ? String(row.resource) : null,
    expiresAt: String(row.expires_at),
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    createdAt: String(row.created_at),
    lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
  };
}

export class SupabaseMcpStore implements McpStore {
  private readonly db: SupabaseClient;

  constructor(config: Pick<McpServerConfig, "supabaseUrl" | "supabaseServiceRoleKey">) {
    this.db = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  async createOAuthClient(input: Omit<OAuthClientRecord, "createdAt">): Promise<OAuthClientRecord> {
    const { data, error } = await this.db
      .from("oauth_clients")
      .insert({
        client_id: input.clientId,
        client_secret_hash: input.clientSecretHash,
        client_name: input.clientName,
        redirect_uris: input.redirectUris,
        grant_types: input.grantTypes,
        response_types: input.responseTypes,
        token_endpoint_auth_method: input.tokenEndpointAuthMethod,
        scope: input.scope,
        is_active: input.isActive,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new Error(`Failed to register OAuth client: ${error?.message || "unknown error"}`);
    }
    return mapClientRow(data as Record<string, unknown>);
  }

  async getOAuthClient(clientId: string): Promise<OAuthClientRecord | null> {
    const { data, error } = await this.db
      .from("oauth_clients")
      .select("*")
      .eq("client_id", clientId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }
    return mapClientRow(data as Record<string, unknown>);
  }

  async createAuthorizationCode(input: Omit<OAuthCodeRecord, "consumedAt">): Promise<void> {
    const { error } = await this.db.from("oauth_authorization_codes").insert({
      code_hash: input.codeHash,
      client_id: input.clientId,
      shopper_id: input.shopperId,
      redirect_uri: input.redirectUri,
      scope: input.scope,
      code_challenge: input.codeChallenge,
      code_challenge_method: input.codeChallengeMethod,
      resource: input.resource,
      expires_at: input.expiresAt,
    });
    if (error) {
      throw new Error(`Failed to store authorization code: ${error.message}`);
    }
  }

  async consumeAuthorizationCode(codeHash: string): Promise<OAuthCodeRecord | null> {
    const nowIso = new Date().toISOString();
    const { data, error } = await this.db
      .from("oauth_authorization_codes")
      .update({ consumed_at: nowIso })
      .eq("code_hash", codeHash)
      .is("consumed_at", null)
      .select("*")
      .maybeSingle();

    if (error || !data) {
      return null;
    }
    return mapCodeRow(data as Record<string, unknown>);
  }

  async createTokenPair(input: {
    familyId: string;
    clientId: string;
    shopperId: string;
    scope: string;
    resource: string | null;
    accessTokenHash: string;
    accessExpiresAt: string;
    refreshTokenHash: string;
    refreshExpiresAt: string;
  }): Promise<{ accessTokenId: string; refreshTokenId: string }> {
    const { data, error } = await this.db
      .from("oauth_tokens")
      .insert([
        {
          token_hash: input.accessTokenHash,
          token_type: "access",
          family_id: input.familyId,
          client_id: input.clientId,
          shopper_id: input.shopperId,
          scope: input.scope,
          resource: input.resource,
          expires_at: input.accessExpiresAt,
        },
        {
          token_hash: input.refreshTokenHash,
          token_type: "refresh",
          family_id: input.familyId,
          client_id: input.clientId,
          shopper_id: input.shopperId,
          scope: input.scope,
          resource: input.resource,
          expires_at: input.refreshExpiresAt,
        },
      ])
      .select("id, token_type");

    if (error || !data || data.length !== 2) {
      throw new Error(`Failed to persist OAuth token pair: ${error?.message || "unknown error"}`);
    }

    const access = data.find((r) => r.token_type === "access");
    const refresh = data.find((r) => r.token_type === "refresh");
    if (!access || !refresh) {
      throw new Error("Incomplete token pair persisted");
    }
    return { accessTokenId: String(access.id), refreshTokenId: String(refresh.id) };
  }

  async getTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null> {
    const { data, error } = await this.db
      .from("oauth_tokens")
      .select("*")
      .eq("token_hash", tokenHash)
      .maybeSingle();

    if (error || !data) {
      return null;
    }
    return mapTokenRow(data as Record<string, unknown>);
  }

  async touchTokenLastUsed(tokenId: string): Promise<void> {
    await this.db
      .from("oauth_tokens")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", tokenId);
  }

  async revokeTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null> {
    const { data, error } = await this.db
      .from("oauth_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("token_hash", tokenHash)
      .is("revoked_at", null)
      .select("*")
      .maybeSingle();

    if (error || !data) {
      return null;
    }
    return mapTokenRow(data as Record<string, unknown>);
  }

  async revokeTokenFamily(familyId: string): Promise<void> {
    await this.db
      .from("oauth_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("family_id", familyId)
      .is("revoked_at", null);
  }

  async isShopperActive(shopperId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from("shoppers")
      .select("id")
      .eq("id", shopperId)
      .is("deleted_at", null)
      .maybeSingle();

    return !error && Boolean(data);
  }

  async hasAgenticShareConsent(shopperId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from("shopper_consents")
      .select("status")
      .eq("shopper_id", shopperId)
      .eq("scope", "agentic_measurements_share")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !data) {
      return false;
    }
    return data.status === "granted";
  }

  async recordAgenticShareConsent(input: {
    shopperId: string;
    status: "granted" | "revoked";
    consentVersion: string;
    source: string;
    ipHash?: string | null;
    userAgentHash?: string | null;
  }): Promise<void> {
    const { error } = await this.db.from("shopper_consents").insert({
      shopper_id: input.shopperId,
      scope: "agentic_measurements_share",
      status: input.status,
      consent_version: input.consentVersion,
      shop_domain: null,
      platform: "omafit",
      source: input.source,
      ip_hash: input.ipHash ?? null,
      user_agent_hash: input.userAgentHash ?? null,
    });
    if (error) {
      throw new Error(`Failed to record agentic consent: ${error.message}`);
    }
  }

  async logAgentAccess(entry: AgentAccessLogInput): Promise<void> {
    await this.db.from("agent_access_log").insert({
      shopper_id: entry.shopperId,
      client_id: entry.clientId,
      token_id: entry.tokenId,
      tool_name: entry.toolName,
      outcome: entry.outcome,
      metadata: entry.metadata ?? {},
    });
  }
}

export class SupabaseIdentityProvider implements ShopperIdentityProvider {
  private readonly admin: SupabaseClient;
  private readonly authClient: SupabaseClient;

  constructor(config: Pick<McpServerConfig, "supabaseUrl" | "supabaseAnonKey" | "supabaseServiceRoleKey">) {
    this.admin = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    this.authClient = createClient(
      config.supabaseUrl,
      config.supabaseAnonKey || config.supabaseServiceRoleKey,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  }

  private async resolveShopperId(authUserId: string): Promise<string | null> {
    const { data, error } = await this.admin
      .from("shoppers")
      .select("id")
      .eq("auth_user_id", authUserId)
      .is("deleted_at", null)
      .maybeSingle();

    if (error || !data) {
      return null;
    }
    return String(data.id);
  }

  async authenticateWithAccessToken(supabaseAccessToken: string): Promise<ShopperAuthResult | null> {
    const { data, error } = await this.admin.auth.getUser(supabaseAccessToken);
    if (error || !data?.user?.id) {
      return null;
    }
    const shopperId = await this.resolveShopperId(data.user.id);
    if (!shopperId) {
      return null;
    }
    return { shopperId, authUserId: data.user.id };
  }

  async authenticateWithPassword(email: string, password: string): Promise<ShopperAuthResult | null> {
    const { data, error } = await this.authClient.auth.signInWithPassword({ email, password });
    if (error || !data?.user?.id) {
      return null;
    }
    const shopperId = await this.resolveShopperId(data.user.id);
    if (!shopperId) {
      return null;
    }
    return { shopperId, authUserId: data.user.id };
  }
}
