const OPT_OUT_TTL_MS = 90 * 24 * 60 * 60 * 1000;

async function signPayload(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function getOptOutSecret(): string {
  return (
    Deno.env.get("WHATSAPP_OPT_OUT_SECRET") ||
    Deno.env.get("OMAFIT_WHATSAPP_PROXY_SECRET") ||
    ""
  ).trim();
}

/** Gera URL assinada para opt-out LGPD (válida 90 dias). */
export async function buildSignedWhatsappOptOutUrl(profileId: string): Promise<string | null> {
  const secret = getOptOutSecret();
  const base = (Deno.env.get("OMAFIT_WHATSAPP_OPT_OUT_BASE_URL") || Deno.env.get("SUPABASE_URL") || "")
    .replace(/\/$/, "");
  if (!secret || !base || !profileId) return null;

  const exp = String(Date.now() + OPT_OUT_TTL_MS);
  const sig = await signPayload(secret, `${profileId}.${exp}`);
  const fnBase = base.includes("/functions/v1")
    ? base
    : `${base}/functions/v1/whatsapp-opt-out`;
  const url = new URL(fnBase);
  url.searchParams.set("profile_id", profileId);
  url.searchParams.set("exp", exp);
  url.searchParams.set("sig", sig);
  return url.toString();
}
