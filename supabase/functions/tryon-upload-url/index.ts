import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { warnMissingTryonPublicId } from '../_shared/tryon-transition-log.ts';

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

function getExtensionFromMimeType(mimeType: string): string | null {
  const normalized = (mimeType || '').toLowerCase();
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'jpg';
  if (normalized === 'image/png') return 'png';
  if (normalized === 'image/webp') return 'webp';
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 200,
      headers: corsHeaders,
    });
  }

  try {
    const body = await req.json();
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    if (typeof body.path === 'string' && body.path.length > 0) {
      if (!/^tryon-(models|garments)\/[A-Za-z0-9._-]+$/.test(body.path)) {
        throw new Error('Invalid path');
      }
      const signPublicId = String(body?.public_id || '').trim();
      if (!signPublicId) {
        // Transition: previously published storefronts re-sign without public_id.
        // Path validation and the attached-photo check below still apply.
        warnMissingTryonPublicId(req, 'tryon_upload_url_missing_public_id', body.path);
      } else {
        const { data: signWidget, error: signWidgetError } = await supabaseClient
          .from('widget_keys')
          .select('id, status')
          .eq('public_id', signPublicId)
          .maybeSingle();
        if (signWidgetError || !signWidget || signWidget.status !== 'active') {
          return new Response(JSON.stringify({ error: 'Invalid widget' }), {
            status: 403,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
      }
      if (body.path.startsWith('tryon-models/')) {
        const { data: attached, error: attachedError } = await supabaseClient
          .from('tryon_sessions')
          .select('id')
          .or(`model_image.ilike.%${body.path}%,result_image.ilike.%${body.path}%`)
          .limit(1);
        if (attachedError) {
          throw new Error(attachedError.message);
        }
        if (attached && attached.length > 0) {
          return new Response(JSON.stringify({ error: 'Photo path is already attached to a session' }), {
            status: 403,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
      }
      const { data: signedRead, error: signError } = await supabaseClient.storage
        .from('tryon-images')
        .createSignedUrl(body.path, 1800);
      if (signError || !signedRead?.signedUrl) {
        throw new Error(signError?.message || 'Failed to create signed read URL');
      }
      return new Response(JSON.stringify({
        path: body.path,
        bucket: 'tryon-images',
        signedUrl: signedRead.signedUrl,
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      });
    }

    const publicId = String(body?.public_id || '').trim();
    const mimeType = String(body?.mimeType || 'image/jpeg');
    const folder = body?.folder;

    if (!publicId) {
      return new Response(JSON.stringify({ error: 'public_id is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: widgetKey, error: widgetError } = await supabaseClient
      .from('widget_keys')
      .select('id, status')
      .eq('public_id', publicId)
      .maybeSingle();

    if (widgetError) {
      throw new Error('Error validating widget');
    }

    if (!widgetKey || widgetKey.status !== 'active') {
      return new Response(JSON.stringify({ error: 'Invalid widget' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const safeFolder = folder === 'tryon-garments' ? 'tryon-garments' : 'tryon-models';
    const extension = getExtensionFromMimeType(mimeType);
    if (!extension) {
      return new Response(JSON.stringify({ error: 'Unsupported image type' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const path = `${safeFolder}/${Date.now()}-${crypto.randomUUID()}.${extension}`;

    const { data, error } = await supabaseClient.storage
      .from('tryon-images')
      .createSignedUploadUrl(path);

    if (error || !data?.token) {
      throw new Error(error?.message || 'Failed to create signed upload URL');
    }

    return new Response(JSON.stringify({
      token: data.token,
      path,
      bucket: 'tryon-images',
    }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  } catch (error) {
    return new Response(JSON.stringify({
      error: error instanceof Error ? error.message : 'Failed to create upload URL',
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' }
    });
  }
});
