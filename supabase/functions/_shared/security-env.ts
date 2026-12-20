/** Helpers de segurança para edge functions (fail-closed em produção). */

export function isProductionRuntime(): boolean {
  const env = (Deno.env.get("DENO_ENV") || Deno.env.get("ENVIRONMENT") || "").trim().toLowerCase();
  if (env === "production" || env === "prod") return true;
  const url = (Deno.env.get("SUPABASE_URL") || "").trim();
  return url.includes(".supabase.co") && !url.includes("localhost");
}

export function requireCronSecret(req: Request): Response | null {
  const cronSecret = (Deno.env.get("WHATSAPP_CRON_SECRET") || "").trim();
  if (!cronSecret) {
    if (isProductionRuntime()) {
      return new Response(JSON.stringify({ error: "WHATSAPP_CRON_SECRET is required" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    return null;
  }
  const auth = req.headers.get("Authorization") || "";
  if (auth !== `Bearer ${cronSecret}`) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
  }
  return null;
}

export function requireEnv(name: string): string | null {
  const value = (Deno.env.get(name) || "").trim();
  if (value) return value;
  if (isProductionRuntime()) return null;
  return "";
}
