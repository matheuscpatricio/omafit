import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { AgentAccessOutcome, McpAuthContext, McpServerConfig, McpStore } from "../types.js";
import { sha256Hex } from "./crypto.js";
import { buildWwwAuthenticateHeader } from "./metadata.js";

export type BearerAuthResult =
  | { ok: true; auth: McpAuthContext }
  | {
      ok: false;
      status: 401 | 403;
      headers: Record<string, string>;
      body: { error: string; error_description: string };
    };

export async function authenticateMcpBearer(
  req: IncomingMessage,
  config: McpServerConfig,
  store: McpStore,
): Promise<BearerAuthResult> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      status: 401,
      headers: {
        "www-authenticate": buildWwwAuthenticateHeader(
          config.baseUrl,
          "invalid_token",
          "Missing Bearer access token",
        ),
      },
      body: {
        error: "invalid_token",
        error_description: "Missing Bearer access token",
      },
    };
  }

  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    return {
      ok: false,
      status: 401,
      headers: {
        "www-authenticate": buildWwwAuthenticateHeader(
          config.baseUrl,
          "invalid_token",
          "Empty Bearer access token",
        ),
      },
      body: {
        error: "invalid_token",
        error_description: "Empty Bearer access token",
      },
    };
  }

  const token = await store.getTokenByHash(sha256Hex(rawToken));
  if (
    !token ||
    token.tokenType !== "access" ||
    token.revokedAt !== null ||
    new Date(token.expiresAt).getTime() <= Date.now()
  ) {
    await store.logAgentAccess({
      shopperId: token?.shopperId ?? null,
      clientId: token?.clientId ?? null,
      tokenId: token?.id ?? null,
      toolName: "mcp.auth",
      outcome: "unauthorized",
      metadata: { reason: "token_invalid_expired_or_revoked" },
    });
    return {
      ok: false,
      status: 401,
      headers: {
        "www-authenticate": buildWwwAuthenticateHeader(
          config.baseUrl,
          "invalid_token",
          "Access token is invalid, expired, or revoked",
        ),
      },
      body: {
        error: "invalid_token",
        error_description: "Access token is invalid, expired, or revoked",
      },
    };
  }

  const [client, shopperActive, consentGranted] = await Promise.all([
    store.getOAuthClient(token.clientId),
    store.isShopperActive(token.shopperId),
    store.hasAgenticShareConsent(token.shopperId),
  ]);

  if (!client || !client.isActive || !shopperActive) {
    await store.logAgentAccess({
      shopperId: token.shopperId,
      clientId: token.clientId,
      tokenId: token.id,
      toolName: "mcp.auth",
      outcome: "unauthorized",
      metadata: { reason: "client_or_shopper_inactive" },
    });
    return {
      ok: false,
      status: 401,
      headers: {
        "www-authenticate": buildWwwAuthenticateHeader(
          config.baseUrl,
          "invalid_token",
          "Client or shopper account is no longer active",
        ),
      },
      body: {
        error: "invalid_token",
        error_description: "Client or shopper account is no longer active",
      },
    };
  }

  if (!consentGranted) {
    await store.logAgentAccess({
      shopperId: token.shopperId,
      clientId: token.clientId,
      tokenId: token.id,
      toolName: "mcp.auth",
      outcome: "consent_denied",
      metadata: { scope: "agentic_measurements_share" },
    });
    return {
      ok: false,
      status: 403,
      headers: {},
      body: {
        error: "consent_required",
        error_description:
          "The shopper has revoked or not granted agentic_measurements_share consent",
      },
    };
  }

  await store.touchTokenLastUsed(token.id);

  const requestId = randomUUID();
  const auth: McpAuthContext = {
    shopperId: token.shopperId,
    clientId: token.clientId,
    tokenId: token.id,
    scopes: token.scope.split(/\s+/).filter(Boolean),
    requestId,
    logAccess: async (
      toolName: string,
      outcome: AgentAccessOutcome,
      metadata: Record<string, unknown> = {},
    ) => {
      await store.logAgentAccess({
        shopperId: token.shopperId,
        clientId: token.clientId,
        tokenId: token.id,
        toolName,
        outcome,
        metadata: { ...metadata, request_id: requestId },
      });
    },
  };

  return { ok: true, auth };
}
