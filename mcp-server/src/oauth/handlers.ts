import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type {
  AuthorizePageRenderer,
  McpServerConfig,
  McpStore,
  OAuthClientRecord,
  ShopperIdentityProvider,
} from "../types.js";
import {
  generateOpaqueToken,
  sha256Hex,
  timingSafeEqualString,
  verifyPkceS256,
} from "./crypto.js";
import { SUPPORTED_SCOPES } from "./metadata.js";

export interface HttpResponseResult {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface OAuthHandlerDeps {
  config: McpServerConfig;
  store: McpStore;
  identityProvider: ShopperIdentityProvider;
  renderAuthorizePage: AuthorizePageRenderer;
}

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  pragma: "no-cache",
};

function jsonResult(status: number, payload: unknown): HttpResponseResult {
  return {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      "content-type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(payload),
  };
}

function htmlResult(status: number, html: string): HttpResponseResult {
  return {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
    },
    body: html,
  };
}

function redirectResult(location: string): HttpResponseResult {
  return {
    status: 302,
    headers: {
      ...NO_STORE_HEADERS,
      location,
    },
    body: "",
  };
}

export function isAllowedRedirectUri(rawUri: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUri);
  } catch {
    return false;
  }
  if (parsed.hash) {
    return false;
  }
  if (parsed.protocol === "https:") {
    return Boolean(parsed.hostname);
  }
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  ) {
    return true;
  }
  return false;
}

function normalizeScope(rawScope: string | undefined): string {
  if (!rawScope || !rawScope.trim()) {
    return "measurements:read";
  }
  const requested = rawScope
    .trim()
    .split(/\s+/)
    .filter((s) => (SUPPORTED_SCOPES as readonly string[]).includes(s));
  if (requested.length === 0) {
    return "measurements:read";
  }
  return Array.from(new Set(requested)).join(" ");
}

function parseBasicAuth(req: IncomingMessage): { clientId: string; clientSecret: string } | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Basic ")) {
    return null;
  }
  const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  const idx = decoded.indexOf(":");
  if (idx <= 0) {
    return null;
  }
  return {
    clientId: decodeURIComponent(decoded.slice(0, idx)),
    clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
  };
}

function verifyClientAuth(
  client: OAuthClientRecord,
  providedSecret: string | undefined,
): boolean {
  if (client.tokenEndpointAuthMethod === "none") {
    return true;
  }
  if (!client.clientSecretHash || !providedSecret) {
    return false;
  }
  return timingSafeEqualString(sha256Hex(providedSecret), client.clientSecretHash);
}

