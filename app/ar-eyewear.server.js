/**
 * AR Eyewear — Supabase REST + Storage helpers (service role no servidor).
 */

import { fal } from "@fal-ai/client";
import { canonicalizeArEyewearGlbBuffer } from "./ar-eyewear-glb-canonicalize.server.js";
import {
  getArProductsMaxForPlan,
  normalizeShopifyPlanKey,
} from "./billing-plans.server.js";
import {
  sanitizeArCalibrationInput,
  defaultArCalibration,
} from "./ar-calibration.shared.js";
import {
  detectAccessoryType,
  normalizeAccessoryType,
  AR_ACCESSORY_TYPE_DEFAULT,
  AR_ACCESSORY_TYPES,
} from "./ar-accessory-type.shared.js";
import { buildSupersededArEyewearErrorMessage } from "./ar-eyewear-messages.shared.js";

export {
  sanitizeArCalibrationInput,
  defaultArCalibration,
  buildCalibrationForRotationEditor,
} from "./ar-calibration.shared.js";
export {
  AR_ACCESSORY_TYPES,
  AR_ACCESSORY_TYPE_DEFAULT,
  normalizeAccessoryType,
  detectAccessoryType,
} from "./ar-accessory-type.shared.js";
export {
  AR_WEARABLE_CLASSES,
  resolveWearableClass,
  normalizeWearableClass,
  listWearableClassOptions,
} from "./ar-wearable-class.shared.js";

const TABLE = "ar_eyewear_assets";

const AR_SCHEMA_MIGRATION_HINT =
  "Execute supabase/patches/supabase_migrate_ar_rodin_pipeline.sql no Supabase SQL Editor (colunas wearable_class, lens_profile, image_urls, etc.).";

function enrichSupabaseDbError(message, status, bodyText) {
  const base = `Insert failed: ${status} ${bodyText.slice(0, 300)}`;
  if (bodyText.includes("PGRST204") || /Could not find the '.*' column/.test(bodyText)) {
    return `${base} — ${AR_SCHEMA_MIGRATION_HINT}`;
  }
  return base;
}

/** Estados finais que libertam o “slot” de produto AR (permite novo envio do mesmo product_id). */
const AR_EYEWEAR_TERMINAL_STATUSES = new Set(["failed", "rejected"]);

/**
 * AR Eyewear exige service role: anon não cria buckets nem ignora RLS em storage/objects.
 * URL: preferir SUPABASE_URL no servidor (alinhado ao worker no Railway).
 */
function getSupabaseConfig() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ""
  ).trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return { url, key };
}

function headers(key, extra = {}) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

export function isArEyewearConfigured() {
  const { url, key } = getSupabaseConfig();
  return Boolean(url && key);
}

export function arEyewearSupabaseConfigError() {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ""
  ).trim();
  const sr = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url) {
    return "Defina SUPABASE_URL ou VITE_SUPABASE_URL no servidor.";
  }
  if (!sr) {
    return "Defina SUPABASE_SERVICE_ROLE_KEY (chave service_role do Supabase, não a anon). Sem ela, buckets e uploads de Storage falham.";
  }
  return null;
}

let arEyewearBucketsEnsured = false;

function isBucketAlreadyExistsResponse(status, bodyText) {
  const t = String(bodyText || "").toLowerCase();
  if (status === 409) return true;
  return (
    t.includes("already exists") ||
    t.includes("duplicate") ||
    t.includes("resource already exists") ||
    t.includes("bucket already exists")
  );
}

async function listStorageBucketIds(base, key) {
  const res = await fetch(`${base}/storage/v1/bucket`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const t = await res.text().catch(() => "");
  if (!res.ok) {
    throw new Error(
      `Listar buckets falhou (${res.status}). Verifique SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY. ${t.slice(0, 280)}`,
    );
  }
  let rows;
  try {
    rows = JSON.parse(t);
  } catch {
    throw new Error(`Resposta inválida ao listar buckets: ${t.slice(0, 200)}`);
  }
  const ids = new Set();
  for (const b of Array.isArray(rows) ? rows : []) {
    if (b?.id) ids.add(String(b.id));
    if (b?.name) ids.add(String(b.name));
  }
  return ids;
}

async function tryCreateStorageBucket(base, key, name, isPublic) {
  const paths = [`${base}/storage/v1/bucket`, `${base}/storage/v1/bucket/`];
  const bodies = [
    { name, public: isPublic },
    { id: name, name, public: isPublic },
  ];
  let lastErr = "";
  for (const path of paths) {
    for (const body of bodies) {
      const res = await fetch(path, {
        method: "POST",
        headers: headers(key),
        body: JSON.stringify(body),
      });
      const t = await res.text().catch(() => "");
      if (res.ok) return true;
      if (isBucketAlreadyExistsResponse(res.status, t)) return true;
      lastErr = `${res.status} ${t.slice(0, 320)}`;
    }
  }
  throw new Error(`Criar bucket "${name}" falhou: ${lastErr}`);
}

/**
 * Garante buckets via API + confirma com listagem (evita "Bucket not found").
 */
export async function ensureArEyewearStorageBuckets() {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) {
    const hint = arEyewearSupabaseConfigError();
    throw new Error(hint || "Supabase not configured");
  }
  const base = url.replace(/\/$/, "");
  const specs = [
    ["ar-eyewear-uploads", false],
    ["ar-eyewear-glb", true],
  ];
  let ids = await listStorageBucketIds(base, key);
  for (const [name, isPublic] of specs) {
    if (ids.has(name)) continue;
    await tryCreateStorageBucket(base, key, name, isPublic);
  }
  ids = await listStorageBucketIds(base, key);
  for (const [name] of specs) {
    if (!ids.has(name)) {
      throw new Error(
        `O bucket "${name}" não aparece no Storage após criação. Confirme o mesmo projeto em SUPABASE_URL que no dashboard e a chave service_role. Crie o bucket manualmente em Storage → New bucket.`,
      );
    }
  }
}

async function ensureArEyewearBucketsOnce() {
  if (arEyewearBucketsEnsured) return;
  await ensureArEyewearStorageBuckets();
  arEyewearBucketsEnsured = true;
}

/**
 * Upload bytes to Supabase Storage (bucket must exist).
 * @param {string} bucket
 * @param {string} path
 * @param {Buffer|Uint8Array} body
 * @param {string} contentType
 */
function encodeStorageObjectPath(path) {
  return String(path || "")
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export async function storageUpload(bucket, path, body, contentType, options = {}) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) {
    const hint = arEyewearSupabaseConfigError();
    throw new Error(hint || "Supabase not configured");
  }
  const base = url.replace(/\/$/, "");
  if (String(bucket || "").startsWith("ar-eyewear")) {
    await ensureArEyewearBucketsOnce();
  }
  const objectPath = encodeStorageObjectPath(path);
  const uploadHeaders = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": contentType,
    "x-upsert": "true",
  };
  if (options?.cacheControl) {
    uploadHeaders["cache-control"] = String(options.cacheControl);
  }
  const doUpload = () =>
    fetch(`${base}/storage/v1/object/${encodeURIComponent(bucket)}/${objectPath}`, {
      method: "POST",
      headers: uploadHeaders,
      body: Buffer.isBuffer(body) ? body : Buffer.from(body),
    });
  let res = await doUpload();
  if (!res.ok) {
    let errBody = await res.text().catch(() => "");
    if (
      String(bucket || "").startsWith("ar-eyewear") &&
      /bucket not found/i.test(errBody)
    ) {
      arEyewearBucketsEnsured = false;
      await ensureArEyewearBucketsOnce();
      res = await doUpload();
      if (!res.ok) errBody = await res.text().catch(() => "");
    }
    if (!res.ok) {
      throw new Error(`Storage upload failed: ${res.status} ${errBody.slice(0, 300)}`);
    }
  }
  const publicUrl = `${base}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectPath}`;
  return { path, publicUrl };
}

/**
 * Orientação EXIF + JPEG estável para imagens de referência Rodin (evita input invertido).
 * @param {Buffer} buf
 * @param {string} mimeType
 */
export async function normalizeArReferenceImageBuffer(buf, mimeType) {
  const type = String(mimeType || "image/jpeg").toLowerCase();
  try {
    const sharp = (await import("sharp")).default;
    const out = await sharp(buf, { failOn: "none" })
      .rotate()
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer();
    return { buf: out, type: "image/jpeg" };
  } catch (e) {
    console.warn("[ar-eyewear] normalizeArReferenceImageBuffer:", e?.message || e);
    return { buf, type: type || "image/jpeg" };
  }
}

