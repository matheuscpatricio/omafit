export interface CrmConfig {
  port: number;
  supabaseUrl: string | null;
  supabaseServiceRoleKey: string | null;
  supabaseAnonKey: string | null;
  mcpApiKey: string | null;
  tokenEncryptionKey: string | null;
  googleClientId: string | null;
  googleClientSecret: string | null;
  googleRedirectUri: string;
  publicBaseUrl: string;
  portfolioProtectionDays: number;
  webDist: string | null;
  emailFrom: string | null;
  resendApiKey: string | null;
  zoho: { host: string | null; port: number; user: string | null; password: string | null };
  whatsapp: { token: string | null; phoneNumberId: string | null; apiVersion: string; templateLanguage: string };
  corsOrigins: string[];
}

const env = (k: string): string | null => {
  const v = process.env[k];
  return v && v.trim() ? v.trim() : null;
};

export function loadConfig(): CrmConfig {
  return {
    port: Number(process.env.PORT ?? 3000),
    supabaseUrl: env("SUPABASE_URL"),
    supabaseServiceRoleKey: env("SUPABASE_SERVICE_ROLE_KEY"),
    supabaseAnonKey: env("SUPABASE_ANON_KEY"),
    mcpApiKey: env("CRM_MCP_API_KEY"),
    tokenEncryptionKey: env("CRM_TOKEN_ENCRYPTION_KEY") ?? env("OMAFIT_PII_ENCRYPTION_KEY"),
    googleClientId: env("GOOGLE_CLIENT_ID") ?? env("GOOGLE_CALENDAR_CLIENT_ID"),
    googleClientSecret: env("GOOGLE_CLIENT_SECRET") ?? env("GOOGLE_CALENDAR_CLIENT_SECRET"),
    googleRedirectUri: env("GOOGLE_CALENDAR_REDIRECT_URI") ?? "https://crm.omafit.co/api/calendar/google/callback",
    publicBaseUrl: env("CRM_PUBLIC_BASE_URL") ?? "https://crm.omafit.co",
    portfolioProtectionDays: Number(process.env.CRM_PORTFOLIO_PROTECTION_DAYS ?? 90),
    webDist: env("CRM_WEB_DIST"),
    emailFrom: env("CRM_EMAIL_FROM"),
    resendApiKey: env("RESEND_API_KEY"),
    zoho: {
      host: env("ZOHO_SMTP_HOST"),
      port: Number(process.env.ZOHO_SMTP_PORT ?? 465),
      user: env("ZOHO_SMTP_USER"),
      password: env("ZOHO_SMTP_PASSWORD"),
    },
    whatsapp: {
      token: env("WHATSAPP_ACCESS_TOKEN") ?? env("META_WHATSAPP_TOKEN"),
      phoneNumberId: env("WHATSAPP_PHONE_NUMBER_ID"),
      apiVersion: env("WHATSAPP_API_VERSION") ?? "v21.0",
      templateLanguage: env("WHATSAPP_TEMPLATE_LANGUAGE") ?? "pt_BR",
    },
    corsOrigins: (env("CRM_CORS_ORIGINS") ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean),
  };
}
