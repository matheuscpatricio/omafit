import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpAuthContext } from "../types.js";

/**
 * Tool registration hook for PR-2 (feat/mcp-size-tools-ui).
 *
 * Register shopper-facing MCP tools here using `server.registerTool(...)` with
 * Zod schemas and MCP annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`).
 *
 * Use `auth.shopperId`, `auth.clientId`, `auth.scopes`, and `auth.logAccess(...)`
 * for consent-enforced, PII-free access.
 */
export function registerTools(_server: McpServer, _auth: McpAuthContext): void {
  // PR-2 plugs in:
  // 1. get_my_fit_profile
  // 2. recommend_size_for_product
  // 3. update_my_measurements
  // 4. submit_fit_feedback
}
