import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'jsr:@supabase/supabase-js@2';

/**
 * Apaga fotos de provador com mais de 48 horas.
 * Agendar a cada hora no painel (Scheduled Functions) ou via pg_cron
 * chamando public.cleanup_expired_tryon_photos(). Ver
 * docs/photo-retention.md.
 */
Deno.serve(async (req: Request) => {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  );

  const { data, error } = await supabase.rpc('cleanup_expired_tryon_photos');
  if (error) {
    console.error('cleanup_expired_tryon_photos', error.message);
    return new Response(JSON.stringify({ ok: false, error: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ ok: true, removed: data ?? 0 }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
