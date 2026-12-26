import { createServer } from "node:http";
import { createMcpHttpHandler } from "./app.js";
import { loadConfig } from "./config.js";
import { SupabaseIdentityProvider, SupabaseMcpStore } from "./store/supabaseStore.js";
import { createSupabaseMcpAdapter } from "./tools/supabaseAdapter.js";

const config = loadConfig();
const store = new SupabaseMcpStore(config);
const identityProvider = new SupabaseIdentityProvider(config);
const toolAdapter = createSupabaseMcpAdapter({
  supabaseUrl: config.supabaseUrl,
  serviceRoleKey: config.supabaseServiceRoleKey,
});

const handler = createMcpHttpHandler({
  config,
  store,
  identityProvider,
  toolAdapter,
});

const server = createServer(handler);
server.listen(config.port, () => {
  console.log(`[omafit-mcp] listening on port ${config.port} (${config.baseUrl})`);
});
