import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'jsr:@supabase/supabase-js@2';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const ALLOWED = new Set(['small', 'good', 'large']);

function normalizeShopDomain(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().toLowerCase().replace(/^https?:\/\//, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('nuvemshop/')) {
    const storeId = trimmed.slice('nuvemshop/'.length).split('/')[0]?.trim() || '';
    return /^[a-z0-9_-]+$/.test(storeId) ? `nuvemshop/${storeId}` : '';
  }
  if (trimmed.startsWith('wix/')) {
    const siteId = trimmed.slice('wix/'.length).split('/')[0]?.trim() || '';
    return /^[a-z0-9_-]+$/.test(siteId) ? `wix/${siteId}` : '';
  }
  const cleaned = trimmed.replace(/\/.*$/, '').slice(0, 200);
  if (!/^[a-z0-9.-]+$/.test(cleaned)) return '';
  return cleaned;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    const body = await req.json();
    const fitResult = String(body?.fit_result || '').trim();
    if (!ALLOWED.has(fitResult)) {
      return json({ error: 'fit_result must be small, good or large' }, 400);
    }

    const shopDomain = normalizeShopDomain(body?.shop_domain);
    if (!shopDomain) {
      return json({ error: 'shop_domain is required' }, 400);
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const { data: activeKey, error: keyError } = await supabase
      .from('widget_keys')
      .select('id, shop_domain, domain')
      .eq('status', 'active')
      .or(`shop_domain.eq.${shopDomain},domain.eq.${shopDomain}`)
      .limit(1)
      .maybeSingle();

    if (keyError) {
      console.error('fit-feedback shop lookup failed', keyError.message);
      return json({ error: 'Could not verify shop' }, 500);
    }

    if (!activeKey) {
      return json({ error: 'Unknown or inactive shop' }, 403);
    }

    const tryonSessionId = body?.tryon_session_id ? String(body.tryon_session_id).trim() : null;
    if (tryonSessionId) {
      const { data: sessionRow, error: sessionError } = await supabase
        .from('tryon_sessions')
        .select('id, shop_domain')
        .eq('id', tryonSessionId)
        .maybeSingle();

      if (sessionError) {
        console.error('fit-feedback session lookup failed', sessionError.message);
        return json({ error: 'Could not verify session' }, 500);
      }

      if (!sessionRow) {
        return json({ error: 'Invalid tryon_session_id' }, 403);
      }

      const sessionDomain = normalizeShopDomain(sessionRow.shop_domain);
      if (sessionDomain && sessionDomain !== shopDomain) {
        return json({ error: 'Session does not belong to shop' }, 403);
      }
    }

    const { error } = await supabase.from('fit_feedback').insert({
      tryon_session_id: tryonSessionId,
      shop_domain: shopDomain,
      recommended_size: body?.recommended_size ? String(body.recommended_size).slice(0, 40) : null,
      alternate_size: body?.alternate_size ? String(body.alternate_size).slice(0, 40) : null,
      recommendation_mode: body?.recommendation_mode ? String(body.recommendation_mode).slice(0, 40) : null,
      fit_result: fitResult,
    });

    if (error) {
      console.error('fit_feedback insert failed', error.message);
      return json({ error: 'Could not store feedback' }, 500);
    }

    return json({ ok: true });
  } catch (error) {
    console.error('fit-feedback', error);
    return json({ error: 'Invalid request' }, 400);
  }
});
