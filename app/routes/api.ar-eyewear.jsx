export { headers } from "../security-headers.js";
/**
 * GET /api/ar-eyewear — lista assets da loja
 * POST /api/ar-eyewear — multipart: front (obrigatório), threeQuarter?, profile?, productId, variantId?, frameWidthMm?
 */
import { authenticate } from "../shopify.server";
import { Buffer } from "node:buffer";
import {
  getShopArEyewearEnabled,
  assertArProductSlotAvailable,
  countDistinctArProductsExcludingTerminal,
  fetchShopArProductsLimit,
  insertAssetRow,
  listAssets,
  getAssetById,
  patchAsset,
  storageUpload,
  scheduleInvokeArEyewearGenerate,
  normalizeArReferenceImageBuffer,
  isArEyewearConfigured,
  arEyewearSupabaseConfigError,
  normalizeAccessoryType,
  detectAndPersistAccessoryType,
  setProductArAccessoryTypeMetafield,
  ensureArAccessoryTypeMetafieldDefinition,
  enrichAssetsWithFreshAccessoryType,
  resolveWearableClass,
} from "../ar-eyewear.server";

const BUCKET_UPLOADS = "ar-eyewear-uploads";
const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

function extFromType(type) {
  if (type === "image/png") return "png";
  if (type === "image/webp") return "webp";
  return "jpg";
}

function isFileField(file) {
  return file && typeof file.arrayBuffer === "function";
}

async function validateImage(file) {
  if (!isFileField(file)) {
    return { ok: false, error: "Invalid file" };
  }
  const type = (file.type || "").toLowerCase();
  if (!ALLOWED.has(type)) {
    return { ok: false, error: `Tipo não permitido: ${type || "unknown"}` };
  }
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length > MAX_BYTES) {
    return { ok: false, error: `Arquivo muito grande (máx ${MAX_BYTES / 1024 / 1024}MB)` };
  }
  const normalized = await normalizeArReferenceImageBuffer(buf, type);
  return { ok: true, buf: normalized.buf, type: normalized.type };
}

async function validateImageOptional(file) {
  if (!isFileField(file)) {
    return { ok: true, skip: true };
  }
  return validateImage(file);
}

export async function loader({ request }) {
  try {
    const { admin, session } = await authenticate.admin(request);
    if (!(await getShopArEyewearEnabled(session.shop))) {
      return Response.json({ error: "AR Eyewear disabled for this shop" }, { status: 403 });
    }
    if (!isArEyewearConfigured()) {
      return Response.json(
        {
          error: arEyewearSupabaseConfigError() || "Supabase not configured",
        },
        { status: 500 },
      );
    }
    const rowsRaw = await listAssets(session.shop, { limit: 100 });
    // Re-deteção defensiva do accessory_type com dados actuais da Shopify.
    // Corrige valores antigos em BD (quando criados antes da deteção por
    // categoria) e persiste o valor correcto de forma "fire-and-forget".
    const rows = await enrichAssetsWithFreshAccessoryType(admin, rowsRaw);
    const { max: arProductsMax, plan: billingPlan } = await fetchShopArProductsLimit(session.shop);
    const arProductsUsed = await countDistinctArProductsExcludingTerminal(session.shop);
    return Response.json({
      assets: rows,
      arProductsMax,
      arProductsUsed,
      billingPlan,
      arProductsUnlimited: arProductsMax == null,
    });
  } catch (e) {
    console.error("[api.ar-eyewear] loader", e);
    return Response.json({ error: e.message || "Unauthorized" }, { status: 401 });
  }
}

