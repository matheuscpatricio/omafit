import { createServer } from "node:http";
import { createApp } from "./app.js";
import { supabaseTokenVerifier } from "./auth.js";
import { GoogleCalendarProvider } from "./calendar/google.js";
import { loadConfig } from "./config.js";
import { ProviderDispatcher } from "./outreach/dispatcher.js";
import { SupabaseRepository } from "./repo/supabase.js";
import { CrmService } from "./service.js";

const config = loadConfig();

if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
  console.error("[crm] SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  process.exit(1);
}

const repo = SupabaseRepository.fromEnv(config.supabaseUrl, config.supabaseServiceRoleKey);
const service = new CrmService({
  repo,
  config,
  calendar: new GoogleCalendarProvider(),
  dispatcher: new ProviderDispatcher(config),
});
const verifyToken = supabaseTokenVerifier(config.supabaseUrl, config.supabaseAnonKey ?? config.supabaseServiceRoleKey);

const server = createServer(createApp({ service, config, verifyToken }));
server.listen(config.port, "0.0.0.0", () => {
  console.log(`[crm] omafit-crm listening on :${config.port}`);
});
