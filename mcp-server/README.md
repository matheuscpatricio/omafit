# Omafit Remote MCP Server (`mcp.omafit.co`)

Isolated Streamable HTTP Remote MCP + OAuth 2.1 (PKCE S256 + RFC 7591 Dynamic Client Registration) service for agentic shopping in **ChatGPT** and **Muse**.

## Endpoints

- `GET /healthz` — health check
- `GET /.well-known/oauth-protected-resource` — RFC 9728 Protected Resource Metadata
- `GET /.well-known/oauth-authorization-server` — RFC 8414 Authorization Server Metadata
- `GET /.well-known/openai-apps-challenge` — OpenAI Apps Directory domain verification (`OPENAI_APPS_CHALLENGE_TOKEN`)
- `GET /.well-known/muse-challenge/:token` — Meta Muse server verification (`MUSE_CHALLENGE_TOKEN`)
- `POST /oauth/register` — RFC 7591 Dynamic Client Registration
- `GET|POST /oauth/authorize` — OAuth 2.1 PKCE S256 authorize & consent flow (`agentic_measurements_share`)
- `POST /oauth/token` — `authorization_code` (PKCE S256) + rotating `refresh_token`
- `POST /oauth/revoke` — RFC 7009 token revocation
- `POST /mcp` — Stateless Streamable HTTP MCP endpoint (Bearer auth + real-time consent validation + `agent_access_log`)

## Integrating Tools & UI (PR-2)

- **Tools:** plug the 4 shopper tools into `src/tools/index.ts` (`registerTools(server, auth)`). Every call receives a PII-free `McpAuthContext` (`shopperId`, `clientId`, `tokenId`, `scopes`, `requestId`, `logAccess`).
- **Authorize UI & Legal Pages:** replace `renderDefaultAuthorizePage` / `renderLegalRedirectHtml` in `src/ui/authorizePage.ts` without modifying OAuth handlers.

## Scripts

```bash
npm install
npm run typecheck
npm test
npm run build
```