/** URL assinada para bucket privado (1h). */
export async function storageCreateSignedUrl(bucket, path, expiresIn = 3600) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) throw new Error("Supabase not configured");
  const res = await fetch(
    `${url}/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encodeStorageObjectPath(path)}`,
    {
      method: "POST",
      headers: headers(key),
      body: JSON.stringify({ expiresIn }),
    },
  );
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Signed URL failed: ${res.status} ${t.slice(0, 200)}`);
  }
  const json = await res.json();
  const signed = json?.signedURL || json?.signedUrl;
  if (!signed) throw new Error("No signedURL in response");
  return signed.startsWith("http") ? signed : `${url}/storage/v1${signed}`;
}

export async function insertAssetRow(payload) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) throw new Error("Supabase not configured");
  const res = await fetch(`${url}/rest/v1/${TABLE}`, {
    method: "POST",
    headers: {
      ...headers(key),
      Prefer: "return=representation",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(enrichSupabaseDbError("Insert", res.status, t));
  }
  const rows = await res.json();
  return Array.isArray(rows) ? rows[0] : rows;
}

export async function listAssets(shopDomain, { limit = 50 } = {}) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) throw new Error("Supabase not configured");
  const q = new URLSearchParams({
    shop_domain: `eq.${shopDomain}`,
    order: "created_at.desc",
    limit: String(limit),
  });
  const res = await fetch(`${url}/rest/v1/${TABLE}?${q.toString()}`, {
    headers: headers(key),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`List failed: ${res.status} ${t.slice(0, 200)}`);
  }
  return res.json();
}

export async function getAssetById(id) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) throw new Error("Supabase not configured");
  const res = await fetch(
    `${url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(id)}&limit=1`,
    { headers: headers(key) },
  );
  if (!res.ok) return null;
  const rows = await res.json();
  return rows?.[0] || null;
}

export async function patchAsset(id, patch) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) throw new Error("Supabase not configured");
  const res = await fetch(`${url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      ...headers(key),
      Prefer: "return=representation",
    },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Patch failed: ${res.status} ${t.slice(0, 300)}`);
  }
  const rows = await res.json();
  return Array.isArray(rows) ? rows[0] : rows;
}

/**
 * Ao publicar, marca como rejected apenas outros envios **published** do mesmo
 * âmbito: mesmo produto e mesmo `variant_id` (string Shopify). `variant_id`
 * null = escopo “produto inteiro”; assim publicar a variante A não invalida o
 * GLB já publicado da variante B.
 */
export async function supersedeOtherPublishedAssets({
  shopDomain,
  productId,
  keepAssetId,
  variantId = null,
}) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) throw new Error("Supabase not configured");
  const q = new URLSearchParams({
    shop_domain: `eq.${shopDomain}`,
    product_id: `eq.${productId}`,
    status: "eq.published",
    id: `neq.${keepAssetId}`,
  });
  const vid =
    variantId != null && String(variantId).trim() !== ""
      ? String(variantId).trim()
      : null;
  if (vid != null) {
    q.set("variant_id", `eq.${vid}`);
  } else {
    q.set("variant_id", "is.null");
  }
  const res = await fetch(`${url}/rest/v1/${TABLE}?${q.toString()}`, {
    method: "PATCH",
    headers: {
      ...headers(key),
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      status: "rejected",
      error_message: buildSupersededArEyewearErrorMessage(keepAssetId),
    }),
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Supersede published assets failed: ${res.status} ${t.slice(0, 240)}`);
  }
}

/**
 * Claim next queued job (worker). Uses filter status=queued + order created_at.
 * For concurrent workers, add SKIP LOCKED via RPC in a follow-up.
 */
export async function claimNextQueuedJob() {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return null;
  const res = await fetch(
    `${url}/rest/v1/${TABLE}?status=eq.queued&order=created_at.asc&limit=1`,
    { headers: headers(key) },
  );
  if (!res.ok) return null;
  const rows = await res.json();
  const row = rows?.[0];
  if (!row) return null;
  const patched = await patchAsset(row.id, {
    status: "processing",
    worker_claimed_at: new Date().toISOString(),
  });
  return patched;
}

export function toProductGid(productId) {
  const raw = String(productId || "").trim();
  if (raw.startsWith("gid://")) return raw;
  if (/^\d+$/.test(raw)) return `gid://shopify/Product/${raw}`;
  return raw;
}

const METAFIELD_SET = `#graphql
  mutation ArEyewearMetafieldSet($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        id
        namespace
        key
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const METAFIELD_DEF_CREATE = `#graphql
  mutation ArEyewearMetafieldDefCreate($definition: MetafieldDefinitionInput!) {
    metafieldDefinitionCreate(definition: $definition) {
      createdDefinition {
        id
      }
      userErrors {
        field
        message
        code
      }
    }
  }
`;

/**
 * Garante definição do metafield com leitura na vitrine (Liquid / tema).
 * Ignora erro de duplicado. Falhas não bloqueiam se a loja já tiver definição manual.
 */
export async function ensureArGlbMetafieldDefinition(admin) {
  const attempts = [
    {
      name: "Omafit AR — URL do modelo 3D",
      namespace: "omafit",
      key: "ar_glb_url",
      description: "URL pública do GLB para o provador AR de óculos (Omafit).",
      type: "url",
      ownerType: "PRODUCT",
    },
    {
      name: "Omafit AR — URL do modelo 3D",
      namespace: "omafit",
      key: "ar_glb_url",
      description: "URL pública do GLB para o provador AR de óculos (Omafit).",
      type: "single_line_text_field",
      ownerType: "PRODUCT",
    },
    {
      name: "Omafit AR — URL do modelo 3D (variante)",
      namespace: "omafit",
      key: "ar_glb_url",
      description: "URL pública do GLB para o provador AR de óculos (Omafit) — nível variante.",
      type: "url",
      ownerType: "PRODUCTVARIANT",
    },
    {
      name: "Omafit AR — URL do modelo 3D (variante)",
      namespace: "omafit",
      key: "ar_glb_url",
      description: "URL pública do GLB para o provador AR de óculos (Omafit) — nível variante.",
      type: "single_line_text_field",
      ownerType: "PRODUCTVARIANT",
    },
  ];

  for (const definition of attempts) {
    const response = await admin.graphql(METAFIELD_DEF_CREATE, {
      variables: { definition },
    });
    const json = await response.json();
    const gqlErrs = json?.errors;
    if (Array.isArray(gqlErrs) && gqlErrs.length) {
      const msg = gqlErrs.map((e) => e?.message).join("; ");
      console.warn("[ar-eyewear] metafieldDefinitionCreate GraphQL:", msg);
      continue;
    }
    const payload = json?.data?.metafieldDefinitionCreate;
    const userErrors = payload?.userErrors || [];
    const isDup = userErrors.some(
      (e) =>
        /duplicate|already exists|taken|already been taken/i.test(
          String(e?.message || ""),
        ) || String(e?.code || "") === "TAKEN",
    );
    if (isDup) {
      return { ok: true, duplicate: true };
    }
    if (userErrors.length) {
      console.warn(
        "[ar-eyewear] metafieldDefinitionCreate userErrors:",
        userErrors.map((e) => e?.message).join("; "),
      );
      continue;
    }
    return { ok: true, duplicate: false };
  }
  return { ok: false };
}

/**
 * Publica URL do GLB no produto Shopify (namespace omafit, key ar_glb_url).
 */
export async function setProductArGlbMetafield(admin, productId, glbUrl) {
  const ownerId = toProductGid(productId);
  const tryTypes = ["url", "single_line_text_field"];
  let lastErr = "";
  for (const type of tryTypes) {
    const response = await admin.graphql(METAFIELD_SET, {
      variables: {
        metafields: [
          {
            ownerId,
            namespace: "omafit",
            key: "ar_glb_url",
            type,
            value: glbUrl,
          },
        ],
      },
    });
    const json = await response.json();
    const errs = json?.data?.metafieldsSet?.userErrors || [];
    if (!errs.length) {
      return json?.data?.metafieldsSet?.metafields?.[0] || null;
    }
    lastErr = errs.map((e) => e.message).join("; ");
  }
  throw new Error(lastErr || "metafieldsSet failed");
}

/**
 * Manifest AR v1 (URL JSON) — vitrine / iframe (`data-ar-manifest-url`).
 */
export async function setProductArManifestUrlMetafield(admin, productId, manifestUrl) {
  const url = String(manifestUrl || "").trim();
  if (!url) return null;
  const ownerId = toProductGid(productId);
  const tryTypes = ["url", "single_line_text_field"];
  let lastErr = "";
  for (const type of tryTypes) {
    const response = await admin.graphql(METAFIELD_SET, {
      variables: {
        metafields: [
          {
            ownerId,
            namespace: "omafit",
            key: "ar_manifest_url",
            type,
            value: url,
          },
        ],
      },
    });
    const json = await response.json();
    const errs = json?.data?.metafieldsSet?.userErrors || [];
    if (!errs.length) {
      return json?.data?.metafieldsSet?.metafields?.[0] || null;
    }
    lastErr = errs.map((e) => e.message).join("; ");
  }
  throw new Error(lastErr || "metafieldsSet (ar_manifest_url) failed");
}

export async function ensureArManifestUrlMetafieldDefinition(admin) {
  const attempts = [
    {
      name: "Omafit AR — manifest URL",
      namespace: "omafit",
      key: "ar_manifest_url",
      description: "URL do manifest AR v1 (JSON) gerado no ingest Rodin.",
      type: "url",
      ownerType: "PRODUCT",
    },
    {
      name: "Omafit AR — manifest URL",
      namespace: "omafit",
      key: "ar_manifest_url",
      description: "URL do manifest AR v1 (JSON) gerado no ingest Rodin.",
      type: "single_line_text_field",
      ownerType: "PRODUCT",
    },
  ];
  for (const definition of attempts) {
    try {
      const response = await admin.graphql(METAFIELD_DEF_CREATE, {
        variables: { definition },
      });
      const json = await response.json();
      const userErrors = json?.data?.metafieldDefinitionCreate?.userErrors || [];
      const isDup = userErrors.some((e) =>
        /duplicate|already exists|taken/i.test(String(e?.message || "")),
      );
      if (!userErrors.length || isDup) return { ok: true };
    } catch (e) {
      console.warn("[ar-eyewear] ensureArManifestUrlMetafieldDefinition:", e?.message || e);
    }
  }
  return { ok: false };
}

export function toVariantGid(variantId) {
  const raw = String(variantId || "").trim();
  if (raw.startsWith("gid://")) return raw;
  if (/^\d+$/.test(raw)) return `gid://shopify/ProductVariant/${raw}`;
  return raw;
}

