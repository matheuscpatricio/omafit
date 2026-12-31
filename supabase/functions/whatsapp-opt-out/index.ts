import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { cancelPendingForProfile } from "./_live_shared/whatsapp-enqueue-utility.ts";
import { isProductionRuntime } from "../_shared/security-env.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const OPT_OUT_SECRET = Deno.env.get("WHATSAPP_OPT_OUT_SECRET") || Deno.env.get("OMAFIT_WHATSAPP_PROXY_SECRET") || "";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

async function signPayload(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(OPT_OUT_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

  const url = new URL(req.url);
  const profileId = url.searchParams.get("profile_id");
  const exp = url.searchParams.get("exp");
  const sig = url.searchParams.get("sig");

  if (isProductionRuntime() && !OPT_OUT_SECRET) {
    return json({ error: "Opt-out is not configured" }, 503);
  }

  if (!profileId || !exp || !sig || !OPT_OUT_SECRET) {
    return json({ error: "Invalid opt-out link" }, 400);
  }

  if (Date.now() > Number(exp)) {
    return json({ error: "Link expired" }, 410);
  }

  const expected = await signPayload(`${profileId}.${exp}`);
  if (!timingSafeEqualHex(expected, sig)) {
    return json({ error: "Invalid signature" }, 403);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const now = new Date().toISOString();

  const { data: profile } = await supabase
    .from("shopper_shop_profiles")
    .select("id, shop_domain")
    .eq("id", profileId)
    .maybeSingle();

  if (!profile) return json({ error: "Profile not found" }, 404);

  await supabase
    .from("shopper_shop_profiles")
    .update({
      marketing_whatsapp_revoked_at: now,
      updated_at: now,
    })
    .eq("id", profileId);

  await cancelPendingForProfile(supabase, profileId, profile.shop_domain);

  await supabase.from("shopper_profile_events").insert({
    shop_domain: profile.shop_domain || url.searchParams.get("shop") || "unknown",
    device_id: "opt-out",
    event: "marketing_whatsapp_revoked",
  });

  return json({ success: true, message: "Opt-out registrado com sucesso." });
});
