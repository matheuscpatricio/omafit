const DEFAULT_GRAPH_VERSION = "v22.0";

export const DEFAULT_RECOVERY_TEMPLATE_NAME = "omafit_tryon_recovery_v1";
export const DEFAULT_RECOVERY_TEMPLATE_LANGUAGE = "pt_BR";

export function normalizeTemplateStatus(raw) {
  const s = String(raw || "").trim().toUpperCase();
  return s || "NOT_CREATED";
}

export function getMetaEmbeddedSignupEnv() {
  const metaAppId = String(process.env.META_APP_ID || "").trim() || null;
  const metaAppSecret = String(
    process.env.META_APP_SECRET || process.env.WHATSAPP_APP_SECRET || "",
  ).trim();
  const metaConfigId =
    String(
      process.env.META_EMBEDDED_SIGNUP_CONFIG_ID || process.env.META_CONFIG_ID || "",
    ).trim() || null;
  return {
    embeddedSignupReady: Boolean(metaAppId && metaAppSecret && metaConfigId),
    metaAppId,
    metaConfigId,
  };
}

export function extractProductUrlSuffix(productUrl, productHandle) {
  const rawUrl = String(productUrl || "").trim();
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const path = `${parsed.pathname}${parsed.search}`.replace(/^\/+/, "");
      if (path) return path.slice(0, 500);
    } catch {
      const clean = rawUrl.replace(/^\/+/, "");
      if (clean && !/^https?:/i.test(clean)) return clean.slice(0, 500);
    }
  }
  const handle = String(productHandle || "").trim().replace(/^\/+/, "");
  return handle ? `products/${handle}` : "";
}

export function buildRecoveryTemplateComponents({
  productTitle,
  recommendedSize,
  couponCode,
  productUrl,
  productHandle,
} = {}) {
  const product = String(productTitle || "sua peça").trim().slice(0, 120) || "sua peça";
  const size = String(recommendedSize || "seu tamanho ideal").trim().slice(0, 40) || "seu tamanho ideal";
  const coupon = String(couponCode || "").trim().slice(0, 64);
  const offerNote = coupon
    ? `Use o cupom ${coupon} para garantir sua peça!`
    : "Aproveite enquanto ainda está disponível!";

  const components = [
    {
      type: "body",
      parameters: [
        { type: "text", text: product },
        { type: "text", text: size },
        { type: "text", text: offerNote },
      ],
    },
  ];

  // The recovery template has a dynamic URL button ({{1}}); always send its parameter.
  // Fall back to the store catalog when the lead has no product URL or handle.
  const urlSuffix = extractProductUrlSuffix(productUrl, productHandle) || "collections/all";
  components.push({
    type: "button",
    sub_type: "url",
    index: "0",
    parameters: [{ type: "text", text: urlSuffix }],
  });

  return components;
}

export async function sendMetaRecoveryTemplate({
  phoneNumberId,
  accessToken,
  toE164,
  templateName = DEFAULT_RECOVERY_TEMPLATE_NAME,
  languageCode = DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
  components = [],
  version = DEFAULT_GRAPH_VERSION,
  fetchImpl = fetch,
}) {
  const cleanPhoneId = String(phoneNumberId || "").trim();
  const cleanToken = String(accessToken || "").trim();
  const cleanTo = String(toE164 || "").replace(/^\+/, "").replace(/\D/g, "");
  if (!cleanPhoneId || !cleanToken || !cleanTo) {
    return { ok: false, error: "meta_not_configured", detail: "Missing phoneNumberId, token or recipient" };
  }

  const payload = {
    messaging_product: "whatsapp",
    to: cleanTo,
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode },
      components: Array.isArray(components) && components.length ? components : undefined,
    },
  };

  try {
    const res = await fetchImpl(
      `https://graph.facebook.com/${version}/${encodeURIComponent(cleanPhoneId)}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      },
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || `Meta Graph API failed (${res.status})`;
      return { ok: false, error: "meta_send_failed", status: res.status, detail: String(msg).slice(0, 300) };
    }
    const wamid = json?.messages?.[0]?.id ? String(json.messages[0].id) : "";
    if (!wamid) {
      return { ok: false, error: "meta_send_failed", status: res.status, detail: "Missing wamid in Meta response" };
    }
    return { ok: true, wamid };
  } catch (err) {
    return {
      ok: false,
      error: "meta_send_failed",
      detail: String(err?.message || "network_error").slice(0, 300),
    };
  }
}

export async function loadStoreWhatsappStatus({
  sb,
  readBody,
  storePlatform = "shopify",
  storeKey,
}) {
  const envCfg = getMetaEmbeddedSignupEnv();
  const empty = {
    connected: false,
    missingWabaId: false,
    displayPhone: null,
    wabaId: null,
    phoneNumberId: null,
    accessTokenEncrypted: null,
    templateName: DEFAULT_RECOVERY_TEMPLATE_NAME,
    templateStatus: "NOT_CREATED",
    ...envCfg,
  };
  if (!storeKey) return empty;

  try {
    const [connRes, tplRes] = await Promise.all([
      sb(
        `/rest/v1/shop_whatsapp_connections?store_platform=eq.${encodeURIComponent(storePlatform)}&store_key=eq.${encodeURIComponent(storeKey)}&select=phone_number_id,display_phone,waba_id,access_token,connected_at&limit=1`,
      ),
      sb(
        `/rest/v1/whatsapp_templates?store_platform=eq.${encodeURIComponent(storePlatform)}&store_key=eq.${encodeURIComponent(storeKey)}&name=eq.${encodeURIComponent(DEFAULT_RECOVERY_TEMPLATE_NAME)}&select=name,language,status,meta_template_id,synced_at&order=synced_at.desc&limit=1`,
      ),
    ]);
    const [connBody, tplBody] = await Promise.all([readBody(connRes), readBody(tplRes)]);
    const conn = connRes.ok && Array.isArray(connBody) ? connBody[0] || null : null;
    const tpl = tplRes.ok && Array.isArray(tplBody) ? tplBody[0] || null : null;
    const templateStatus = normalizeTemplateStatus(tpl?.status);

    if (!conn) {
      return { ...empty, templateStatus };
    }
    const hasWabaId = Boolean(String(conn.waba_id || "").trim());
    const hasPhoneId = Boolean(String(conn.phone_number_id || "").trim());
    const hasToken = Boolean(String(conn.access_token || "").trim());
    return {
      connected: hasWabaId && hasPhoneId && hasToken,
      missingWabaId: hasPhoneId && hasToken && !hasWabaId,
      displayPhone: conn.display_phone || null,
      wabaId: conn.waba_id || null,
      phoneNumberId: conn.phone_number_id || null,
      accessTokenEncrypted: conn.access_token || null,
      templateName: DEFAULT_RECOVERY_TEMPLATE_NAME,
      templateStatus,
      ...envCfg,
    };
  } catch {
    return empty;
  }
}