/**
 * Publica URL do GLB numa variante Shopify (namespace omafit, key ar_glb_url).
 */
export async function setVariantArGlbMetafield(admin, variantId, glbUrl) {
  const ownerId = toVariantGid(variantId);
  const tryTypes = ["url", "single_line_text_field"];
  let lastErr = "";
  for (const type of tryTypes) {
    const response = await admin.graphql(METAFIELD_SET, {
      variables: {
        metafields: [
          {
            ownerId,
            namespace: "omafit",
            key: "ar_glb_url",
            type,
            value: glbUrl,
          },
        ],
      },
    });
    const json = await response.json();
    const errs = json?.data?.metafieldsSet?.userErrors || [];
    if (!errs.length) {
      return json?.data?.metafieldsSet?.metafields?.[0] || null;
    }
    lastErr = errs.map((e) => e.message).join("; ");
  }
  throw new Error(lastErr || "metafieldsSet (variant) failed");
}

/**
 * Metafield de calibração do modelo 3D no widget AR.
 * namespace: omafit / key: ar_calibration / type: json / PRODUCT + PRODUCTVARIANT.
 * Valores (todos opcionais, clamped em `sanitizeArCalibrationInput`):
 *   rx, ry, rz   → graus (defaults: 0, 0, 0) — **único ajuste exposto no admin**
 *                  na página "Calibrar"; alinhado ao `calibRot` do widget.
 *   bridgeY      → retido no schema por compatibilidade; ignorado pelo pipeline.
 *   wearX, wearY, wearZ → defaults por tipo de acessório (pulseira/óculos/…);
 *                          não editáveis no admin — repostos ao guardar.
 *   scale        → default por tipo; não editável no admin.
 */
const AR_CALIBRATION_METAFIELD = {
  namespace: "omafit",
  key: "ar_calibration",
  type: "json",
};

/**
 * Metafield determinístico com o tipo de acessório AR do produto.
 * Evita que o Liquid tenha de adivinhar via tags/categoria — é o valor
 * resolvido no servidor no momento da criação do asset.
 * namespace: omafit / key: ar_accessory_type / type: single_line_text_field
 */
const AR_ACCESSORY_TYPE_METAFIELD = {
  namespace: "omafit",
  key: "ar_accessory_type",
  type: "single_line_text_field",
};

export async function ensureArCalibrationMetafieldDefinition(admin) {
  const attempts = [
    {
      name: "Omafit AR — Calibração do modelo 3D",
      namespace: AR_CALIBRATION_METAFIELD.namespace,
      key: AR_CALIBRATION_METAFIELD.key,
      description:
        "Rotação fina (rx, ry, rz) do modelo 3D no provador AR Omafit. Posição e escala usam valores por defeito do tipo de acessório.",
      type: AR_CALIBRATION_METAFIELD.type,
      ownerType: "PRODUCT",
    },
    {
      name: "Omafit AR — Calibração do modelo 3D (variante)",
      namespace: AR_CALIBRATION_METAFIELD.namespace,
      key: AR_CALIBRATION_METAFIELD.key,
      description:
        "Rotação fina (rx, ry, rz) do modelo 3D por variante no provador AR Omafit. Posição e escala: valores por defeito do tipo.",
      type: AR_CALIBRATION_METAFIELD.type,
      ownerType: "PRODUCTVARIANT",
    },
  ];
  for (const definition of attempts) {
    const response = await admin.graphql(METAFIELD_DEF_CREATE, {
      variables: { definition },
    });
    const json = await response.json();
    if (Array.isArray(json?.errors) && json.errors.length) {
      console.warn(
        "[ar-eyewear] ensureArCalibrationMetafieldDefinition GraphQL:",
        json.errors.map((e) => e?.message).join("; "),
      );
      continue;
    }
    const userErrors = json?.data?.metafieldDefinitionCreate?.userErrors || [];
    const isDup = userErrors.some(
      (e) =>
        /duplicate|already exists|taken|already been taken/i.test(
          String(e?.message || ""),
        ) || String(e?.code || "") === "TAKEN",
    );
    if (isDup) continue;
    if (userErrors.length) {
      console.warn(
        "[ar-eyewear] ensureArCalibrationMetafieldDefinition userErrors:",
        userErrors.map((e) => e?.message).join("; "),
      );
    }
  }
  return { ok: true };
}

async function setArCalibrationOnOwner(admin, ownerId, jsonValue, accessoryType) {
  const value = JSON.stringify(
    sanitizeArCalibrationInput(jsonValue, accessoryType),
  );
  const response = await admin.graphql(METAFIELD_SET, {
    variables: {
      metafields: [
        {
          ownerId,
          namespace: AR_CALIBRATION_METAFIELD.namespace,
          key: AR_CALIBRATION_METAFIELD.key,
          type: AR_CALIBRATION_METAFIELD.type,
          value,
        },
      ],
    },
  });
  const json = await response.json();
  const errs = json?.data?.metafieldsSet?.userErrors || [];
  if (errs.length) {
    throw new Error(
      errs.map((e) => e.message).join("; ") || "metafieldsSet (calibration) failed",
    );
  }
  return json?.data?.metafieldsSet?.metafields?.[0] || null;
}

export async function setProductArCalibrationMetafield(
  admin,
  productId,
  jsonValue,
  accessoryType,
) {
  return setArCalibrationOnOwner(
    admin,
    toProductGid(productId),
    jsonValue,
    accessoryType,
  );
}

export async function setVariantArCalibrationMetafield(
  admin,
  variantId,
  jsonValue,
  accessoryType,
) {
  return setArCalibrationOnOwner(
    admin,
    toVariantGid(variantId),
    jsonValue,
    accessoryType,
  );
}

const GET_PRODUCT_AR_CALIBRATION = `#graphql
  query GetProductArCalibration($id: ID!) {
    product(id: $id) {
      id
      title
      productType
      tags
      category {
        fullName
      }
      featuredImage { url }
      calibration: metafield(namespace: "omafit", key: "ar_calibration") { value }
      glb: metafield(namespace: "omafit", key: "ar_glb_url") { value }
      variants(first: 100) {
        nodes {
          id
          title
          image { url }
          calibration: metafield(namespace: "omafit", key: "ar_calibration") { value }
          glb: metafield(namespace: "omafit", key: "ar_glb_url") { value }
        }
      }
    }
  }
`;

export async function fetchProductArCalibrationContext(admin, productId) {
  const response = await admin.graphql(GET_PRODUCT_AR_CALIBRATION, {
    variables: { id: toProductGid(productId) },
  });
  const json = await response.json();
  const product = json?.data?.product;
  if (!product) return null;
  const accessoryType = detectAccessoryType({
    productType: product.productType || "",
    tags: Array.isArray(product.tags) ? product.tags : [],
    categoryFullName: product.category?.fullName || "",
  });
  const parseCal = (v) => {
    if (!v) return null;
    try {
      return sanitizeArCalibrationInput(JSON.parse(String(v)), accessoryType);
    } catch {
      return null;
    }
  };
  return {
    id: product.id,
    title: product.title || "",
    productType: product.productType || "",
    categoryFullName: product.category?.fullName || "",
    tags: Array.isArray(product.tags) ? product.tags : [],
    featuredImageUrl: product.featuredImage?.url || "",
    productGlbUrl: product.glb?.value || "",
    productCalibration: parseCal(product.calibration?.value),
    variants: (product.variants?.nodes || []).map((v) => ({
      id: v.id,
      title: v.title || "",
      imageUrl: v.image?.url || "",
      glbUrl: v.glb?.value || "",
      calibration: parseCal(v.calibration?.value),
    })),
  };
}

/**
 * Faz uma query rápida à Shopify para obter `productType` + `tags`, e
 * devolve o tipo de acessório detectado via `detectAccessoryType`.
 * Usado quando o cliente não enviou `accessoryType` explicitamente
 * (ex: ao criar um asset AR novo).
 */
/**
 * Cria (idempotentemente) a definition do metafield `omafit.ar_accessory_type`
 * a nível de produto. Usa o mesmo padrão de tentativas que a calibração.
 */
