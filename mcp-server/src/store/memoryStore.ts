import { randomUUID } from "node:crypto";
import type {
  AgentAccessLogInput,
  McpStore,
  OAuthClientRecord,
  OAuthCodeRecord,
  OAuthTokenRecord,
  ShopperAuthResult,
  ShopperIdentityProvider,
} from "../types.js";

export class InMemoryMcpStore implements McpStore {
  readonly clients = new Map<string, OAuthClientRecord>();
  readonly codes = new Map<string, OAuthCodeRecord>();
  readonly tokens = new Map<string, OAuthTokenRecord>();
  readonly activeShoppers = new Set<string>();
  readonly consents = new Map<string, Array<{ status: "granted" | "revoked"; createdAt: string }>>();
  readonly accessLogs: AgentAccessLogInput[] = [];

  addShopper(shopperId: string, initialConsent?: "granted" | "revoked"): void {
    this.activeShoppers.add(shopperId);
    if (initialConsent) {
      this.consents.set(shopperId, [{ status: initialConsent, createdAt: new Date().toISOString() }]);
    }
  }

  deactivateShopper(shopperId: string): void {
    this.activeShoppers.delete(shopperId);
  }

  async createOAuthClient(input: Omit<OAuthClientRecord, "createdAt">): Promise<OAuthClientRecord> {
    const record: OAuthClientRecord = { ...input, createdAt: new Date().toISOString() };
    this.clients.set(record.clientId, record);
    return record;
  }

  async getOAuthClient(clientId: string): Promise<OAuthClientRecord | null> {
    return this.clients.get(clientId) ?? null;
  }

  async createAuthorizationCode(input: Omit<OAuthCodeRecord, "consumedAt">): Promise<void> {
    this.codes.set(input.codeHash, { ...input, consumedAt: null });
  }

  async consumeAuthorizationCode(codeHash: string): Promise<OAuthCodeRecord | null> {
    const existing = this.codes.get(codeHash);
    if (!existing || existing.consumedAt !== null) {
      return null;
    }
    const updated: OAuthCodeRecord = { ...existing, consumedAt: new Date().toISOString() };
    this.codes.set(codeHash, updated);
    return updated;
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
    const now = new Date().toISOString();
    const accessId = randomUUID();
    const refreshId = randomUUID();

    this.tokens.set(input.accessTokenHash, {
      id: accessId,
      tokenHash: input.accessTokenHash,
      tokenType: "access",
      familyId: input.familyId,
      clientId: input.clientId,
      shopperId: input.shopperId,
      scope: input.scope,
      resource: input.resource,
      expiresAt: input.accessExpiresAt,
      revokedAt: null,
      createdAt: now,
      lastUsedAt: null,
    });

    this.tokens.set(input.refreshTokenHash, {
      id: refreshId,
      tokenHash: input.refreshTokenHash,
      tokenType: "refresh",
      familyId: input.familyId,
      clientId: input.clientId,
      shopperId: input.shopperId,
      scope: input.scope,
      resource: input.resource,
      expiresAt: input.refreshExpiresAt,
      revokedAt: null,
      createdAt: now,
      lastUsedAt: null,
    });

    return { accessTokenId: accessId, refreshTokenId: refreshId };
  }

  async getTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null> {
    return this.tokens.get(tokenHash) ?? null;
  }

  async touchTokenLastUsed(tokenId: string): Promise<void> {
    for (const token of this.tokens.values()) {
      if (token.id === tokenId) {
        token.lastUsedAt = new Date().toISOString();
      }
    }
  }

  async revokeTokenByHash(tokenHash: string): Promise<OAuthTokenRecord | null> {
    const token = this.tokens.get(tokenHash);
    if (!token || token.revokedAt !== null) {
      return null;
    }
    token.revokedAt = new Date().toISOString();
    return token;
  }

  async revokeTokenFamily(familyId: string): Promise<void> {
    const now = new Date().toISOString();
    for (const token of this.tokens.values()) {
      if (token.familyId === familyId && token.revokedAt === null) {
        token.revokedAt = now;
      }
    }
  }

  async isShopperActive(shopperId: string): Promise<boolean> {
    return this.activeShoppers.has(shopperId);
  }

  async hasAgenticShareConsent(shopperId: string): Promise<boolean> {
    const rows = this.consents.get(shopperId);
    if (!rows || rows.length === 0) {
      return false;
    }
    return rows[rows.length - 1].status === "granted";
  }

  async recordAgenticShareConsent(input: {
    shopperId: string;
    status: "granted" | "revoked";
    consentVersion: string;
    source: string;
  }): Promise<void> {
    const list = this.consents.get(input.shopperId) ?? [];
    list.push({ status: input.status, createdAt: new Date().toISOString() });
    this.consents.set(input.shopperId, list);
  }

  async logAgentAccess(entry: AgentAccessLogInput): Promise<void> {
    this.accessLogs.push(entry);
  }
}

export class InMemoryIdentityProvider implements ShopperIdentityProvider {
  private readonly tokens = new Map<string, ShopperAuthResult>();
  private readonly passwords = new Map<string, { password: string; result: ShopperAuthResult }>();

  registerToken(accessToken: string, result: ShopperAuthResult): void {
    this.tokens.set(accessToken, result);
  }

  registerPassword(email: string, password: string, result: ShopperAuthResult): void {
    this.passwords.set(email.toLowerCase(), { password, result });
  }

  async authenticateWithAccessToken(supabaseAccessToken: string): Promise<ShopperAuthResult | null> {
    return this.tokens.get(supabaseAccessToken) ?? null;
  }

  async authenticateWithPassword(email: string, password: string): Promise<ShopperAuthResult | null> {
    const found = this.passwords.get(email.toLowerCase());
    if (!found || found.password !== password) {
      return null;
    }
    return found.result;
  }
}
