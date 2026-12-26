import { createServer } from "node:http";
import { createMcpHttpHandler } from "./app.js";
import { loadConfig } from "./config.js";
import { SupabaseIdentityProvider, SupabaseMcpStore } from "./store/supabaseStore.js";

const config = loadConfig();
const store = new SupabaseMcpStore(config);
const identityProvider = new SupabaseIdentityProvider(config);

const handler = createMcpHttpHandler({
  config,
  store,
  identityProvider,
});

const server = createServer(handler);
server.listen(config.port, () => {
  console.log(`[omafit-mcp] listening on port ${config.port} (${config.baseUrl})`);
});