export async function ensureArAccessoryTypeMetafieldDefinition(admin) {
  const definition = {
    name: "Omafit AR — Tipo de acessório",
    namespace: AR_ACCESSORY_TYPE_METAFIELD.namespace,
    key: AR_ACCESSORY_TYPE_METAFIELD.key,
    description:
      "Tipo de acessório AR (glasses | necklace | watch | bracelet). Determina a stack de tracking no provador.",
    type: AR_ACCESSORY_TYPE_METAFIELD.type,
    ownerType: "PRODUCT",
  };
  try {
    const response = await admin.graphql(METAFIELD_DEF_CREATE, {
      variables: { definition },
    });
    const json = await response.json();
    if (Array.isArray(json?.errors) && json.errors.length) {
      console.warn(
        "[ar-eyewear] ensureArAccessoryTypeMetafieldDefinition GraphQL:",
        json.errors.map((e) => e?.message).join("; "),
      );
      return { ok: false };
    }
    const userErrors = json?.data?.metafieldDefinitionCreate?.userErrors || [];
    const isDup = userErrors.some(
      (e) =>
        /duplicate|already exists|taken|already been taken/i.test(
          String(e?.message || ""),
        ) || String(e?.code || "") === "TAKEN",
    );
    if (!isDup && userErrors.length) {
      console.warn(
        "[ar-eyewear] ensureArAccessoryTypeMetafieldDefinition userErrors:",
        userErrors.map((e) => e?.message).join("; "),
      );
    }
    return { ok: true };
  } catch (e) {
    console.warn(
      "[ar-eyewear] ensureArAccessoryTypeMetafieldDefinition falhou:",
      e?.message || e,
    );
    return { ok: false };
  }
}

/**
 * Grava (ou sobrescreve) `omafit.ar_accessory_type` no produto com o tipo
 * detectado. Se `type` vier inválido, usa o DEFAULT. Erros são registados
 * mas não bloqueiam o fluxo chamador (fire-and-forget-friendly).
 */
export async function setProductArAccessoryTypeMetafield(admin, productId, type) {
  const safe = normalizeAccessoryType(type) || AR_ACCESSORY_TYPE_DEFAULT;
  try {
    const response = await admin.graphql(METAFIELD_SET, {
      variables: {
        metafields: [
          {
            ownerId: toProductGid(productId),
            namespace: AR_ACCESSORY_TYPE_METAFIELD.namespace,
            key: AR_ACCESSORY_TYPE_METAFIELD.key,
            type: AR_ACCESSORY_TYPE_METAFIELD.type,
            value: safe,
          },
        ],
      },
    });
    const json = await response.json();
    const errs = json?.data?.metafieldsSet?.userErrors || [];
    if (errs.length) {
      console.warn(
        "[ar-eyewear] setProductArAccessoryTypeMetafield userErrors:",
        errs.map((e) => e?.message).join("; "),
      );
      return null;
    }
    return json?.data?.metafieldsSet?.metafields?.[0] || null;
  } catch (e) {
    console.warn(
      "[ar-eyewear] setProductArAccessoryTypeMetafield falhou:",
      e?.message || e,
    );
    return null;
  }
}

/**
 * Detecta o tipo de acessório para um produto e persiste-o no metafield
 * `omafit.ar_accessory_type`. Retorna o tipo detectado. Operação best-effort:
 * falhas na gravação do metafield não bloqueiam a detecção.
 */
export async function detectAndPersistAccessoryType(admin, productId) {
  const type = await detectAccessoryTypeForProduct(admin, productId);
  try {
    await ensureArAccessoryTypeMetafieldDefinition(admin);
    await setProductArAccessoryTypeMetafield(admin, productId, type);
  } catch (e) {
    console.warn(
      "[ar-eyewear] detectAndPersistAccessoryType persist falhou:",
      e?.message || e,
    );
  }
  return type;
}

export async function detectAccessoryTypeForProduct(admin, productId) {
  try {
    const response = await admin.graphql(
      `#graphql
        query ArAccessoryTypeProbe($id: ID!) {
          product(id: $id) {
            title
            productType
            tags
            category { fullName }
          }
        }
      `,
      { variables: { id: toProductGid(productId) } },
    );
    const json = await response.json();
    const p = json?.data?.product;
    if (!p) return AR_ACCESSORY_TYPE_DEFAULT;
    return detectAccessoryType({
      tags: p.tags,
      productType: p.productType,
      categoryFullName: p.category?.fullName,
      title: p.title,
    });
  } catch (e) {
    console.warn(
      "[ar-eyewear] detectAccessoryTypeForProduct falhou:",
      e?.message || e,
    );
    return AR_ACCESSORY_TYPE_DEFAULT;
  }
}

/**
 * Query batch para obter título / tipo / tags / categoria de vários produtos
 * de uma só vez (1 round-trip). `nodes(ids: [...])` da Admin API aceita GIDs.
 */
const AR_ACCESSORY_NODES_QUERY = `#graphql
  query ArAccessoryTypeNodes($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        title
        productType
        tags
        category { fullName }
      }
    }
  }
`;

const AR_ACCESSORY_NODES_QUERY_NO_CAT = `#graphql
  query ArAccessoryTypeNodesNoCat($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        title
        productType
        tags
      }
    }
  }
`;

/**
 * Dado `admin` + lista de assets, devolve um `Map<productId, accessoryType>` re-detectado
 * com os dados actuais da Shopify. Funciona em batches de 100 (limite nodes()).
 * Silencia falhas por produto (retorna default) para não bloquear a listagem.
 */
export async function refreshAccessoryTypeForAssets(admin, assets = []) {
  /** @type {Map<string, string>} */
  const byProduct = new Map();
  if (!admin || !Array.isArray(assets) || !assets.length) return byProduct;

  const productIds = Array.from(
    new Set(
      assets
        .map((a) => String(a?.product_id ?? "").trim())
        .filter(Boolean),
    ),
  );
  if (!productIds.length) return byProduct;

  const gids = productIds.map((pid) => toProductGid(pid));
  const BATCH = 100;
  let useCategory = true;
  for (let i = 0; i < gids.length; i += BATCH) {
    const slice = gids.slice(i, i + BATCH);
    try {
      const res = await admin.graphql(
        useCategory ? AR_ACCESSORY_NODES_QUERY : AR_ACCESSORY_NODES_QUERY_NO_CAT,
        { variables: { ids: slice } },
      );
      const json = await res.json();
      if (Array.isArray(json?.errors) && json.errors.length) {
        const msg = json.errors.map((e) => e?.message || "").join(" ");
        if (useCategory && /category|fullName|unknown field|Field ['"]?category/i.test(msg)) {
          useCategory = false;
          i -= BATCH;
          continue;
        }
        console.warn("[ar-eyewear] refreshAccessoryTypeForAssets errors:", msg);
        continue;
      }
      const nodes = Array.isArray(json?.data?.nodes) ? json.data.nodes : [];
      for (const node of nodes) {
        if (!node?.id) continue;
        const numericId = String(node.id).match(/Product\/(\d+)/)?.[1] || null;
        if (!numericId) continue;
        const type = detectAccessoryType({
          tags: node.tags,
          productType: node.productType,
          categoryFullName: node.category?.fullName,
          title: node.title,
        });
        byProduct.set(numericId, type);
      }
    } catch (e) {
      console.warn(
        "[ar-eyewear] refreshAccessoryTypeForAssets batch falhou:",
        e?.message || e,
      );
    }
  }
  return byProduct;
}

/**
 * Aplica o re-detect em `assets` (in-place retornando cópia), e persiste na BD
 * as correções onde `accessory_type` está desactualizado. Erros de persistência
 * não bloqueiam (apenas log). Retorna a lista de assets com o campo corrigido.
 */
export async function enrichAssetsWithFreshAccessoryType(admin, assets = []) {
  const byProduct = await refreshAccessoryTypeForAssets(admin, assets);
  if (!byProduct.size) return assets;
  const out = [];
  const toPersist = [];
  for (const a of assets) {
    const pid = String(a?.product_id ?? "").trim();
    const fresh = pid ? byProduct.get(pid) : null;
    if (fresh && fresh !== a.accessory_type) {
      out.push({ ...a, accessory_type: fresh });
      toPersist.push({ id: a.id, product_id: pid, accessory_type: fresh });
    } else {
      out.push(a);
    }
  }
  for (const row of toPersist) {
    patchAsset(row.id, { accessory_type: row.accessory_type }).catch((e) => {
      console.warn(
        "[ar-eyewear] enrichAssetsWithFreshAccessoryType persist falhou:",
        row.id,
        e?.message || e,
      );
    });
  }
  // Backfill do metafield `omafit.ar_accessory_type` para TODOS os produtos
  // (não só os corrigidos). Garante que lojas antigas passem a ter o metafield
  // populado na próxima vez que abrem a lista de envios. Operação fire-and-forget.
  (async () => {
    try {
      await ensureArAccessoryTypeMetafieldDefinition(admin);
      const done = new Set();
      for (const [pid, type] of byProduct.entries()) {
        if (done.has(pid)) continue;
        done.add(pid);
        await setProductArAccessoryTypeMetafield(admin, pid, type);
      }
    } catch (e) {
      console.warn(
        "[ar-eyewear] backfill metafield ar_accessory_type falhou:",
        e?.message || e,
      );
    }
  })();
  return out;
}

export async function getShopArEyewearEnabled(shopDomain) {
  if (process.env.OMAFIT_AR_EYEWEAR_OPEN_BETA === "1") return true;
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return false;
  const res = await fetch(
    `${url}/rest/v1/shopify_shops?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=ar_eyewear_enabled&limit=1`,
    { headers: headers(key) },
  );
  if (!res.ok) return true;
  const rows = await res.json();
  if (!rows?.length) return true;
  return Boolean(rows[0]?.ar_eyewear_enabled);
}

export async function setShopArEyewearEnabled(shopDomain, enabled) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) throw new Error("Supabase not configured");
  const res = await fetch(
    `${url}/rest/v1/shopify_shops?shop_domain=eq.${encodeURIComponent(shopDomain)}`,
    {
      method: "PATCH",
      headers: {
        ...headers(key),
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        ar_eyewear_enabled: Boolean(enabled),
        updated_at: new Date().toISOString(),
      }),
    },
  );
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`shopify_shops patch failed: ${res.status} ${t.slice(0, 200)}`);
  }
}

