import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AgentAccessOutcome, McpAuthContext as ServerAuthContext, ToolRegistrar } from "../types.js";
import { createEstimateMeasurementsFromPhotoTool, type PhotoToolOptions } from "../photo/photoTool.js";
import { createOmafitTools } from "./registerTools.js";
import { createSupabaseMcpAdapter } from "./supabaseAdapter.js";
import type { McpDataAdapter } from "./types.js";

function mapAccessStatus(status: "ok" | "consent_revoked" | "error"): AgentAccessOutcome {
  if (status === "ok") return "allowed";
  if (status === "consent_revoked") return "consent_denied";
  return "error";
}

function wrapAdapterWithAuthLogger(baseAdapter: McpDataAdapter, auth: ServerAuthContext): McpDataAdapter {
  return {
    ...baseAdapter,
    async logAgentAccess(entry) {
      await auth.logAccess(entry.toolName, mapAccessStatus(entry.status), entry.metadata);
    },
  };
}

/**
 * Creates a ToolRegistrar bound to a specific McpDataAdapter (useful for both production Supabase
 * and in-memory integration tests).
 */
export function createToolsRegistrar(adapter: McpDataAdapter, photoOptions?: Partial<PhotoToolOptions>): ToolRegistrar {
  return (server: McpServer, auth: ServerAuthContext): void => {
    const wrappedAdapter = wrapAdapterWithAuthLogger(adapter, auth);
    const photoTool = createEstimateMeasurementsFromPhotoTool(wrappedAdapter, {
      baseUrl: photoOptions?.baseUrl || process.env.MCP_BASE_URL || "https://mcp.omafit.co",
      tokenSecret:
        photoOptions?.tokenSecret ||
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        "omafit-measure-secret",
      tokenTtlSeconds: photoOptions?.tokenTtlSeconds,
      fetchImpl: photoOptions?.fetchImpl,
    });
    const tools = [...createOmafitTools(wrappedAdapter), photoTool];

    for (const tool of tools) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: {
            title: tool.title,
            readOnlyHint: tool.annotations.readOnlyHint,
            destructiveHint: tool.annotations.destructiveHint,
            idempotentHint: tool.annotations.idempotentHint,
            openWorldHint: tool.annotations.openWorldHint,
          },
        },
        async (args: unknown) => {
          const parsed = tool.inputSchema.parse(args ?? {});
          const result = await tool.handler(parsed, {
            shopperId: auth.shopperId,
            scopes: auth.scopes,
            clientId: auth.clientId,
          });
          return {
            content: result.content,
            structuredContent: result.structuredContent,
            isError: result.isError,
          };
        },
      );
    }
  };
}

let cachedDefaultRegistrar: ToolRegistrar | null = null;

function getDefaultRegistrar(): ToolRegistrar {
  if (cachedDefaultRegistrar) return cachedDefaultRegistrar;
  const supabaseUrl = (process.env.SUPABASE_URL || "").trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY for Omafit MCP tools");
  }
  cachedDefaultRegistrar = createToolsRegistrar(
    createSupabaseMcpAdapter({ supabaseUrl, serviceRoleKey }),
  );
  return cachedDefaultRegistrar;
}

/**
 * Default ToolRegistrar used by createMcpHttpHandler in production.
 * Registers all 5 Omafit sizing tools:
 * 1. get_my_fit_profile
 * 2. recommend_size_for_product
 * 3. update_my_measurements
 * 4. submit_fit_feedback
 * 5. estimate_measurements_from_photo
 */
export function registerTools(server: McpServer, auth: ServerAuthContext): void {
  getDefaultRegistrar()(server, auth);
}
