import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { authenticateMcpBearer } from "../oauth/middleware.js";
import type { McpServerConfig, McpStore, ToolRegistrar } from "../types.js";

export interface McpHandlerDeps {
  config: McpServerConfig;
  store: McpStore;
  registerTools: ToolRegistrar;
}

export async function handleMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  parsedBody: unknown,
  deps: McpHandlerDeps,
): Promise<void> {
  res.setHeader("cache-control", "no-store");
  res.setHeader("pragma", "no-cache");

  if (req.method !== "POST") {
    res.writeHead(405, {
      "content-type": "application/json; charset=utf-8",
      allow: "POST, OPTIONS",
    });
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed; use POST for stateless Streamable HTTP MCP" },
        id: null,
      }),
    );
    return;
  }

  const authResult = await authenticateMcpBearer(req, deps.config, deps.store);
  if (!authResult.ok) {
    res.writeHead(authResult.status, {
      "content-type": "application/json; charset=utf-8",
      ...authResult.headers,
    });
    res.end(JSON.stringify(authResult.body));
    return;
  }

  const server = new McpServer({
    name: "omafit-mcp",
    version: "0.1.0",
  });

  deps.registerTools(server, authResult.auth);

  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);

    const rpc = parsedBody as { method?: string; params?: { name?: string } } | null;
    if (rpc?.method === "tools/call" && typeof rpc.params?.name === "string") {
      await authResult.auth.logAccess(rpc.params.name, "allowed", { method: "tools/call" });
    }
  } catch (err) {
    await authResult.auth.logAccess("mcp.transport", "error", {
      message: err instanceof Error ? err.message : "unknown",
    });
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal MCP server error" },
          id: null,
        }),
      );
    }
  }
}