async function fetchShopRowForArLimit(shopDomain) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) {
    return { plan: "ondemand", ar_products_max: undefined };
  }
  const base = `${url}/rest/v1/shopify_shops?shop_domain=eq.${encodeURIComponent(shopDomain)}&limit=1`;
  const h = headers(key);
  let res = await fetch(`${base}&select=plan,ar_products_max`, { headers: h });
  if (!res.ok) {
    res = await fetch(`${base}&select=plan`, { headers: h });
  }
  if (!res.ok) return { plan: "ondemand", ar_products_max: undefined };
  const rows = await res.json();
  const row = rows?.[0];
  return {
    plan: normalizeShopifyPlanKey(row?.plan || "ondemand"),
    ar_products_max: row?.ar_products_max,
  };
}

/**
 * Limite de produtos AR distintos para a loja (plano + coluna opcional em shopify_shops).
 * @returns {{ max: number|null, plan: string }} max null = ilimitado
 */
export async function fetchShopArProductsLimit(shopDomain) {
  const row = await fetchShopRowForArLimit(shopDomain);
  const plan = row.plan;
  const raw = row.ar_products_max;
  if (raw !== undefined && raw !== null && String(raw).trim() !== "") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) {
      return { max: n, plan };
    }
  }
  return { max: getArProductsMaxForPlan(plan), plan };
}

function isNonTerminalArStatus(status) {
  return !AR_EYEWEAR_TERMINAL_STATUSES.has(String(status || "").toLowerCase());
}

/**
 * Conta product_id distintos com pelo menos um asset em estado não terminal.
 */
export async function countDistinctArProductsExcludingTerminal(shopDomain) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return 0;
  const res = await fetch(
    `${url}/rest/v1/${TABLE}?shop_domain=eq.${encodeURIComponent(shopDomain)}&select=product_id,status&limit=5000`,
    { headers: headers(key) },
  );
  if (!res.ok) return 0;
  const rows = await res.json();
  const set = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    const pid = r?.product_id != null ? String(r.product_id).trim() : "";
    if (!pid) continue;
    if (!isNonTerminalArStatus(r?.status)) continue;
    set.add(pid);
  }
  return set.size;
}

export async function shopHasNonTerminalAssetForProduct(shopDomain, productId) {
  const pid = String(productId || "").trim();
  if (!pid) return false;
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return false;
  const res = await fetch(
    `${url}/rest/v1/${TABLE}?shop_domain=eq.${encodeURIComponent(shopDomain)}&product_id=eq.${encodeURIComponent(pid)}&select=id,status&limit=200`,
    { headers: headers(key) },
  );
  if (!res.ok) return false;
  const rows = await res.json();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (isNonTerminalArStatus(r?.status)) return true;
  }
  return false;
}

/**
 * Garante que a loja pode abrir pipeline AR para este product_id (respeita limite por plano).
 * @throws {Error} com code AR_PRODUCT_LIMIT_EXCEEDED quando bloqueado
 */
export async function assertArProductSlotAvailable(shopDomain, productId) {
  const { max } = await fetchShopArProductsLimit(shopDomain);
  if (max == null || !Number.isFinite(max)) return;
  if (await shopHasNonTerminalAssetForProduct(shopDomain, productId)) return;
  const used = await countDistinctArProductsExcludingTerminal(shopDomain);
  if (used >= max) {
    const err = new Error(
      `Limite de produtos AR do plano atingido (${max} produtos). Atualize o plano ou conclua/remova envios em curso para libertar slots.`,
    );
    /** @type {Error & { code?: string }} */
    const e = err;
    e.code = "AR_PRODUCT_LIMIT_EXCEEDED";
    throw err;
  }
}

export function hasArEyewearFalConfigured() {
  return Boolean((process.env.FAL_API_KEY || "").trim());
}

/** Providers Rodin / worker queue (não usar fluxo Tripo legado no Node). */
export function isArEyewearWorkerQueueProvider(generationProvider) {
  const p = String(generationProvider || "rodin").trim().toLowerCase();
  if (!p) return true;
  return p === "rodin" || p === "hyper3d" || p === "triposr";
}

/** Só a fila externa Python consome jobs; a app não gera Rodin no Node. */
export function isArEyewearExternalWorkerOnly() {
  return /^(1|true|yes|on)$/i.test(String(process.env.AR_MESH_WORKER_EXTERNAL || "").trim());
}

/**
 * Gera GLB via FAL e atualiza o asset.
 *
 * Se FAL_API_KEY existir no servidor da app, corre o fluxo completo no Node (polling pode
 * levar vários minutos). Edge Functions no Supabase limitam a ~150–400s e falham com 500/504
 * em jobs Tripo longos.
 *
 * Sem FAL_API_KEY no servidor, usa a Edge Function (precisa de secret lá; arriscado para jobs longos).
 */

/**
 * Agenda `invokeArEyewearGenerate` no próximo tick do event loop (desacoplado do request HTTP).
 * Evita que runtimes/proxies cancelem trabalho longo ligado ao ciclo de vida do pedido.
 */
export function scheduleInvokeArEyewearGenerate(assetId, shopDomain) {
  const id = String(assetId || "").trim();
  const shop = String(shopDomain || "").trim();
  setImmediate(() => {
    void (async () => {
      const row = id ? await getAssetById(id) : null;
      const provider = String(row?.generation_provider || "rodin").trim().toLowerCase();
      if (isArEyewearWorkerQueueProvider(provider)) {
        if (isArEyewearExternalWorkerOnly()) {
          console.log("[ar-eyewear] scheduleInvokeArEyewearGenerate:skip (worker externo)", {
            assetId: id,
            generation_provider: provider || "rodin",
          });
          return;
        }
        const { invokeArEyewearRodinPipeline } = await import("./ar-eyewear-rodin.server.js");
        await invokeArEyewearRodinPipeline(id, shop);
        return;
      }
      await invokeArEyewearGenerate(id, shop);
    })().catch(async (genErr) => {
      if (!id) return;
      try {
        await patchAsset(id, {
          status: "failed",
          error_message: genErr?.message || "Falha na geração 3D",
        });
      } catch (patchErr) {
        console.error("[ar-eyewear] scheduleInvokeArEyewearGenerate patch falhou:", patchErr);
      }
    });
  });
}

export async function invokeArEyewearGenerate(assetId, shopDomain) {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) throw new Error("Supabase not configured");

  const id = String(assetId || "").trim();
  if (!id) throw new Error("assetId obrigatório");

  const useNodeFal = hasArEyewearFalConfigured();
  console.log("[ar-eyewear] invokeArEyewearGenerate:start", {
    assetId: id,
    shopDomain: String(shopDomain || "").trim() || "(from row)",
    generationPath: useNodeFal ? "app_server (FAL no Node)" : "supabase_edge (ar-eyewear-generate)",
    falApiKeyOnServer: useNodeFal,
  });

  if (useNodeFal) {
    const row = await getAssetById(id);
    if (!row) throw new Error("Asset não encontrado");
    const resolvedShop = String(row.shop_domain || shopDomain || "").trim();
    if (shopDomain && row.shop_domain !== shopDomain) {
      throw new Error("shop_domain mismatch");
    }
    const imageUrl = String(row.image_front_url || "").trim();
    if (!imageUrl) throw new Error("Asset sem image_front_url");

    await patchAsset(id, {
      status: "processing",
      error_message: null,
      generation_provider: "fal",
    });

    const cfg = falConfig();
    let falOut;
    try {
      falOut = await generateGlbDraftViaFal({
        shopDomain: resolvedShop,
        assetId: id,
        imageUrl,
      });
    } catch (primaryErr) {
      const fallbackModel = String(cfg.fallbackModelId || "").trim();
      const primaryModel = String(cfg.modelId || "").trim();
      const canFallback =
        fallbackModel &&
        fallbackModel !== primaryModel &&
        shouldFallbackFalModel(primaryErr);
      if (!canFallback) throw primaryErr;
      console.warn("[ar-eyewear] fallback para modelo FAL alternativo:", {
        from: primaryModel,
        to: fallbackModel,
        reason: String(primaryErr?.message || primaryErr).slice(0, 220),
      });
      falOut = await generateGlbDraftViaFal({
        shopDomain: resolvedShop,
        assetId: id,
        imageUrl,
        modelIdOverride: fallbackModel,
      });
    }
    const glbDraftUrl = falOut.publicUrl;
    const logTail = (falOut.generationLogs || "").trim();
    const asset = await patchAsset(id, {
      status: "pending_review",
      glb_draft_url: glbDraftUrl,
      error_message: null,
      generation_provider: "fal",
      generation_request_id: falOut.requestId,
      generation_logs:
        (logTail ? `${logTail}\n` : "") +
        "generation_path=app_server (FAL @fal-ai/client subscribe no Node)",
    });
    console.log("[ar-eyewear] invokeArEyewearGenerate:done", {
      assetId: id,
      generationPath: "app_server",
      requestId: falOut.requestId || null,
    });
    return {
      ok: true,
      glbDraftUrl,
      asset,
      generationPath: "app_server",
    };
  }

  const fnUrl = `${url.replace(/\/$/, "")}/functions/v1/ar-eyewear-generate`;
  console.log("[ar-eyewear] invokeArEyewearGenerate:edge_fetch", { fnUrl, assetId: id });
  const edgeSecret = String(process.env.OMAFIT_EDGE_SECRET || "").trim();
  const res = await fetch(fnUrl, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(edgeSecret ? { "x-omafit-edge-secret": edgeSecret } : {}),
    },
    body: JSON.stringify({
      assetId: id,
      shopDomain: String(shopDomain || "").trim(),
    }),
  });
  const txt = await res.text().catch(() => "");
  let json = {};
  try {
    json = txt ? JSON.parse(txt) : {};
  } catch {
    json = { raw: txt };
  }
  if (!res.ok) {
    throw new Error(
      json?.error ||
        `Edge function failed: ${res.status} ${txt.slice(0, 300)}. ` +
          "Defina FAL_API_KEY no servidor da app para gerar no Node (recomendado).",
    );
  }
  console.log("[ar-eyewear] invokeArEyewearGenerate:edge_ok", {
    assetId: id,
    ok: json?.ok,
    requestId: json?.requestId || null,
  });
  return json;
}

