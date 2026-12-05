import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from 'jsr:@supabase/supabase-js@2';

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://admin.shopify.com",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-file-name, x-content-type, x-omafit-edge-secret, x-omafit-shop-domain",
  "Access-Control-Max-Age": "3600",
};

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MAX_BYTES = 2 * 1024 * 1024;

function secretsMatch(provided: string, expected: string): boolean {
  const enc = new TextEncoder();
  const a = enc.encode(provided);
  const b = enc.encode(expected);
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  // Handle CORS preflight - DEVE retornar 200 OK
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const expectedSecret = String(Deno.env.get("OMAFIT_EDGE_SECRET") || "").trim();
  if (!expectedSecret) {
    return new Response(JSON.stringify({ success: false, error: "edge_not_configured" }), {
      status: 503,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const presented = String(req.headers.get("x-omafit-edge-secret") || "").trim();
  if (!secretsMatch(presented, expectedSecret)) {
    return new Response(JSON.stringify({ success: false, error: "unauthorized" }), {
      status: 401,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const shopDomain = String(req.headers.get("x-omafit-shop-domain") || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, "");
  if (!shopDomain || shopDomain.includes("..")) {
    return new Response(JSON.stringify({ success: false, error: "shop_required" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    // Receber arquivo diretamente como FormData ou ArrayBuffer
    const contentType = req.headers.get('content-type') || '';
    
    let fileName: string;
    let binaryData: Uint8Array;
    let fileContentType: string;

    if (contentType.includes('multipart/form-data')) {
      // Se for FormData
      const formData = await req.formData();
      const file = formData.get('file') as File;
      
      if (!file) {
        throw new Error('Arquivo não encontrado no FormData');
      }

      fileName = formData.get('fileName') as string || `${crypto.randomUUID()}-${Date.now()}.${file.name.split('.').pop() || 'png'}`;
      fileContentType = file.type;
      binaryData = new Uint8Array(await file.arrayBuffer());
    } else if (contentType.includes('application/json')) {
      // Fallback para JSON (compatibilidade)
      const { fileName: jsonFileName, fileData, contentType: jsonContentType } = await req.json();
      
      if (!jsonFileName || !fileData) {
        throw new Error('fileName e fileData são obrigatórios');
      }

      fileName = jsonFileName;
      fileContentType = jsonContentType || 'image/png';
      
      // Converter base64 para Uint8Array (se necessário)
      if (fileData.startsWith('data:')) {
        const base64Data = fileData.split(',')[1];
        binaryData = Uint8Array.from(atob(base64Data), c => c.charCodeAt(0));
      } else {
        binaryData = Uint8Array.from(atob(fileData), c => c.charCodeAt(0));
      }
    } else {
      // Receber arquivo binário diretamente
      const fileNameHeader = req.headers.get('x-file-name');
      const contentTypeHeader = req.headers.get('x-content-type');
      
      if (!fileNameHeader) {
        throw new Error('Nome do arquivo não fornecido (header x-file-name)');
      }

      fileName = fileNameHeader;
      fileContentType = contentTypeHeader || 'image/png';
      binaryData = new Uint8Array(await req.arrayBuffer());
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    if (!supabaseUrl || !supabaseServiceKey) {
      throw new Error('Variáveis de ambiente do Supabase não configuradas');
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    if (!ALLOWED_TYPES.has(String(fileContentType || "").toLowerCase())) {
      throw new Error("tipo de arquivo não permitido");
    }
    if (binaryData.byteLength <= 0 || binaryData.byteLength > MAX_BYTES) {
      throw new Error("arquivo acima do limite");
    }
    const extension = String(fileName || "").split(".").pop()?.toLowerCase() || "png";
    const safeExtension = ["jpg", "jpeg", "png", "gif", "webp"].includes(extension) ? extension : "png";
    const filePath = `widget-logos/${shopDomain}/${crypto.randomUUID()}.${safeExtension}`;

    console.log('📤 Fazendo upload do logo:', {
      fileName,
      filePath,
      contentType: fileContentType,
      tamanho: binaryData.length
    });

    // Fazer upload para Supabase Storage
    const { data, error } = await supabase.storage
      .from('Video banner')
      .upload(filePath, binaryData, {
        contentType: fileContentType,
        upsert: false,
        cacheControl: '3600'
      });

    if (error) {
      console.error('❌ Erro no upload:', error);
      throw new Error(`Erro ao fazer upload: ${error.message}`);
    }

    // Obter URL pública
    const { data: urlData } = supabase.storage
      .from('Video banner')
      .getPublicUrl(filePath);

    console.log('✅ Logo enviado com sucesso:', urlData.publicUrl);

    return new Response(
      JSON.stringify({
        success: true,
        url: urlData.publicUrl,
        path: filePath
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (error) {
    console.error('❌ Erro na Edge Function:', error);
    
    return new Response(
      JSON.stringify({
        success: false,
        error: "upload_failed",
      }),
      {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});