function buildRedirectWithParams(
  redirectUri: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

function hashHeader(value: string | string[] | undefined): string | null {
  const str = Array.isArray(value) ? value[0] : value;
  if (!str || !str.trim()) return null;
  return sha256Hex(str.trim());
}

/**
 * POST /oauth/register (RFC 7591 Dynamic Client Registration)
 */
export async function handleDynamicClientRegistration(
  body: Record<string, unknown>,
  deps: OAuthHandlerDeps,
): Promise<HttpResponseResult> {
  const rawUris = body.redirect_uris;
  if (!Array.isArray(rawUris) || rawUris.length === 0) {
    return jsonResult(400, {
      error: "invalid_redirect_uri",
      error_description: "redirect_uris must be a non-empty array of valid HTTPS or localhost URIs",
    });
  }

  const redirectUris: string[] = [];
  for (const uri of rawUris) {
    if (typeof uri !== "string" || !isAllowedRedirectUri(uri)) {
      return jsonResult(400, {
        error: "invalid_redirect_uri",
        error_description: `Invalid redirect_uri: ${String(uri)}`,
      });
    }
    redirectUris.push(uri);
  }

  const clientName =
    typeof body.client_name === "string" && body.client_name.trim()
      ? body.client_name.trim().slice(0, 120)
      : "MCP Client";

  const authMethod =
    body.token_endpoint_auth_method === "client_secret_post" ||
    body.token_endpoint_auth_method === "client_secret_basic" ||
    body.token_endpoint_auth_method === "none"
      ? body.token_endpoint_auth_method
      : "none";

  const requestedGrants = Array.isArray(body.grant_types)
    ? body.grant_types.filter(
        (g): g is string => g === "authorization_code" || g === "refresh_token",
      )
    : ["authorization_code", "refresh_token"];
  const grantTypes =
    requestedGrants.length > 0 ? Array.from(new Set(requestedGrants)) : ["authorization_code"];

  const requestedResponseTypes = Array.isArray(body.response_types)
    ? body.response_types.filter((r): r is string => r === "code")
    : ["code"];
  const responseTypes = requestedResponseTypes.length > 0 ? requestedResponseTypes : ["code"];

  const scope = normalizeScope(typeof body.scope === "string" ? body.scope : undefined);
  const clientId = generateOpaqueToken("omf_cli_", 18);
  const clientSecret = authMethod === "none" ? null : generateOpaqueToken("omf_sec_", 24);
  const clientSecretHash = clientSecret ? sha256Hex(clientSecret) : null;

  const created = await deps.store.createOAuthClient({
    clientId,
    clientSecretHash,
    clientName,
    redirectUris,
    grantTypes,
    responseTypes,
    tokenEndpointAuthMethod: authMethod,
    scope,
    isActive: true,
  });

  const issuedAt = Math.floor(new Date(created.createdAt).getTime() / 1000);
  return jsonResult(201, {
    client_id: created.clientId,
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: issuedAt,
    client_name: created.clientName,
    redirect_uris: created.redirectUris,
    grant_types: created.grantTypes,
    response_types: created.responseTypes,
    token_endpoint_auth_method: created.tokenEndpointAuthMethod,
    scope: created.scope,
  });
}

/**
 * GET /oauth/authorize
 */
export async function handleAuthorizeGet(
  searchParams: URLSearchParams,
  deps: OAuthHandlerDeps,
): Promise<HttpResponseResult> {
  const clientId = (searchParams.get("client_id") || "").trim();
  const redirectUri = (searchParams.get("redirect_uri") || "").trim();
  const responseType = (searchParams.get("response_type") || "").trim();
  const codeChallenge = (searchParams.get("code_challenge") || "").trim();
  const codeChallengeMethod = (searchParams.get("code_challenge_method") || "").trim();
  const state = (searchParams.get("state") || "").trim();
  const resource = (searchParams.get("resource") || "").trim() || undefined;
  const scope = normalizeScope(searchParams.get("scope") || undefined);

  if (!clientId || !redirectUri) {
    return jsonResult(400, {
      error: "invalid_request",
      error_description: "client_id and redirect_uri are required",
    });
  }

  const client = await deps.store.getOAuthClient(clientId);
  if (!client || !client.isActive || !client.redirectUris.includes(redirectUri)) {
    return jsonResult(400, {
      error: "invalid_client",
      error_description: "Unknown client_id or unregistered redirect_uri",
    });
  }

  if (responseType !== "code") {
    return redirectResult(
      buildRedirectWithParams(redirectUri, {
        error: "unsupported_response_type",
        error_description: "Only response_type=code is supported",
        state,
      }),
    );
  }

  if (!codeChallenge || codeChallengeMethod !== "S256") {
    return redirectResult(
      buildRedirectWithParams(redirectUri, {
        error: "invalid_request",
        error_description: "PKCE with code_challenge_method=S256 is required",
        state,
      }),
    );
  }

  const html = deps.renderAuthorizePage({
    clientId: client.clientId,
    clientName: client.clientName,
    redirectUri,
    scope,
    state,
    codeChallenge,
    codeChallengeMethod: "S256",
    resource,
    supabaseUrl: deps.config.supabaseUrl,
    supabaseAnonKey: deps.config.supabaseAnonKey,
  });
  return htmlResult(200, html);
}

/**
 * POST /oauth/authorize
 */
export async function handleAuthorizePost(
  req: IncomingMessage,
  params: Record<string, string>,
  deps: OAuthHandlerDeps,
): Promise<HttpResponseResult> {
  const clientId = (params.client_id || "").trim();
  const redirectUri = (params.redirect_uri || "").trim();
  const codeChallenge = (params.code_challenge || "").trim();
  const codeChallengeMethod = (params.code_challenge_method || "").trim();
  const state = (params.state || "").trim();
  const resource = (params.resource || "").trim() || null;
  const scope = normalizeScope(params.scope);
  const decision = (params.decision || "approve").trim();

  if (!clientId || !redirectUri) {
    return jsonResult(400, {
      error: "invalid_request",
      error_description: "client_id and redirect_uri are required",
    });
  }

  const client = await deps.store.getOAuthClient(clientId);
  if (!client || !client.isActive || !client.redirectUris.includes(redirectUri)) {
    return jsonResult(400, {
      error: "invalid_client",
      error_description: "Unknown client_id or unregistered redirect_uri",
    });
  }

  if (!codeChallenge || codeChallengeMethod !== "S256") {
    return redirectResult(
      buildRedirectWithParams(redirectUri, {
        error: "invalid_request",
        error_description: "PKCE S256 is required",
        state,
      }),
    );
  }

  if (decision === "deny") {
    return redirectResult(
      buildRedirectWithParams(redirectUri, {
        error: "access_denied",
        error_description: "The user denied the authorization request",
        state,
      }),
    );
  }

  const consentAccepted =
    params.consent_agentic_share === "true" ||
    params.consent_agentic_share === "on" ||
    params.consent_agentic_share === "1";

  if (!consentAccepted) {
    const html = deps.renderAuthorizePage({
      clientId: client.clientId,
      clientName: client.clientName,
      redirectUri,
      scope,
      state,
      codeChallenge,
      codeChallengeMethod: "S256",
      resource: resource || undefined,
      errorMessage: "Você precisa autorizar o compartilhamento das suas medidas com este agente para continuar.",
      supabaseUrl: deps.config.supabaseUrl,
      supabaseAnonKey: deps.config.supabaseAnonKey,
    });
    return htmlResult(400, html);
  }

  const supabaseAccessToken = (params.supabase_access_token || "").trim();
  const email = (params.email || "").trim();
  const password = params.password || "";

  let shopperAuth = null;
  if (supabaseAccessToken) {
    shopperAuth = await deps.identityProvider.authenticateWithAccessToken(supabaseAccessToken);
  } else if (email && password) {
    shopperAuth = await deps.identityProvider.authenticateWithPassword(email, password);
  }

  if (!shopperAuth) {
    const html = deps.renderAuthorizePage({
      clientId: client.clientId,
      clientName: client.clientName,
      redirectUri,
      scope,
      state,
      codeChallenge,
      codeChallengeMethod: "S256",
      resource: resource || undefined,
      errorMessage: "Credenciais inválidas ou conta Omafit não encontrada.",
      supabaseUrl: deps.config.supabaseUrl,
      supabaseAnonKey: deps.config.supabaseAnonKey,
    });
    return htmlResult(401, html);
  }

  await deps.store.recordAgenticShareConsent({
    shopperId: shopperAuth.shopperId,
    status: "granted",
    consentVersion: deps.config.consentVersion,
    source: `mcp_oauth:${client.clientId}`,
    ipHash: hashHeader(req.headers["x-forwarded-for"] || req.socket.remoteAddress),
    userAgentHash: hashHeader(req.headers["user-agent"]),
  });

  const code = generateOpaqueToken("omf_code_", 24);
  const expiresAt = new Date(Date.now() + deps.config.authCodeTtlSeconds * 1000).toISOString();

  await deps.store.createAuthorizationCode({
    codeHash: sha256Hex(code),
    clientId: client.clientId,
    shopperId: shopperAuth.shopperId,
    redirectUri,
    scope,
    codeChallenge,
    codeChallengeMethod: "S256",
    resource,
    expiresAt,
  });

  return redirectResult(
    buildRedirectWithParams(redirectUri, {
      code,
      state,
    }),
  );
}

/**
 * POST /oauth/token (authorization_code with PKCE S256 + rotating refresh_token)
 */
export async function handleTokenPost(
  req: IncomingMessage,
  params: Record<string, string>,
  deps: OAuthHandlerDeps,
): Promise<HttpResponseResult> {
  const grantType = (params.grant_type || "").trim();
  const basic = parseBasicAuth(req);
  const clientId = (basic?.clientId || params.client_id || "").trim();
  const clientSecret = basic?.clientSecret || params.client_secret;

  if (!clientId) {
    return jsonResult(400, {
      error: "invalid_request",
      error_description: "client_id is required",
    });
  }

  const client = await deps.store.getOAuthClient(clientId);
  if (!client || !client.isActive || !verifyClientAuth(client, clientSecret)) {
    return jsonResult(401, {
      error: "invalid_client",
      error_description: "Client authentication failed",
    });
  }

  if (grantType === "authorization_code") {
    const code = (params.code || "").trim();
    const redirectUri = (params.redirect_uri || "").trim();
    const codeVerifier = (params.code_verifier || "").trim();
    const resource = (params.resource || "").trim() || null;

    if (!code || !redirectUri || !codeVerifier) {
      return jsonResult(400, {
        error: "invalid_request",
        error_description: "code, redirect_uri, and code_verifier are required",
      });
    }

    const record = await deps.store.consumeAuthorizationCode(sha256Hex(code));
    if (!record) {
      return jsonResult(400, {
        error: "invalid_grant",
        error_description: "Authorization code is invalid, expired, or already used",
      });
    }

    if (new Date(record.expiresAt).getTime() <= Date.now()) {
      return jsonResult(400, {
        error: "invalid_grant",
        error_description: "Authorization code has expired",
      });
    }

    if (record.clientId !== client.clientId || record.redirectUri !== redirectUri) {
      return jsonResult(400, {
        error: "invalid_grant",
        error_description: "Authorization code does not match client_id or redirect_uri",
      });
    }

    if (record.resource && resource && record.resource !== resource) {
      return jsonResult(400, {
        error: "invalid_target",
        error_description: "Resource mismatch",
      });
    }

    if (!verifyPkceS256(codeVerifier, record.codeChallenge)) {
      return jsonResult(400, {
        error: "invalid_grant",
        error_description: "PKCE code_verifier verification failed",
      });
    }

    const [activeShopper, hasConsent] = await Promise.all([
      deps.store.isShopperActive(record.shopperId),
      deps.store.hasAgenticShareConsent(record.shopperId),
    ]);

    if (!activeShopper || !hasConsent) {
      return jsonResult(403, {
        error: "consent_required",
        error_description: "Shopper agentic_measurements_share consent is not granted",
      });
    }

    const accessToken = generateOpaqueToken("omf_mcp_at_", 32);
    const refreshToken = generateOpaqueToken("omf_mcp_rt_", 32);
    const now = Date.now();
    const accessExpiresAt = new Date(now + deps.config.accessTokenTtlSeconds * 1000).toISOString();
    const refreshExpiresAt = new Date(now + deps.config.refreshTokenTtlSeconds * 1000).toISOString();

    await deps.store.createTokenPair({
      familyId: randomUUID(),
      clientId: client.clientId,
      shopperId: record.shopperId,
      scope: record.scope,
      resource: record.resource || `${deps.config.baseUrl}/mcp`,
      accessTokenHash: sha256Hex(accessToken),
      accessExpiresAt,
      refreshTokenHash: sha256Hex(refreshToken),
      refreshExpiresAt,
    });

    return jsonResult(200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: deps.config.accessTokenTtlSeconds,
      refresh_token: refreshToken,
      scope: record.scope,
    });
  }

  if (grantType === "refresh_token") {
    const refreshToken = (params.refresh_token || "").trim();
    if (!refreshToken) {
      return jsonResult(400, {
        error: "invalid_request",
        error_description: "refresh_token is required",
      });
    }

    const tokenRecord = await deps.store.getTokenByHash(sha256Hex(refreshToken));
    if (!tokenRecord || tokenRecord.tokenType !== "refresh") {
      return jsonResult(400, {
        error: "invalid_grant",
        error_description: "Invalid refresh token",
      });
    }

    if (tokenRecord.revokedAt) {
      // Refresh token reuse detection (RFC 9700): revoke entire token family.
      await deps.store.revokeTokenFamily(tokenRecord.familyId);
      return jsonResult(400, {
        error: "invalid_grant",
        error_description: "Refresh token has been revoked",
      });
    }

    if (
      tokenRecord.clientId !== client.clientId ||
      new Date(tokenRecord.expiresAt).getTime() <= Date.now()
    ) {
      return jsonResult(400, {
        error: "invalid_grant",
        error_description: "Refresh token is expired or bound to another client",
      });
    }

    const [activeShopper, hasConsent] = await Promise.all([
      deps.store.isShopperActive(tokenRecord.shopperId),
      deps.store.hasAgenticShareConsent(tokenRecord.shopperId),
    ]);

    if (!activeShopper || !hasConsent) {
      await deps.store.revokeTokenFamily(tokenRecord.familyId);
      return jsonResult(403, {
        error: "consent_required",
        error_description: "Shopper agentic_measurements_share consent is revoked",
      });
    }

    await deps.store.revokeTokenByHash(tokenRecord.tokenHash);

    const newAccessToken = generateOpaqueToken("omf_mcp_at_", 32);
    const newRefreshToken = generateOpaqueToken("omf_mcp_rt_", 32);
    const now = Date.now();
    const accessExpiresAt = new Date(now + deps.config.accessTokenTtlSeconds * 1000).toISOString();
    const refreshExpiresAt = new Date(now + deps.config.refreshTokenTtlSeconds * 1000).toISOString();

    await deps.store.createTokenPair({
      familyId: tokenRecord.familyId,
      clientId: client.clientId,
      shopperId: tokenRecord.shopperId,
      scope: tokenRecord.scope,
      resource: tokenRecord.resource,
      accessTokenHash: sha256Hex(newAccessToken),
      accessExpiresAt,
      refreshTokenHash: sha256Hex(newRefreshToken),
      refreshExpiresAt,
    });

    return jsonResult(200, {
      access_token: newAccessToken,
      token_type: "Bearer",
      expires_in: deps.config.accessTokenTtlSeconds,
      refresh_token: newRefreshToken,
      scope: tokenRecord.scope,
    });
  }

  return jsonResult(400, {
    error: "unsupported_grant_type",
    error_description: "Supported grant_types: authorization_code, refresh_token",
  });
}

/**
 * POST /oauth/revoke (RFC 7009)
 */
export async function handleRevokePost(
  req: IncomingMessage,
  params: Record<string, string>,
  deps: OAuthHandlerDeps,
): Promise<HttpResponseResult> {
  const token = (params.token || "").trim();
  if (!token) {
    return jsonResult(400, {
      error: "invalid_request",
      error_description: "token is required",
    });
  }

  const basic = parseBasicAuth(req);
  const clientId = (basic?.clientId || params.client_id || "").trim();
  const clientSecret = basic?.clientSecret || params.client_secret;

  if (clientId) {
    const client = await deps.store.getOAuthClient(clientId);
    if (!client || !verifyClientAuth(client, clientSecret)) {
      return jsonResult(401, {
        error: "invalid_client",
        error_description: "Client authentication failed",
      });
    }
  }

  const revoked = await deps.store.revokeTokenByHash(sha256Hex(token));
  if (revoked && revoked.tokenType === "refresh") {
    await deps.store.revokeTokenFamily(revoked.familyId);
  }

  return jsonResult(200, { revoked: true });
}
