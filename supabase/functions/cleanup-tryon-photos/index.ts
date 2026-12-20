import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'jsr:@supabase/supabase-js@2';

/**
 * Apaga os arquivos de provador com mais de 48 horas pela Storage API
 * e depois limpa as URLs nas sessões. Agendar a cada hora com segredo.
 * Ver docs/photo-retention.md.
 */
const RETENTION_MS = 48 * 60 * 60 * 1000;
const PAGE = 1000;
const REMOVE_BATCH = 100;

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function getExpectedSecret(): string {
  return (
    Deno.env.get('CLEANUP_CRON_SECRET') ||
    Deno.env.get('OMAFIT_EDGE_SECRET') ||
    ''
  ).trim();
}

function extractProvidedSecret(req: Request): string {
  const headerSecret = (req.headers.get('x-cron-secret') || '').trim();
  if (headerSecret) return headerSecret;
  const auth = (req.headers.get('authorization') || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function isShopperPhoto(bucketId: string, name: string): boolean {
  if (!name || name.endsWith('/')) return false;
  if (bucketId === 'self-hosted-results') return true;
  if (bucketId !== 'tryon-images') return false;
  const folder = name.split('/')[0];
  return folder === 'tryon-models' || folder === 'self-hosted-results';
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const expectedSecret = getExpectedSecret();
  if (!expectedSecret) {
    return new Response(JSON.stringify({ error: 'Cleanup secret not configured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const providedSecret = extractProvidedSecret(req);
  if (!providedSecret || !timingSafeEqual(providedSecret, expectedSecret)) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  );

  const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();
  const expired: Array<{ bucket_id: string; name: string }> = [];

  try {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .schema('storage')
        .from('objects')
        .select('bucket_id,name')
        .lt('created_at', cutoff)
        .in('bucket_id', ['tryon-images', 'self-hosted-results'])
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      const batch = data ?? [];
      for (const row of batch) {
        if (isShopperPhoto(row.bucket_id, row.name)) expired.push(row);
      }
      if (batch.length < PAGE) break;
    }

    const byBucket = new Map<string, string[]>();
    for (const row of expired) {
      const names = byBucket.get(row.bucket_id) ?? [];
      names.push(row.name);
      byBucket.set(row.bucket_id, names);
    }

    for (const [bucket, names] of byBucket) {
      for (let index = 0; index < names.length; index += REMOVE_BATCH) {
        const slice = names.slice(index, index + REMOVE_BATCH);
        const { error } = await supabase.storage.from(bucket).remove(slice);
        if (error) throw new Error(error.message);
      }
    }

    const { data, error } = await supabase.rpc('cleanup_expired_tryon_photos');
    if (error) throw new Error(error.message);

    return new Response(JSON.stringify({
      ok: true,
      removed: expired.length,
      sessionsCleared: data ?? 0,
    }), {
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'cleanup failed';
    console.error('cleanup-tryon-photos', message);
    return new Response(JSON.stringify({ ok: false, error: message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