function falConfig() {
  return {
    apiKey: (process.env.FAL_API_KEY || "").trim(),
    modelId: (process.env.FAL_MODEL_ID || "tripo3d/tripo/v2.5/image-to-3d").trim(),
    baseUrl: (process.env.FAL_BASE_URL || "https://queue.fal.run").trim().replace(/\/$/, ""),
    timeoutSeconds: Number(process.env.FAL_TIMEOUT_SECONDS || 1800),
    pollSeconds: Number(process.env.FAL_POLL_SECONDS || 4),
    /** "low" | "normal" — env FAL_QUEUE_PRIORITY (default normal). */
    queuePriority: String(process.env.FAL_QUEUE_PRIORITY || "normal").trim().toLowerCase() === "low" ? "low" : "normal",
    /** Segundos para header x-fal-request-timeout no submit (fila antes de arrancar). Opcional. */
    startTimeoutSeconds: (() => {
      const n = Number.parseInt(String(process.env.FAL_START_TIMEOUT_SECONDS || "").trim(), 10);
      return Number.isFinite(n) && n > 1 ? n : undefined;
    })(),
    /** "polling" | "streaming" — env FAL_QUEUE_SUBSCRIBE_MODE (default polling). */
    queueSubscribeMode: String(process.env.FAL_QUEUE_SUBSCRIBE_MODE || "polling")
      .trim()
      .toLowerCase(),
    fallbackModelId: (
      process.env.FAL_FALLBACK_MODEL_ID || "tripo3d/h3.1/image-to-3d"
    ).trim(),
  };
}

/** Mensagem amigável para erros conhecidos da API/queue FAL (ex.: 503 Runner Scheduling Failure). */
function formatFalClientError(err) {
  const msg = String(err?.message || err);
  const status = err?.status ?? err?.response?.status;
  const body = err?.body ?? err?.response?.data;
  const bodyStr =
    body && typeof body === "object"
      ? JSON.stringify(body)
      : typeof body === "string"
        ? body
        : "";
  const combined = `${msg} ${bodyStr}`;
  const is503 =
    status === 503 ||
    /\b503\b/.test(msg) ||
    /runner scheduling failure|scheduling failure/i.test(combined);
  if (is503) {
    return (
      `${msg.trim()} — FAL 503 (Runner Scheduling Failure): a plataforma não atribuiu um runner a tempo. ` +
        "Costuma ser temporário: reenfileire daqui a alguns minutos. Se persistir, abra ticket na FAL com o request_id ou experimente outro FAL_MODEL_ID."
    );
  }
  return msg;
}

function shouldFallbackFalModel(err) {
  const msg = String(err?.message || err).toLowerCase();
  return (
    /\b503\b/.test(msg) ||
    /runner scheduling failure|scheduling failure/.test(msg) ||
    /in_queue|fila estagnada|queue_stagnant|queue timeout|hard timeout|sem conclusão/.test(msg)
  );
}

/**
 * Tripo v2.5 — payload **mínimo** (rápido, como antes): só `image_url` + por defeito
 * `orientation: align_image`. Campos extra (HD, face_limit, auto_size, …) só entram
 * se as envs correspondentes estiverem definidas (ver comentários no código).
 *
 * Imagem de entrada: rotação antes do FAL (`FAL_TRIPO_INPUT_ROT_DEG`, por defeito **180**)
 * + upload para `fal.storage` — ver `resolveTripoImageUrlBeforeFal`.
 * @see https://fal.ai/models/tripo3d/tripo/v2.5/image-to-3d/api
 * @param {string} imageUrl
 */
function buildFalTripoV25ImageTo3dInput(imageUrl) {
  /** @type {Record<string, string | number | boolean>} */
  const input = { image_url: imageUrl };

  const orient = (process.env.FAL_TRIPO_ORIENTATION || "align_image").trim().toLowerCase();
  if (orient && orient !== "omit") {
    if (orient === "default" || orient === "align_image") {
      input.orientation = orient;
    }
  }

  const tex = (process.env.FAL_TRIPO_TEXTURE || "").trim().toLowerCase();
  if (tex === "hd") input.texture = "HD";
  else if (tex === "standard") input.texture = "standard";
  else if (tex === "no") input.texture = "no";

  const pbrE = process.env.FAL_TRIPO_PBR;
  if (pbrE != null && String(pbrE).trim() !== "") {
    input.pbr = !/^(0|false|no|off)$/i.test(String(pbrE).trim());
  }

  const tAlign = (process.env.FAL_TRIPO_TEXTURE_ALIGNMENT || "").trim().toLowerCase();
  if (tAlign === "original_image" || tAlign === "geometry") {
    input.texture_alignment = tAlign;
  }

  const flRaw = String(process.env.FAL_TRIPO_FACE_LIMIT || "").trim().toLowerCase();
  if (flRaw && !/^(0|omit|adaptive|auto)$/.test(flRaw)) {
    const n = parseInt(flRaw, 10);
    if (Number.isFinite(n) && n >= 4_000 && n <= 2_000_000) {
      input.face_limit = n;
    }
  }

  const autoE = process.env.FAL_TRIPO_AUTO_SIZE;
  if (autoE != null && String(autoE).trim() !== "") {
    input.auto_size = !/^(0|false|no|off)$/i.test(String(autoE).trim());
  }

  const seed = String(process.env.FAL_TRIPO_SEED || "").trim();
  if (seed && /^\d+$/.test(seed)) input.seed = parseInt(seed, 10);

  const tSeed = String(process.env.FAL_TRIPO_TEXTURE_SEED || "").trim();
  if (tSeed && /^\d+$/.test(tSeed)) input.texture_seed = parseInt(tSeed, 10);

  return input;
}

function buildFalTripoH31ImageTo3dInput(imageUrl) {
  /** @type {Record<string, string | number | boolean>} */
  const input = { image_url: imageUrl };

  const orient = (process.env.FAL_TRIPO_ORIENTATION || "align_image").trim().toLowerCase();
  if (orient === "default" || orient === "align_image") input.orientation = orient;

  const tex = (process.env.FAL_TRIPO_TEXTURE || "").trim().toLowerCase();
  input.texture = tex === "no" ? false : true;
  input.texture_quality = tex === "hd" ? "detailed" : "standard";
  input.geometry_quality = "standard";

  const pbrE = process.env.FAL_TRIPO_PBR;
  if (pbrE != null && String(pbrE).trim() !== "") {
    input.pbr = !/^(0|false|no|off)$/i.test(String(pbrE).trim());
  }

  const tAlign = (process.env.FAL_TRIPO_TEXTURE_ALIGNMENT || "").trim().toLowerCase();
  if (tAlign === "original_image" || tAlign === "geometry") {
    input.texture_alignment = tAlign;
  }

  const flRaw = String(process.env.FAL_TRIPO_FACE_LIMIT || "").trim().toLowerCase();
  if (flRaw && !/^(0|omit|adaptive|auto)$/.test(flRaw)) {
    const n = parseInt(flRaw, 10);
    if (Number.isFinite(n) && n >= 4_000 && n <= 2_000_000) input.face_limit = n;
  }

  const autoE = process.env.FAL_TRIPO_AUTO_SIZE;
  if (autoE != null && String(autoE).trim() !== "") {
    input.auto_size = !/^(0|false|no|off)$/i.test(String(autoE).trim());
  }

  const seed = String(process.env.FAL_TRIPO_SEED || "").trim();
  if (seed && /^\d+$/.test(seed)) input.model_seed = parseInt(seed, 10);
  const tSeed = String(process.env.FAL_TRIPO_TEXTURE_SEED || "").trim();
  if (tSeed && /^\d+$/.test(tSeed)) input.texture_seed = parseInt(tSeed, 10);

  return input;
}

