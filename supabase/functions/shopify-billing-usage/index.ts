/**
 * Proxy: edge functions Supabase → app Shopify (Railway).
 * Deploy: supabase functions deploy shopify-billing-usage
 *
 * Secret obrigatório (Supabase e Railway, o mesmo valor):
 *   BILLING_INTERNAL_SECRET
 * Quem chama esta função envia o segredo no header
 * x-omafit-billing-secret ou Authorization: Bearer.
 * A função não usa SUPABASE_SERVICE_ROLE_KEY como senha da cobrança.
 */
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-omafit-billing-secret",
};

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function secretsMatch(provided: string, expected: string): boolean {
  const enc = new TextEncoder();
  const a = enc.encode(provided);
  const b = enc.encode(expected);
  if (a.length !== b.length) {
    let diff = a.length ^ b.length;
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) diff |= (a[i] || 0) ^ (b[i] || 0);
    return diff === 0;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function callerPresentedSecret(req: Request): { header: string; bearer: string } {
  const auth = String(req.headers.get("Authorization") || "").trim();
  const header = String(req.headers.get("x-omafit-billing-secret") || "").trim();
  const bearer = /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, "").trim() : "";
  return { header, bearer };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const expected = String(Deno.env.get("BILLING_INTERNAL_SECRET") || "").trim();
  if (!expected) {
    return json({ success: false, error: "billing_not_configured" }, 503);
  }

  const { header, bearer } = callerPresentedSecret(req);
  const headerOk = secretsMatch(header, expected);
  const bearerOk = secretsMatch(bearer, expected);
  if (!headerOk && !bearerOk) {
    return json({ success: false, error: "unauthorized" }, 401);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const shopDomain = String(body.shopDomain || body.shop_domain || "").trim();
    const rawCount = body.imagesCount ?? body.images_count;
    const imagesCount = rawCount == null || rawCount === "" ? 1 : Number(rawCount);

    if (!shopDomain) {
      return json({ error: "shopDomain is required" }, 400);
    }
    if (!Number.isInteger(imagesCount) || imagesCount !== 1) {
      return json({ success: false, error: "images_count_exceeds_cap" }, 400);
    }

    const appUrl = (Deno.env.get("SHOPIFY_APP_URL") || "https://omafit-production.up.railway.app").replace(
      /\/$/,
      "",
    );

    const upstream = await fetch(`${appUrl}/api/billing/usage`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-omafit-billing-secret": expected,
      },
      body: JSON.stringify({ shopDomain, imagesCount: 1 }),
    });

    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[shopify-billing-usage]", err);
    return json({ success: false, error: "proxy_failed" }, 500);
  }
});
