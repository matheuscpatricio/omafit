/**
 * Upload do logo e do fundo do provador. Só a loja logada, com a service role.
 * O navegador não fala mais direto com o Storage.
 */
import { authenticate } from "../shopify.server";
import { storageUpload } from "../ar-eyewear.server.js";
import { getSupabaseConfig, hasServiceRoleKey } from "../supabase-rest.server.js";

const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MAX_BYTES = 2 * 1024 * 1024;
const BUCKET = "Video banner";

function shopSegment(shop) {
  return String(shop || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, "");
}

function publicObjectUrl(path) {
  const base = String(getSupabaseConfig().url || "").replace(/\/$/, "");
  const encodedPath = path
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `${base}/storage/v1/object/public/${encodeURIComponent(BUCKET)}/${encodedPath}`;
}

export async function action({ request }) {
  if (request.method !== "POST") {
    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }
  try {
    const { session } = await authenticate.admin(request);
    if (!hasServiceRoleKey()) {
      return Response.json({ error: "supabase_service_role_missing" }, { status: 503 });
    }
    const shop = shopSegment(session.shop);
    if (!shop) return Response.json({ error: "shop_required" }, { status: 400 });

    const form = await request.formData();
    const file = form.get("file");
    const kind = String(form.get("kind") || "logo");
    if (!file || typeof file.arrayBuffer !== "function") {
      return Response.json({ error: "file_required" }, { status: 400 });
    }
    const type = String(file.type || "").toLowerCase();
    if (!ALLOWED_TYPES.has(type)) {
      return Response.json({ error: "type_not_allowed" }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength <= 0 || bytes.byteLength > MAX_BYTES) {
      return Response.json({ error: "file_too_large" }, { status: 400 });
    }
    const extension = type === "image/jpeg" ? "jpg" : type.split("/")[1] || "png";
    const prefix = kind === "hero" ? "hero-bg-" : "";
    const path = `widget-logos/${shop}/${prefix}${crypto.randomUUID()}.${extension}`;
    await storageUpload(BUCKET, path, bytes, type);
    return Response.json({ ok: true, publicUrl: publicObjectUrl(path) });
  } catch (error) {
    if (error instanceof Response) {
      if (error.status >= 300 && error.status < 400) return error;
      return new Response(null, { status: error.status === 403 ? 403 : 401 });
    }
    console.error("[api.widget-logo]", error);
    return Response.json({ error: "upload_failed" }, { status: 500 });
  }
}