function buildFalInputForModel(model, imageUrl) {
  if (String(model || "").includes("tripo3d/h3.1/image-to-3d")) {
    return buildFalTripoH31ImageTo3dInput(imageUrl);
  }
  return buildFalTripoV25ImageTo3dInput(imageUrl);
}

/** @returns {0|90|180|270} */
function parseTripoInputRotDeg(raw) {
  const n = parseInt(String(raw ?? "0").trim(), 10);
  if (!Number.isFinite(n)) return 0;
  const m = ((n % 360) + 360) % 360;
  if (m === 90 || m === 180 || m === 270) return /** @type {0|90|180|270} */ (m);
  return 0;
}

/**
 * Se `FAL_TRIPO_INPUT_ROT_DEG` for 90/180/270, descarrega a imagem, aplica EXIF
 * (`sharp().rotate()`), roda o ângulo extra e envia JPEG para `fal.storage`.
 * Caso contrário devolve o URL original (sem custo extra).
 *
 * Por defeito a imagem é **sempre** rodada 180° antes do FAL (`FAL_TRIPO_INPUT_ROT_DEG`
 * vazio → 180). Define `FAL_TRIPO_INPUT_ROT_DEG=0` para não rodar nem re‑upload.
 */
async function resolveTripoImageUrlBeforeFal(imageUrl) {
  const prepStartedAt = Date.now();
  const raw = process.env.FAL_TRIPO_INPUT_ROT_DEG;
  const s =
    raw == null || String(raw).trim() === "" ? "180" : String(raw).trim();
  const rot = parseTripoInputRotDeg(s);
  console.log("[ar-eyewear] FAL preflight:start", {
    imageUrlHost: (() => {
      try {
        return new URL(String(imageUrl || "")).host || "invalid-url";
      } catch {
        return "invalid-url";
      }
    })(),
    rotDeg: rot,
    rawRotEnv: raw == null ? "(unset)" : String(raw),
  });
  if (rot === 0) {
    console.log("[ar-eyewear] FAL preflight:skip_upload", {
      reason: "rotDeg=0",
      elapsedMs: Date.now() - prepStartedAt,
    });
    return { imageUrl, prepared: false, rotDeg: 0 };
  }

  console.log("[ar-eyewear] FAL preflight:fetch_image:start");
  const res = await fetch(imageUrl);
  if (!res.ok) {
    throw new Error(`Tripo input: fetch da imagem falhou (${res.status})`);
  }
  console.log("[ar-eyewear] FAL preflight:fetch_image:ok", { status: res.status });
  const buf = Buffer.from(await res.arrayBuffer());
  const sharp = (await import("sharp")).default;
  let pipeline = sharp(buf, { failOn: "none" }).rotate();
  if (rot) {
    pipeline = pipeline.rotate(rot);
  }
  const jpegBuf = await pipeline.jpeg({ quality: 92, mozjpeg: true }).toBuffer();
  const file = new File([jpegBuf], "omafit-tripo-input.jpg", { type: "image/jpeg" });
  console.log("[ar-eyewear] FAL preflight:fal_storage_upload:start", {
    jpegBytes: jpegBuf.length,
  });
  const uploadedUrl = await fal.storage.upload(file);
  const out = String(uploadedUrl || "").trim();
  if (!out) {
    throw new Error("Tripo input: fal.storage.upload não devolveu URL");
  }
  console.log("[ar-eyewear] FAL preflight:done", {
    prepared: true,
    rotDeg: rot,
    elapsedMs: Date.now() - prepStartedAt,
  });
  return { imageUrl: out, prepared: true, rotDeg: rot };
}

/**
 * A `canonicalizeArEyewearGlbBuffer` reorienta o GLB só pela **malha** (bbox / heurísticas),
 * sem saber da foto — pode “anular” o efeito de rodar a imagem antes do Tripo.
 * Modo **auto** (padrão): se a imagem foi preparada (`sharp` + fal.storage), **não**
 * canonicalizar, para o GLB reflectir melhor o output do Tripo com essa entrada.
 * `always` = sempre canonicalizar; `never` = nunca.
 */
function shouldCanonicalizeTripoGlb(inputImagePrepared) {
  const mode = String(process.env.FAL_TRIPO_CANONICALIZE || "auto").trim().toLowerCase();
  if (/^(never|0|false|no|off)$/.test(mode)) return false;
  if (/^(always|1|true|yes|on|force)$/.test(mode)) return true;
  return !inputImagePrepared;
}

function* walkStrings(node) {
  if (typeof node === "string") {
    yield node;
    return;
  }
  if (Array.isArray(node)) {
    for (const v of node) yield* walkStrings(v);
    return;
  }
  if (node && typeof node === "object") {
    for (const v of Object.values(node)) yield* walkStrings(v);
  }
}

function extractFalGlbUrl(payload) {
  for (const s of walkStrings(payload)) {
    const raw = String(s || "").trim();
    const low = raw.toLowerCase();
    if ((low.startsWith("http://") || low.startsWith("https://")) && (low.includes(".glb") || low.includes(".gltf"))) {
      return raw;
    }
  }
  for (const s of walkStrings(payload)) {
    const raw = String(s || "").trim();
    const low = raw.toLowerCase();
    if (low.startsWith("http://") || low.startsWith("https://")) {
      if (low.includes("/model") || low.includes("/mesh") || low.includes("/asset") || low.includes("tripo3d")) {
        return raw;
      }
      if (low.includes("fal.media") && (low.includes("tripo") || low.includes("mesh") || low.includes("model"))) {
        return raw;
      }
    }
  }
  return null;
}

/**
 * Gera GLB via FAL no backend (sem expor chave no frontend) e sobe para Storage.
 * Usa `fal.queue.submit` + `subscribeToStatus` + `result` (equivalente ao `subscribe`, mas
 * permite gravar `request_id` cedo, cancelar em timeout e expor `queue_position` nos logs).
 * Retorna URL pública do draft, requestId da FAL e linhas de log da fila.
 */
