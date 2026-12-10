import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'jsr:@supabase/supabase-js@2';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const ALLOWED = new Set(['small', 'good', 'large']);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await req.json();
    const fitResult = String(body?.fit_result || '').trim();
    if (!ALLOWED.has(fitResult)) {
      return new Response(JSON.stringify({ error: 'fit_result must be small, good or large' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const { error } = await supabase.from('fit_feedback').insert({
      tryon_session_id: body?.tryon_session_id || null,
      shop_domain: body?.shop_domain ? String(body.shop_domain).slice(0, 200) : null,
      recommended_size: body?.recommended_size ? String(body.recommended_size).slice(0, 40) : null,
      alternate_size: body?.alternate_size ? String(body.alternate_size).slice(0, 40) : null,
      recommendation_mode: body?.recommendation_mode ? String(body.recommendation_mode).slice(0, 40) : null,
      fit_result: fitResult,
    });

    if (error) {
      console.error('fit_feedback insert failed', error.message);
      return new Response(JSON.stringify({ error: 'Could not store feedback' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('fit-feedback', error);
    return new Response(JSON.stringify({ error: 'Invalid request' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