export async function action({ request }) {
  try {
    const { admin, session } = await authenticate.admin(request);
    if (!(await getShopArEyewearEnabled(session.shop))) {
      return Response.json({ error: "AR Eyewear disabled for this shop" }, { status: 403 });
    }
    if (!isArEyewearConfigured()) {
      return Response.json(
        {
          error: arEyewearSupabaseConfigError() || "Supabase not configured",
        },
        { status: 500 },
      );
    }

    const ct = request.headers.get("content-type") || "";
    if (!ct.includes("multipart/form-data")) {
      return Response.json({ error: "Expected multipart/form-data" }, { status: 400 });
    }

    const form = await request.formData();
    const productId = String(form.get("productId") || "").trim();
    if (!productId) {
      return Response.json({ error: "productId is required" }, { status: 400 });
    }
    const variantId = String(form.get("variantId") || "").trim() || null;
    const frameWidthMmRaw = form.get("frameWidthMm");
    const frameWidthMm =
      frameWidthMmRaw != null && String(frameWidthMmRaw).trim() !== ""
        ? Number(String(frameWidthMmRaw).replace(",", "."))
        : null;
    const accessoryTypeRaw = String(form.get("accessoryType") || "").trim();
    const manualAccessoryType = normalizeAccessoryType(accessoryTypeRaw);
    const accessoryType =
      manualAccessoryType ||
      (await detectAndPersistAccessoryType(admin, productId));
    const lensProfile = String(form.get("lensProfile") || "").trim() || null;
    const wearableClass = resolveWearableClass({
      wearableClass: form.get("wearableClass"),
      accessoryType,
      lensProfile,
    });
    // Se o lojista escolheu manualmente o tipo (override), persistir também
    // no metafield para que o Liquid sirva o valor certo ao widget.
    if (manualAccessoryType) {
      try {
        await ensureArAccessoryTypeMetafieldDefinition(admin);
        await setProductArAccessoryTypeMetafield(
          admin,
          productId,
          manualAccessoryType,
        );
      } catch (e) {
        console.warn(
          "[api.ar-eyewear] setProductArAccessoryTypeMetafield manual:",
          e?.message || e,
        );
      }
    }

    const front = form.get("front");
    const threeQuarter = form.get("threeQuarter");
    const profile = form.get("profile");

    const v1 = await validateImage(front);
    const v2 = await validateImageOptional(threeQuarter);
    const v3 = await validateImageOptional(profile);
    if (!v1.ok) return Response.json({ error: `front: ${v1.error}` }, { status: 400 });
    if (!v2.ok) return Response.json({ error: `threeQuarter: ${v2.error}` }, { status: 400 });
    if (!v3.ok) return Response.json({ error: `profile: ${v3.error}` }, { status: 400 });

    try {
      await assertArProductSlotAvailable(session.shop, productId);
    } catch (slotErr) {
      if (slotErr?.code === "AR_PRODUCT_LIMIT_EXCEEDED") {
        return Response.json(
          { error: slotErr.message, code: slotErr.code },
          { status: 403 },
        );
      }
      throw slotErr;
    }

    const row = await insertAssetRow({
      shop_domain: session.shop,
      product_id: productId,
      variant_id: variantId,
      status: "uploaded",
      frame_width_mm: Number.isFinite(frameWidthMm) ? frameWidthMm : null,
      accessory_type: accessoryType,
      wearable_class: wearableClass,
      lens_profile: lensProfile,
      generation_provider: "rodin",
    });

    const id = row.id;
    const base = `${session.shop.replace(/[^\w.-]+/g, "_")}/${id}`;

    try {
      const u1 = await storageUpload(
        BUCKET_UPLOADS,
        `${base}/front.${extFromType(v1.type)}`,
        v1.buf,
        v1.type,
      );
      let u2Public = null;
      let u3Public = null;
      if (!v2.skip) {
        const u2 = await storageUpload(
          BUCKET_UPLOADS,
          `${base}/three_quarter.${extFromType(v2.type)}`,
          v2.buf,
          v2.type,
        );
        u2Public = u2.publicUrl;
      }
      if (!v3.skip) {
        const u3 = await storageUpload(
          BUCKET_UPLOADS,
          `${base}/profile.${extFromType(v3.type)}`,
          v3.buf,
          v3.type,
        );
        u3Public = u3.publicUrl;
      }

      await patchAsset(id, {
        image_front_url: u1.publicUrl,
        image_three_quarter_url: u2Public,
        image_profile_url: u3Public,
        status: "queued",
        error_message: null,
      });
      scheduleInvokeArEyewearGenerate(id, session.shop);
      const asset = (await getAssetById(id)) || row;
      return Response.json({ asset, queued: true }, { status: 202 });
    } catch (uploadErr) {
      await patchAsset(id, {
        status: "failed",
        error_message: uploadErr.message || "upload failed",
      });
      throw uploadErr;
    }
  } catch (e) {
const __authResponse = e instanceof Response
      ? (e.status >= 300 && e.status < 400
          ? e
          : new Response(null, { status: e.status === 403 ? 403 : 401 }))
      : null;
    if (__authResponse) return __authResponse;
        console.error("[api.ar-eyewear] action", e);
    if (e.message?.includes("Unauthorized") || e.status === 401) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    return Response.json({ error: e.message || "Failed" }, { status: 500 });
  }
}