export async function generateGlbDraftViaFal({
  shopDomain,
  assetId,
  imageUrl,
  modelIdOverride = null,
}) {
  const assetIdStr = String(assetId || "").trim();
  const {
    apiKey,
    modelId,
    timeoutSeconds,
    pollSeconds,
    queuePriority,
    startTimeoutSeconds,
    queueSubscribeMode,
  } = falConfig();
  const maxInQueueSeconds = Math.max(
    60,
    Number.parseInt(String(process.env.FAL_MAX_IN_QUEUE_SECONDS || "900"), 10) || 900,
  );
  // Timeout duro de espera por status da fila (mesmo sem updates da FAL).
  const hardQueueTimeoutSeconds = Math.max(
    60,
    Number.parseInt(
      String(process.env.FAL_QUEUE_HARD_TIMEOUT_SECONDS || String(maxInQueueSeconds + 120)),
      10,
    ) || maxInQueueSeconds + 120,
  );
  const hardQueueTimeoutMs = hardQueueTimeoutSeconds * 1000;
  /** Se `queue_position` não mudar durante este tempo (s), assume fila estagnada (congestão FAL). */
  const stagnantSeconds = Math.max(
    120,
    Number.parseInt(String(process.env.FAL_IN_QUEUE_STAGNANT_SECONDS || "600"), 10) || 600,
  );
  const stagnantMs = stagnantSeconds * 1000;
  if (!apiKey) {
    throw new Error("FAL_API_KEY não configurada no servidor");
  }
  if (!imageUrl) {
    throw new Error("FAL image_url ausente");
  }

  const model = String(modelIdOverride || modelId || "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  fal.config({ credentials: apiKey });

  const clientTimeoutMs = Math.min(
    Math.max((Number(timeoutSeconds) || 1800) * 1000, 120_000),
    3_600_000,
  );
  const pollIntervalMs = Math.max(500, (Number(pollSeconds) || 4) * 1000);

  const prepared = await resolveTripoImageUrlBeforeFal(imageUrl);
  const falTripoInput = buildFalInputForModel(model, prepared.imageUrl);
  const envTripoOrient = process.env.FAL_TRIPO_ORIENTATION;
  const envOrientLabel =
    envTripoOrient == null || String(envTripoOrient).trim() === ""
      ? "(não definida → código usa align_image)"
      : String(envTripoOrient).trim();
  /** Confirmação explícita: por defeito enviamos `orientation: align_image` (Tripo v2.5). */
  const tripDiagLine = [
    `fal_tripo_orientation_no_payload=${String(falTripoInput.orientation ?? "omitido")}`,
    `env_FAL_TRIPO_ORIENTATION=${envOrientLabel}`,
    `input_image_prep=${prepared.prepared ? "sim" : "não"} rot_deg=${prepared.rotDeg ?? 0}`,
    `fal_model=${model}`,
  ].join(" | ");
  try {
    console.log("[ar-eyewear] FAL Tripo —", tripDiagLine);
    console.log("[ar-eyewear] FAL Tripo input (image_url omitido do log — valor enviado à FAL existe):", {
      ...falTripoInput,
      image_url: "(redacted)",
      inputImagePrepared: prepared.prepared,
      inputRotDeg: prepared.rotDeg ?? 0,
    });
  } catch {
    /* ignore */
  }

  const logLines = [tripDiagLine];
  let falRequestId = "";
  /** @type {{ data?: unknown; requestId?: string } | null} */
  let falResultPayload = null;
  try {
    const subscribeStartedAt = Date.now();
    const maxInQueueMs = maxInQueueSeconds * 1000;
    let inQueueSinceMs = 0;
    /** @type {string} */
    let lastPersistedStatus = "";
    let lastPersistAtMs = 0;
    const persistQueueSnapshot = (reason) => {
      if (!assetIdStr) return;
      const snapshot = logLines.slice(-80).join("\n").slice(0, 12000);
      void patchAsset(assetIdStr, { generation_logs: snapshot }).catch(() => {});
      if (reason === "status_change") {
        console.log("[ar-eyewear] FAL queue persist", { assetId: assetIdStr, reason });
      }
    };

    const submitOpts = {
      input: falTripoInput,
      logs: true,
      priority: queuePriority,
      ...(startTimeoutSeconds ? { startTimeout: startTimeoutSeconds } : {}),
    };
    console.log("[ar-eyewear] FAL queue:submit:start", {
      model,
      priority: queuePriority,
      startTimeoutSeconds: startTimeoutSeconds ?? null,
      subscribeMode: queueSubscribeMode,
    });
    const enqueued = await fal.queue.submit(model, submitOpts);
    falRequestId = String(enqueued.request_id || "").trim();
    if (!falRequestId) {
      throw new Error("FAL queue.submit não devolveu request_id");
    }
    logLines.push(`fal_request_id=${falRequestId}`);
    if (enqueued.queue_position != null && enqueued.queue_position !== "") {
      logLines.push(`queue_position=${enqueued.queue_position}`);
    }
    if (assetIdStr) {
      void patchAsset(assetIdStr, {
        generation_request_id: falRequestId,
        generation_logs: logLines.slice(-80).join("\n").slice(0, 12000),
      }).catch(() => {});
    }

    let dbgPrevSt = "";
    let dbgPrevPos = /** @type {number | null} */ (null);
    let stagnantWatchPos = /** @type {number | null} */ (null);
    let stagnantSinceMs = 0;
    const subscribeOpts = {
      requestId: falRequestId,
      logs: true,
      pollInterval: pollIntervalMs,
      timeout: clientTimeoutMs,
      ...(queueSubscribeMode === "streaming" ? { mode: "streaming" } : {}),
      onQueueUpdate: (update) => {
        const st = update?.status;
        const qPos = update?.queue_position;
        const stCh = Boolean(st && st !== dbgPrevSt);
        const posCh = qPos != null && qPos !== dbgPrevPos;
        if (stCh || posCh) {
          if (st) dbgPrevSt = st;
          if (qPos != null) dbgPrevPos = qPos;
        }
        if (st) {
          logLines.push(
            qPos != null && qPos !== ""
              ? `status=${st} queue_position=${qPos}`
              : `status=${st}`,
          );
          console.log(`[ar-eyewear] FAL ${model} status=${st}`, {
            queue_position: qPos ?? null,
          });
        } else if (qPos != null && qPos !== "") {
          logLines.push(`queue_position=${qPos}`);
        }
        const stepLogs = update?.logs;
        if (Array.isArray(stepLogs)) {
          for (const l of stepLogs) {
            const msg = String(l?.message || "").trim();
            if (msg) logLines.push(msg);
          }
        }
        if (st === "IN_QUEUE") {
          if (!inQueueSinceMs) inQueueSinceMs = Date.now();
          const queuedForMs = Date.now() - inQueueSinceMs;
          if (queuedForMs > maxInQueueMs) {
            logLines.push(`queue_timeout=${Math.round(queuedForMs / 1000)}s`);
            if (assetIdStr) {
              const snapshot = logLines.slice(-80).join("\n").slice(0, 12000);
              void patchAsset(assetIdStr, { generation_logs: snapshot }).catch(() => {});
            }
            throw new Error(
              `FAL ficou em IN_QUEUE por ${Math.round(queuedForMs / 1000)}s (limite ${maxInQueueSeconds}s)`,
            );
          }
          // Congestão com “fila falsa”: IN_QUEUE eterno com a mesma queue_position (sem progresso).
          if (qPos != null && qPos !== "") {
            const n = Number(qPos);
            if (Number.isFinite(n)) {
              if (stagnantWatchPos === null || n !== stagnantWatchPos) {
                stagnantWatchPos = n;
                stagnantSinceMs = Date.now();
              } else {
                const stgMs = Date.now() - stagnantSinceMs;
                if (stgMs > stagnantMs) {
                  logLines.push(
                    `queue_stagnant=position_${n}_unchanged_for_${Math.round(stgMs / 1000)}s`,
                  );
                  if (assetIdStr) {
                    const snapshot = logLines.slice(-80).join("\n").slice(0, 12000);
                    void patchAsset(assetIdStr, { generation_logs: snapshot }).catch(() => {});
                  }
                  throw new Error(
                    `FAL fila estagnada: queue_position=${n} sem alteração há ${Math.round(
                      stgMs / 1000,
                    )}s (limite FAL_IN_QUEUE_STAGNANT_SECONDS=${stagnantSeconds}s). ` +
                      "A fila Tripo pode estar congestionada. Tente mais tarde, reenfileire, ou defina FAL_MODEL_ID para outro modelo (ex.: fal-ai/triposr) no Railway.",
                  );
                }
              }
            }
          }
        } else {
          inQueueSinceMs = 0;
          stagnantWatchPos = null;
          stagnantSinceMs = 0;
        }
        if (assetIdStr && st) {
          const now = Date.now();
          const changed = st !== lastPersistedStatus;
          const heartbeat = now - lastPersistAtMs > 45_000;
          if (changed || heartbeat) {
            lastPersistedStatus = st;
            lastPersistAtMs = now;
            persistQueueSnapshot(changed ? "status_change" : "heartbeat");
          }
        }
      },
    };
    console.log("[ar-eyewear] FAL queue:subscribeToStatus:start", {
      model,
      timeoutMs: clientTimeoutMs,
      pollIntervalMs,
      hardQueueTimeoutMs,
    });
    let hardTimeoutId = null;
    try {
      await Promise.race([
        fal.queue.subscribeToStatus(model, subscribeOpts),
        new Promise((_, reject) => {
          hardTimeoutId = setTimeout(() => {
            reject(
              new Error(
                `FAL fila sem conclusão há ${hardQueueTimeoutSeconds}s (FAL_QUEUE_HARD_TIMEOUT_SECONDS)`,
              ),
            );
          }, hardQueueTimeoutMs);
        }),
      ]);
    } finally {
      if (hardTimeoutId) clearTimeout(hardTimeoutId);
    }
    falResultPayload = await fal.queue.result(model, { requestId: falRequestId });
    console.log("[ar-eyewear] FAL queue:result:ok", {
      elapsedMs: Date.now() - subscribeStartedAt,
      requestId: falRequestId,
    });
  } catch (e) {
    if (falRequestId) {
      await fal.queue.cancel(model, { requestId: falRequestId }).catch((cancelErr) => {
        console.warn("[ar-eyewear] FAL queue.cancel:", cancelErr?.message || cancelErr);
      });
    }
    const body = e?.body ?? e?.response?.data;
    const extra = body ? ` ${JSON.stringify(body).slice(0, 500)}` : "";
    throw new Error(`FAL fila/resultado falhou: ${formatFalClientError(e)}${extra}`);
  }

  const data = falResultPayload?.data ?? falResultPayload;
  const glbUrl = extractFalGlbUrl(data);
  if (!glbUrl) {
    throw new Error(`FAL result sem URL GLB: ${JSON.stringify(data).slice(0, 600)}`);
  }

  const glbRes = await fetch(glbUrl);
  if (!glbRes.ok) {
    throw new Error(`Download GLB FAL falhou: ${glbRes.status}`);
  }
  let glbBuf = Buffer.from(await glbRes.arrayBuffer());
  if (glbBuf.length < 1000) {
    throw new Error("GLB retornado pela FAL parece inválido (muito pequeno)");
  }
  const runCanon = shouldCanonicalizeTripoGlb(prepared.prepared);
  if (!runCanon) {
    console.log(
      "[ar-eyewear] GLB canonicalize omitido (FAL_TRIPO_CANONICALIZE=auto e imagem de entrada preparada). " +
        "Use FAL_TRIPO_CANONICALIZE=always para forçar.",
    );
  } else {
    // Igual ao worker (`postprocess.py` após FAL): normaliza eixos para o provador AR (largura X, fino Y).
    try {
      glbBuf = Buffer.from(await canonicalizeArEyewearGlbBuffer(glbBuf));
    } catch (e) {
      console.warn("[ar-eyewear] canonicalize GLB (FAL) ignorado:", e?.message || e);
    }
  }
  const storagePath = `${String(shopDomain || "").replace(/[^\w.-]+/g, "_")}/${assetId}/model.glb`;
  const uploaded = await storageUpload("ar-eyewear-glb", storagePath, glbBuf, "model/gltf-binary");
  const requestId = String(falResultPayload?.requestId || falRequestId || "").trim();
  const generationLogs = logLines.slice(-120).join("\n");
  return {
    publicUrl: uploaded.publicUrl,
    requestId: requestId || null,
    generationLogs: generationLogs || null,
  };
}
