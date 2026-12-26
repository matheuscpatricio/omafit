export const SUPPORTED_SCOPES = ["measurements:read", "measurements:write"] as const;

export function buildProtectedResourceMetadata(baseUrl: string) {
  const origin = baseUrl.replace(/\/+$/, "");
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: [...SUPPORTED_SCOPES],
    resource_documentation: `${origin}/privacy`,
  };
}

export function buildAuthorizationServerMetadata(baseUrl: string) {
  const origin = baseUrl.replace(/\/+$/, "");
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [...SUPPORTED_SCOPES],
    service_documentation: `${origin}/privacy`,
  };
}

export function buildWwwAuthenticateHeader(
  baseUrl: string,
  error?: string,
  errorDescription?: string,
): string {
  const origin = baseUrl.replace(/\/+$/, "");
  const parts = [`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`];
  if (error) {
    parts.push(`error="${error.replace(/"/g, "")}"`);
  }
  if (errorDescription) {
    parts.push(`error_description="${errorDescription.replace(/"/g, "")}"`);
  }
  return parts.join(", ");
}
