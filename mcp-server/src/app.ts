import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { handleMcpRequest } from "./mcp/handler.js";
import { InMemoryMeasureTokenStore, type MeasureTokenStore } from "./photo/captureToken.js";
import { handleMeasureRoute } from "./photo/measureHandler.js";
import type { McpDataAdapter } from "./tools/types.js";
import {
  handleAuthorizeGet,
  handleAuthorizePost,
  handleDynamicClientRegistration,
  handleRevokePost,
  handleTokenPost,
  type HttpResponseResult,
} from "./oauth/handlers.js";
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
} from "./oauth/metadata.js";
import { registerTools as defaultRegisterTools } from "./tools/index.js";
import type {
  AuthorizePageRenderer,
  McpServerConfig,
  McpStore,
  ShopperIdentityProvider,
  ToolRegistrar,
} from "./types.js";
import { renderBrandedAuthorizePage } from "./ui/consentPage.js";
import { renderPrivacyPolicyPage, renderTermsOfServicePage } from "./ui/legalPages.js";

export interface AppDependencies {
  config: McpServerConfig;
  store: McpStore;
  identityProvider: ShopperIdentityProvider;
  registerTools?: ToolRegistrar;
  renderAuthorizePage?: AuthorizePageRenderer;
  toolAdapter?: McpDataAdapter;
  measureTokenStore?: MeasureTokenStore;
}

const MAX_BODY_BYTES = 256 * 1024;

async function readRawBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseFormOrJsonParams(
  rawBody: string,
  contentType: string | undefined,
): Record<string, string> {
  const ct = (contentType || "").toLowerCase();
  if (ct.includes("application/json")) {
    const parsed = rawBody.trim() ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== undefined && v !== null) {
        out[k] = String(v);
      }
    }
    return out;
  }

  const sp = new URLSearchParams(rawBody);
  const out: Record<string, string> = {};
  for (const [k, v] of sp.entries()) {
    out[k] = v;
  }
  return out;
}

function applyCorsHeaders(res: ServerResponse): void {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  res.setHeader(
    "access-control-allow-headers",
    "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
  );
  res.setHeader("access-control-expose-headers", "WWW-Authenticate, Mcp-Session-Id");
}

function writeResult(res: ServerResponse, result: HttpResponseResult): void {
  res.writeHead(result.status, result.headers);
  res.end(result.body);
}

export function createMcpHttpHandler(deps: AppDependencies): RequestListener {
  const registerTools = deps.registerTools ?? defaultRegisterTools;
  const measureTokenStore = deps.measureTokenStore ?? new InMemoryMeasureTokenStore();
  const measureTokenSecret = deps.config.supabaseServiceRoleKey || "omafit-measure-secret";
  const renderAuthorizePage = deps.renderAuthorizePage ?? renderBrandedAuthorizePage;
  const oauthDeps = {
    config: deps.config,
    store: deps.store,
    identityProvider: deps.identityProvider,
    renderAuthorizePage,
  };

  return async (req: IncomingMessage, res: ServerResponse) => {
    applyCorsHeaders(res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", deps.config.baseUrl);
    const pathname = url.pathname;

    try {
      if ((pathname === "/health" || pathname === "/healthz") && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, service: "omafit-mcp" }));
        return;
      }

      if (
        (pathname === "/.well-known/oauth-protected-resource" ||
          pathname === "/.well-known/oauth-protected-resource/mcp") &&
        req.method === "GET"
      ) {
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=300",
        });
        res.end(JSON.stringify(buildProtectedResourceMetadata(deps.config.baseUrl)));
        return;
      }

      if (
        (pathname === "/.well-known/oauth-authorization-server" ||
          pathname === "/.well-known/openid-configuration") &&
        req.method === "GET"
      ) {
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "public, max-age=300",
        });
        res.end(JSON.stringify(buildAuthorizationServerMetadata(deps.config.baseUrl)));
        return;
      }

      if (pathname === "/.well-known/openai-apps-challenge" && req.method === "GET") {
        if (!deps.config.openaiAppsChallengeToken) {
          res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
          res.end("Not configured");
          return;
        }
        res.writeHead(200, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(deps.config.openaiAppsChallengeToken);
        return;
      }

      if (pathname.startsWith("/.well-known/muse-challenge/") && req.method === "GET") {
        const expectedToken = deps.config.museChallengeToken;
        if (!expectedToken || pathname !== "/.well-known/muse-challenge/" + expectedToken) {
          res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
          res.end("Not found");
          return;
        }
        res.writeHead(200, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end("muse-challenge=" + expectedToken);
        return;
      }

      if (pathname === "/privacy" && req.method === "GET") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(renderPrivacyPolicyPage());
        return;
      }

      if (pathname === "/terms" && req.method === "GET") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(renderTermsOfServicePage());
        return;
      }

      if (pathname === "/oauth/register" && req.method === "POST") {
        const raw = await readRawBody(req);
        const body = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
        writeResult(res, await handleDynamicClientRegistration(body, oauthDeps));
        return;
      }

      if (pathname === "/oauth/authorize" && req.method === "GET") {
        writeResult(res, await handleAuthorizeGet(url.searchParams, oauthDeps));
        return;
      }

      if (pathname === "/oauth/authorize" && req.method === "POST") {
        const raw = await readRawBody(req);
        const params = parseFormOrJsonParams(raw, req.headers["content-type"]);
        writeResult(res, await handleAuthorizePost(req, params, oauthDeps));
        return;
      }

      if (pathname === "/oauth/token" && req.method === "POST") {
        const raw = await readRawBody(req);
        const params = parseFormOrJsonParams(raw, req.headers["content-type"]);
        writeResult(res, await handleTokenPost(req, params, oauthDeps));
        return;
      }

      if (pathname === "/oauth/revoke" && req.method === "POST") {
        const raw = await readRawBody(req);
        const params = parseFormOrJsonParams(raw, req.headers["content-type"]);
        writeResult(res, await handleRevokePost(req, params, oauthDeps));
        return;
      }

      if (pathname.startsWith("/measure/")) {
        const token = decodeURIComponent(pathname.slice("/measure/".length));
        if (!deps.toolAdapter) {
          res.writeHead(503, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "measure_adapter_unavailable" }));
          return;
        }
        await handleMeasureRoute(req, res, token, {
          tokenSecret: measureTokenSecret,
          tokenStore: measureTokenStore,
          adapter: deps.toolAdapter,
        });
        return;
      }

      if (pathname === "/mcp") {
        let parsedBody: unknown = undefined;
        if (req.method === "POST") {
          const raw = await readRawBody(req);
          parsedBody = raw.trim() ? JSON.parse(raw) : undefined;
        }
        await handleMcpRequest(req, res, parsedBody, {
          config: deps.config,
          store: deps.store,
          registerTools,
        });
        return;
      }

      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "not_found" }));
    } catch (err) {
      if (!res.headersSent) {
        const status = err instanceof SyntaxError ? 400 : 500;
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            error: status === 400 ? "invalid_request" : "server_error",
            error_description: err instanceof Error ? err.message : "Unexpected error",
          }),
        );
      }
    }
  };
}
