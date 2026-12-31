import { sendZohoMail, isZohoMailConfigured } from "./zoho-mail.server.js";
import {
  DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
  DEFAULT_RECOVERY_TEMPLATE_NAME,
  buildRecoveryTemplateComponents,
  loadStoreWhatsappStatus,
  sendMetaRecoveryTemplate,
} from "./utils/meta-whatsapp-recovery.server.js";
import {
  ALLOWED_WINDOW_HOURS,
  ALLOWED_WINDOW_MINUTES,
  normalizeAbandonmentWindowMinutes,
  toLegacyAbandonmentWindowHours,
  DEFAULT_REENGAGEMENT_SETTINGS,
  normalizeShopDomain,
  isShopifyShopDomain,
  normalizeEmail,
  normalizePhoneE164,
  maskEmail,
  maskPhone,
  buildWhatsAppManualUrl,
  renderReengagementTemplate,
  evaluateReengagementEligibility,
  deriveLatestConsentStatus,
  isContactUnsubscribed,
  matchShopperByDeviceTimestamp,
  deduplicateReengagementItems,
  resolveAutoDispatchAllowlist,
  isPhoneAllowedByAutoAllowlist,
} from "./reengagement-utils.js";
import {
  hashContactValue,
  decryptPiiNode,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from "./reengagement-crypto.server.js";

export { parseAutoAllowlist, isPhoneAllowedByAutoAllowlist, resolveAutoDispatchAllowlist } from "./reengagement-utils.js";

export {
  ALLOWED_WINDOW_HOURS,
  ALLOWED_WINDOW_MINUTES,
  normalizeAbandonmentWindowMinutes,
  toLegacyAbandonmentWindowHours,
  DEFAULT_REENGAGEMENT_SETTINGS,
  normalizeShopDomain,
  normalizeEmail,
  normalizePhoneE164,
  maskEmail,
  maskPhone,
  buildWhatsAppManualUrl,
  renderReengagementTemplate,
  evaluateReengagementEligibility,
  deriveLatestConsentStatus,
  isContactUnsubscribed,
  matchShopperByDeviceTimestamp,
  hashContactValue,
  decryptPiiNode,
  createUnsubscribeToken,
  verifyUnsubscribeToken,
};

function serviceConfig() {
  const url = String(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  return { url, key };
}

async function sb(path, { method = "GET", body, prefer, fetchImpl = fetch } = {}) {
  const { url, key } = serviceConfig();
  if (!url || !key) {
    const error = new Error("supabase_service_missing");
    error.code = "supabase_service_missing";
    throw error;
  }
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;
  return fetchImpl(`${url}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function readBody(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function isMissingTable(response, body) {
  const msg = typeof body === "string" ? body : JSON.stringify(body || "");
  return (
    response.status === 404 ||
    msg.includes("PGRST205") ||
    msg.includes("42P01") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

function toSettingsView(row) {
  if (!row) return { ...DEFAULT_REENGAGEMENT_SETTINGS };
  const windowMinutes = normalizeAbandonmentWindowMinutes(
    row.abandonment_window_minutes,
    row.abandonment_window_hours,
  );
  const windowHours = ALLOWED_WINDOW_HOURS.includes(Number(row.abandonment_window_hours))
    ? Number(row.abandonment_window_hours)
    : toLegacyAbandonmentWindowHours(windowMinutes);
  return {
    enabled: Boolean(row.enabled),
    abandonmentWindowHours: windowHours,
    abandonmentWindowMinutes: windowMinutes,
    couponCode: String(row.coupon_code || ""),
    emailSubject: String(row.email_subject || DEFAULT_REENGAGEMENT_SETTINGS.emailSubject),
    emailMessage: String(row.email_message || DEFAULT_REENGAGEMENT_SETTINGS.emailMessage),
    whatsappMessage: String(row.whatsapp_message || DEFAULT_REENGAGEMENT_SETTINGS.whatsappMessage),
    whatsappAutoEnabled: Boolean(row.whatsapp_auto_enabled ?? false),
    captureEmailEnabled: row.capture_email_enabled !== false,
    captureWhatsappEnabled: row.capture_whatsapp_enabled !== false,
    maxPer7d: Math.min(3, Math.max(1, Number(row.max_per_7d ?? 1))),
    maxPer30d: Math.min(10, Math.max(1, Number(row.max_per_30d ?? 3))),
  };
}

export async function getReengagementSettings(shopDomain, { fetchImpl = fetch } = {}) {
  const shop = normalizeShopDomain(shopDomain);
  const response = await sb(
    `/rest/v1/reengagement_settings?shop_domain=eq.${encodeURIComponent(shop)}&limit=1`,
    { fetchImpl },
  );
  const body = await readBody(response);
  if (isMissingTable(response, body)) {
    const err = new Error("schema_missing");
    err.code = "schema_missing";
    throw err;
  }
  if (!response.ok) {
    const err = new Error("load_failed");
    err.code = "load_failed";
    throw err;
  }
  return toSettingsView(Array.isArray(body) ? body[0] : null);
}

export async function saveReengagementSettings(shopDomain, input = {}, { fetchImpl = fetch } = {}) {
  const shop = normalizeShopDomain(shopDomain);
  if (!shop) {
    return { ok: false, error: "invalid_shop" };
  }
  const abandonmentWindowMinutes = normalizeAbandonmentWindowMinutes(
    input.abandonmentWindowMinutes,
    input.abandonmentWindowHours,
  );
  const abandonmentWindowHours = toLegacyAbandonmentWindowHours(abandonmentWindowMinutes);
  const maxPer7d = Math.min(3, Math.max(1, Number(input.maxPer7d || 1)));
  const maxPer30d = Math.min(10, Math.max(maxPer7d, Number(input.maxPer30d || 3)));
  const whatsappAutoEnabled = Boolean(input.whatsappAutoEnabled);
  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : whatsappAutoEnabled;

  const row = {
    shop_domain: shop,
    enabled,
    abandonment_window_hours: abandonmentWindowHours,
    abandonment_window_minutes: abandonmentWindowMinutes,
    coupon_code: String(input.couponCode || "").trim().slice(0, 64) || null,
    email_subject: String(input.emailSubject || DEFAULT_REENGAGEMENT_SETTINGS.emailSubject).trim().slice(0, 180),
    email_message: String(input.emailMessage || DEFAULT_REENGAGEMENT_SETTINGS.emailMessage).trim().slice(0, 2000),
    whatsapp_message: String(input.whatsappMessage || DEFAULT_REENGAGEMENT_SETTINGS.whatsappMessage)
      .trim()
      .slice(0, 1000),
    whatsapp_auto_enabled: whatsappAutoEnabled,
    capture_email_enabled: input.captureEmailEnabled !== false,
    capture_whatsapp_enabled: input.captureWhatsappEnabled !== false,
    max_per_7d: maxPer7d,
    max_per_30d: maxPer30d,
    updated_at: new Date().toISOString(),
  };

  let response = await sb(`/rest/v1/reengagement_settings?on_conflict=shop_domain`, {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=representation",
    body: row,
    fetchImpl,
  });
  if (!response.ok) {
    const firstBody = await readBody(response.clone ? response.clone() : response);
    const errText = typeof firstBody === "string" ? firstBody : JSON.stringify(firstBody || "");
    if (
      errText.includes("whatsapp_auto_enabled") ||
      errText.includes("abandonment_window_minutes") ||
      errText.includes("capture_email_enabled") ||
      errText.includes("capture_whatsapp_enabled")
    ) {
      const {
        whatsapp_auto_enabled: _dropAuto,
        abandonment_window_minutes: _dropMins,
        capture_email_enabled: _dropCapEmail,
        capture_whatsapp_enabled: _dropCapWa,
        ...fallbackRow
      } = row;
      response = await sb(`/rest/v1/reengagement_settings?on_conflict=shop_domain`, {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=representation",
        body: fallbackRow,
        fetchImpl,
      });
    }
  }
  const body = await readBody(response);
  if (isMissingTable(response, body)) {
    return { ok: false, error: "schema_missing" };
  }
  if (!response.ok) {
    const detail = (typeof body === "string" ? body : JSON.stringify(body || "")).slice(0, 300);
    console.error("[reengagement] saveReengagementSettings failed:", response.status, detail);
    return { ok: false, error: "save_failed", detail };
  }
  const saved = Array.isArray(body) ? body[0] : row;
  return { ok: true, settings: toSettingsView(saved) };
}

/**
 * Materializes recent completed try-ons with shopper contacts past the abandonment window into `abandoned_tryons`.
 * Insert-only on conflict so existing recovered/unsubscribed statuses are never overwritten.
 */
export async function syncAbandonedTryonsForShop(
  shopDomain,
  windowInput = { windowMinutes: DEFAULT_REENGAGEMENT_SETTINGS.abandonmentWindowMinutes },
) {
  const shop = normalizeShopDomain(shopDomain);
  const effectiveMinutes =
    windowInput && typeof windowInput === "object"
      ? normalizeAbandonmentWindowMinutes(windowInput.windowMinutes, windowInput.windowHours)
      : Math.max(5, Number(windowInput || DEFAULT_REENGAGEMENT_SETTINGS.abandonmentWindowHours) * 60);
  const cutoffIso = new Date(Date.now() - effectiveMinutes * 60 * 1000).toISOString();
  const lookbackIso = new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString();

  // Pull existing abandoned_tryons keys for idempotent insert (avoids partial unique index 42P10 on PostgREST upsert)
  const existingRes = await sb(
    `/rest/v1/abandoned_tryons?shop_domain=eq.${encodeURIComponent(shop)}&select=id,tryon_session_id,shopper_id,contact_email_hash,contact_phone_hash,phone_masked&limit=500`,
  );
  const existingRows = existingRes.ok ? (await readBody(existingRes)) || [] : [];
  const existingSessionIds = new Set(existingRows.map((r) => r.tryon_session_id).filter(Boolean));
  const existingShopperIds = new Set(existingRows.map((r) => r.shopper_id).filter(Boolean));
  const existingEmailHashes = new Set(existingRows.map((r) => r.contact_email_hash).filter(Boolean));
  const existingPhoneHashes = new Set(existingRows.map((r) => r.contact_phone_hash).filter(Boolean));

  // Fetch shopper_devices linked to this shop (recovers shopper_id when tryon_sessions.shopper_id was null)
  const devRes = await sb(
    `/rest/v1/shopper_devices?shop_domain=eq.${encodeURIComponent(shop)}&select=shopper_id,device_id,linked_at&order=linked_at.desc&limit=200`,
  );
  const deviceRows = devRes.ok ? (await readBody(devRes)) || [] : [];

  // Pull session_analytics for this shop within the last 90d and older than cutoff
  const saRes = await sb(
    `/rest/v1/session_analytics?shop_domain=eq.${encodeURIComponent(shop)}&completed=eq.true&created_at=lte.${encodeURIComponent(cutoffIso)}&created_at=gte.${encodeURIComponent(lookbackIso)}&select=tryon_session_id,product_id,product_name,recommended_size,created_at&order=created_at.desc&limit=200`,
  );
  const saRows = saRes.ok ? (await readBody(saRes)) || [] : [];

  const sessionIds = Array.isArray(saRows) ? saRows.map((r) => r.tryon_session_id).filter(Boolean) : [];
  let tsRows = [];
  if (sessionIds.length) {
    const tsRes = await sb(
      `/rest/v1/tryon_sessions?id=in.(${sessionIds.map(encodeURIComponent).join(",")})&select=id,shopper_id,customer_email,product_id,created_at`,
    );
    if (tsRes.ok) {
      const parsed = await readBody(tsRes);
      if (Array.isArray(parsed)) tsRows = parsed;
    }
  }

  const tsById = new Map(tsRows.map((r) => [r.id, r]));
  const shopperIds = [
    ...new Set([
      ...tsRows.map((r) => r.shopper_id).filter(Boolean),
      ...(Array.isArray(deviceRows) ? deviceRows.map((r) => r.shopper_id).filter(Boolean) : []),
      ...(Array.isArray(existingRows)
        ? existingRows.filter((r) => r.shopper_id && !r.phone_masked).map((r) => r.shopper_id)
        : []),
    ]),
  ];

  const shoppersById = new Map();
  if (shopperIds.length) {
    const shRes = await sb(
      `/rest/v1/shoppers?id=in.(${shopperIds.map(encodeURIComponent).join(",")})&deleted_at=is.null&select=id,email,phone_e164_encrypted,phone_masked`,
    );
    if (shRes.ok) {
      const shRows = await readBody(shRes);
      if (Array.isArray(shRows)) {
        for (const s of shRows) shoppersById.set(s.id, s);
      }
    }
  }

  // Backfill phone_masked + contact_phone_hash on existing abandoned_tryons rows when the shopper later adds WhatsApp
  for (const row of Array.isArray(existingRows) ? existingRows : []) {
    if (!row?.id || !row?.shopper_id || row.phone_masked) continue;
    const shopper = shoppersById.get(row.shopper_id);
    if (!shopper) continue;
    const decryptedPhone = shopper.phone_e164_encrypted
      ? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
      : "";
    const phoneMasked = shopper.phone_masked || (decryptedPhone ? maskPhone(decryptedPhone) : null);
    const phoneHash = decryptedPhone ? hashContactValue(decryptedPhone) : row.contact_phone_hash || null;
    if (!phoneMasked) continue;
    await sb(`/rest/v1/abandoned_tryons?id=eq.${encodeURIComponent(row.id)}`, {
      method: "PATCH",
      body: {
        phone_masked: phoneMasked,
        ...(phoneHash ? { contact_phone_hash: phoneHash } : {}),
      },
    }).catch(() => {});
  }

  // Orders for this shop to mark matching items as recovered right away
  const ordersRes = await sb(
    `/rest/v1/order_analytics_omafit?shop_domain=eq.${encodeURIComponent(shop)}&order_created_at=gte.${encodeURIComponent(lookbackIso)}&select=order_id,order_created_at,customer_email_hash,customer_phone_hash,shopper_id&limit=500`,
  );
  const orderRows = ordersRes.ok ? (await readBody(ordersRes)) || [] : [];

  function findOrderMatch({ shopperId, emailHash, phoneHash, tryonAt }) {
    if (!Array.isArray(orderRows)) return null;
    return (
      orderRows.find((o) => {
        if (!o?.order_created_at || String(o.order_created_at) < String(tryonAt)) return false;
        if (shopperId && o.shopper_id && o.shopper_id === shopperId) return true;
        if (emailHash && o.customer_email_hash && o.customer_email_hash === emailHash) return true;
        if (phoneHash && o.customer_phone_hash && o.customer_phone_hash === phoneHash) return true;
        return false;
      }) || null
    );
  }

  const toInsert = [];
  const matchedShoppersInBatch = new Set();

  // Source 1: completed session_analytics + tryon_sessions (matching shopper_id directly or via shopper_devices timestamp)
  for (const sa of Array.isArray(saRows) ? saRows : []) {
    if (!sa?.tryon_session_id || existingSessionIds.has(sa.tryon_session_id)) continue;
    const ts = tsById.get(sa.tryon_session_id);
    if (!ts) continue;

    const tryonAt = sa.created_at || ts.created_at;
    const resolvedShopperId =
      ts.shopper_id || matchShopperByDeviceTimestamp(tryonAt, deviceRows) || null;
    const shopper = resolvedShopperId ? shoppersById.get(resolvedShopperId) : null;
    const rawEmail = normalizeEmail(shopper?.email || ts.customer_email);
    const decryptedPhone = shopper?.phone_e164_encrypted
      ? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
      : "";

    const emailHash = rawEmail ? hashContactValue(rawEmail) : null;
    const phoneHash = decryptedPhone ? hashContactValue(decryptedPhone) : null;
    const emailMasked = rawEmail ? maskEmail(rawEmail) : null;
    const phoneMasked = shopper?.phone_masked || (decryptedPhone ? maskPhone(decryptedPhone) : null);

    if (!emailMasked && !phoneMasked) continue;

    const matchingOrder = findOrderMatch({ shopperId: resolvedShopperId, emailHash, phoneHash, tryonAt });
    existingSessionIds.add(sa.tryon_session_id);
    if (resolvedShopperId) matchedShoppersInBatch.add(resolvedShopperId);

    toInsert.push({
      shop_domain: shop,
      tryon_session_id: sa.tryon_session_id,
      shopper_id: resolvedShopperId,
      contact_email_hash: emailHash,
      contact_phone_hash: phoneHash,
      email_masked: emailMasked,
      phone_masked: phoneMasked,
      product_id: sa.product_id || ts.product_id || null,
      product_title: sa.product_name || null,
      recommended_size: sa.recommended_size || null,
      tryon_at: tryonAt,
      status: matchingOrder ? "recovered" : "abandoned",
      recovered_order_id: matchingOrder?.order_id || null,
      recovered_at: matchingOrder?.order_created_at || null,
    });
  }

  // Source 2: shoppers linked to this shop via shopper_devices past cutoff who have not yet entered abandoned_tryons
  for (const dev of Array.isArray(deviceRows) ? deviceRows : []) {
    const sid = dev?.shopper_id;
    if (!sid || existingShopperIds.has(sid) || matchedShoppersInBatch.has(sid)) continue;
    if (dev.linked_at && String(dev.linked_at) > cutoffIso) continue;
    const shopper = shoppersById.get(sid);
    if (!shopper) continue;

    const rawEmail = normalizeEmail(shopper.email);
    const decryptedPhone = shopper.phone_e164_encrypted
      ? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
      : "";
    const emailHash = rawEmail ? hashContactValue(rawEmail) : null;
    const phoneHash = decryptedPhone ? hashContactValue(decryptedPhone) : null;
    const emailMasked = rawEmail ? maskEmail(rawEmail) : null;
    const phoneMasked = shopper.phone_masked || (decryptedPhone ? maskPhone(decryptedPhone) : null);
    if (!emailMasked && !phoneMasked) continue;

    const tryonAt = dev.linked_at || new Date().toISOString();
    const latestSa = Array.isArray(saRows) && saRows.length ? saRows[0] : null;
    const matchingOrder = findOrderMatch({ shopperId: sid, emailHash, phoneHash, tryonAt });
    matchedShoppersInBatch.add(sid);
    existingShopperIds.add(sid);

    toInsert.push({
      shop_domain: shop,
      tryon_session_id: null,
      shopper_id: sid,
      contact_email_hash: emailHash,
      contact_phone_hash: phoneHash,
      email_masked: emailMasked,
      phone_masked: phoneMasked,
      product_id: latestSa?.product_id || null,
      product_title: latestSa?.product_name || null,
      recommended_size: latestSa?.recommended_size || null,
      tryon_at: tryonAt,
      status: matchingOrder ? "recovered" : "abandoned",
      recovered_order_id: matchingOrder?.order_id || null,
      recovered_at: matchingOrder?.order_created_at || null,
    });
  }

  // Source 3: legacy shopper_shop_profiles on this shop with email or phone_e164
  const profRes = await sb(
    `/rest/v1/shopper_shop_profiles?shop_domain=eq.${encodeURIComponent(shop)}&select=id,shopper_id,email,phone_e164,updated_at&limit=100`,
  );
  if (profRes.ok) {
    const profRows = await readBody(profRes);
    for (const p of Array.isArray(profRows) ? profRows : []) {
      if (p.updated_at && String(p.updated_at) > cutoffIso) continue;
      const rawEmail = normalizeEmail(p.email);
      const decryptedPhone = p.phone_e164 ? normalizePhoneE164(decryptPiiNode(p.phone_e164)) : "";
      const emailHash = rawEmail ? hashContactValue(rawEmail) : null;
      const phoneHash = decryptedPhone ? hashContactValue(decryptedPhone) : null;
      const emailMasked = rawEmail ? maskEmail(rawEmail) : null;
      const phoneMasked = decryptedPhone ? maskPhone(decryptedPhone) : null;
      if (!emailMasked && !phoneMasked) continue;
      if (emailHash && existingEmailHashes.has(emailHash)) continue;
      if (phoneHash && existingPhoneHashes.has(phoneHash)) continue;

      const tryonAt = p.updated_at || new Date().toISOString();
      const matchingOrder = findOrderMatch({ shopperId: p.shopper_id || null, emailHash, phoneHash, tryonAt });
      if (emailHash) existingEmailHashes.add(emailHash);
      if (phoneHash) existingPhoneHashes.add(phoneHash);

      toInsert.push({
        shop_domain: shop,
        tryon_session_id: null,
        shopper_id: p.shopper_id || null,
        contact_email_hash: emailHash,
        contact_phone_hash: phoneHash,
        email_masked: emailMasked,
        phone_masked: phoneMasked,
        product_id: null,
        product_title: null,
        recommended_size: null,
        tryon_at: tryonAt,
        status: matchingOrder ? "recovered" : "abandoned",
        recovered_order_id: matchingOrder?.order_id || null,
        recovered_at: matchingOrder?.order_created_at || null,
      });
    }
  }

  if (!toInsert.length) return;

  await sb(`/rest/v1/abandoned_tryons`, {
    method: "POST",
    prefer: "return=minimal",
    body: toInsert,
  });
}

export async function getReengagementAdminState(shopDomain, { periodDays = 30, status = "all" } = {}) {
  const { url, key } = serviceConfig();
  if (!url || !key) {
    return {
      schemaMissing: false,
      serviceMissing: true,
      loadFailed: false,
      zohoConfigured: isZohoMailConfigured(),
      settings: { ...DEFAULT_REENGAGEMENT_SETTINGS },
      emailItems: [],
      whatsappItems: [],
      counts: { email: 0, whatsapp: 0, recovered: 0, sent: 0 },
    };
  }

  const shop = normalizeShopDomain(shopDomain);
  let settings;
  try {
    settings = await getReengagementSettings(shop);
  } catch (err) {
    if (err?.code === "schema_missing") {
      return {
        schemaMissing: true,
        serviceMissing: false,
        loadFailed: false,
        zohoConfigured: isZohoMailConfigured(),
        settings: { ...DEFAULT_REENGAGEMENT_SETTINGS },
        emailItems: [],
        whatsappItems: [],
        counts: { email: 0, whatsapp: 0, recovered: 0, sent: 0 },
      };
    }
    return {
      schemaMissing: false,
      serviceMissing: false,
      loadFailed: true,
      zohoConfigured: isZohoMailConfigured(),
      settings: { ...DEFAULT_REENGAGEMENT_SETTINGS },
      emailItems: [],
      whatsappItems: [],
      counts: { email: 0, whatsapp: 0, recovered: 0, sent: 0 },
    };
  }

  // Best-effort sync of newly abandoned try-ons for this shop
  try {
    await syncAbandonedTryonsForShop(shop, { windowMinutes: settings.abandonmentWindowMinutes });
  } catch (err) {
    console.warn("[reengagement] syncAbandonedTryonsForShop failed:", err?.message || err);
  }

  const filters = [`shop_domain=eq.${encodeURIComponent(shop)}`];
  if (periodDays && periodDays !== "all" && Number.isFinite(Number(periodDays))) {
    const sinceIso = new Date(Date.now() - Number(periodDays) * 24 * 3600 * 1000).toISOString();
    filters.push(`tryon_at=gte.${encodeURIComponent(sinceIso)}`);
  }
  if (status && status !== "all" && ["abandoned", "recovered", "unsubscribed"].includes(status)) {
    filters.push(`status=eq.${encodeURIComponent(status)}`);
  }

  const abandonedRes = await sb(
    `/rest/v1/abandoned_tryons?${filters.join("&")}&select=id,shop_domain,tryon_session_id,shopper_id,contact_email_hash,contact_phone_hash,email_masked,phone_masked,product_id,product_title,product_handle,product_url,recommended_size,tryon_at,status,recovered_at&order=tryon_at.desc&limit=100`,
  );
  const abandonedBody = await readBody(abandonedRes);
  if (isMissingTable(abandonedRes, abandonedBody)) {
    return {
      schemaMissing: true,
      serviceMissing: false,
      loadFailed: false,
      zohoConfigured: isZohoMailConfigured(),
      settings,
      emailItems: [],
      whatsappItems: [],
      counts: { email: 0, whatsapp: 0, recovered: 0, sent: 0 },
    };
  }
  if (!abandonedRes.ok || !Array.isArray(abandonedBody)) {
    return {
      schemaMissing: false,
      serviceMissing: false,
      loadFailed: true,
      zohoConfigured: isZohoMailConfigured(),
      settings,
      emailItems: [],
      whatsappItems: [],
      counts: { email: 0, whatsapp: 0, recovered: 0, sent: 0 },
    };
  }

  const shopperIds = [...new Set(abandonedBody.map((r) => r.shopper_id).filter(Boolean))];
  const abandonedIds = abandonedBody.map((r) => r.id).filter(Boolean);

  // Fetch consents for shoppers in this shop
  let consentRows = [];
  if (shopperIds.length) {
    const cRes = await sb(
      `/rest/v1/shopper_consents?shopper_id=in.(${shopperIds.map(encodeURIComponent).join(",")})&scope=in.(merchant_reengagement_email,merchant_reengagement_whatsapp)&select=shopper_id,scope,status,shop_domain,created_at&order=created_at.asc`,
    );
    if (cRes.ok) {
      const parsed = await readBody(cRes);
      if (Array.isArray(parsed)) consentRows = parsed;
    }
  }

  // Fetch sends in the last 30d for this shop (for frequency caps & last sent display)
  const since30dIso = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const since7dIso = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  let sendRows = [];
  const sRes = await sb(
    `/rest/v1/reengagement_sends?shop_domain=eq.${encodeURIComponent(shop)}&sent_at=gte.${encodeURIComponent(since30dIso)}&select=id,abandoned_tryon_id,shopper_id,channel,mode,template,status,error_detail,provider_message_id,sent_at,sent_by&order=sent_at.desc&limit=500`,
  );
  if (sRes.ok) {
    const parsed = await readBody(sRes);
    if (Array.isArray(parsed)) sendRows = parsed;
  }

  // Fetch unsubscribes (shop-level for this shop + global)
  let unsubRows = [];
  const uRes = await sb(
    `/rest/v1/reengagement_unsubscribes?or=(scope.eq.global,shop_domain.eq.${encodeURIComponent(shop)})&select=shopper_id,contact_email_hash,contact_phone_hash,channel,scope,shop_domain`,
  );
  if (uRes.ok) {
    const parsed = await readBody(uRes);
    if (Array.isArray(parsed)) unsubRows = parsed;
  }

  const emailItems = [];
  const whatsappItems = [];
  let recoveredCount = 0;
  let sentCount = 0;

  for (const row of abandonedBody) {
    if (row.status === "recovered") recoveredCount += 1;

    const rowSends = sendRows.filter((s) => s.abandoned_tryon_id === row.id);
    const shopperSends30d = row.shopper_id
      ? sendRows.filter((s) => s.shopper_id === row.shopper_id && s.status !== "failed")
      : rowSends.filter((s) => s.status !== "failed");
    const shopperSends7d = shopperSends30d.filter((s) => String(s.sent_at || "") >= since7dIso);

    if (row.email_masked) {
      const hasOptIn = row.shopper_id
        ? deriveLatestConsentStatus(consentRows, row.shopper_id, "merchant_reengagement_email", shop)
        : false;
      const unsub = isContactUnsubscribed(unsubRows, {
        shopperId: row.shopper_id,
        emailHash: row.contact_email_hash,
        phoneHash: null,
        shopDomain: shop,
        channel: "email",
      });
      const evalResult = evaluateReengagementEligibility({
        status: row.status,
        channel: "email",
        hasContact: true,
        hasOptIn,
        isUnsubscribed: unsub,
        sendsForAbandonment: rowSends,
        sendsLast7d: shopperSends7d.filter((s) => s.channel === "email").length,
        sendsLast30d: shopperSends30d.filter((s) => s.channel === "email").length,
        settings,
      });
      if (evalResult.alreadySentAt) sentCount += 1;

      emailItems.push({
        id: row.id,
        contactKey: row.contact_email_hash || row.email_masked,
        contactMasked: row.email_masked,
        productTitle: row.product_title || row.product_handle || row.product_id || "—",
        productUrl: row.product_url || "",
        recommendedSize: row.recommended_size || "—",
        tryonAt: row.tryon_at,
        status: unsub ? "unsubscribed" : row.status,
        hasOptIn,
        isUnsubscribed: unsub,
        lastSentAt: evalResult.alreadySentAt,
        eligible: evalResult.eligible,
        canResendWithConfirm: evalResult.canResendWithConfirm,
        blockReason: evalResult.reason,
      });
    }

    if (row.phone_masked) {
      const hasOptIn = row.shopper_id
        ? deriveLatestConsentStatus(consentRows, row.shopper_id, "merchant_reengagement_whatsapp", shop)
        : false;
      const unsub = isContactUnsubscribed(unsubRows, {
        shopperId: row.shopper_id,
        emailHash: null,
        phoneHash: row.contact_phone_hash,
        shopDomain: shop,
        channel: "whatsapp",
      });
      const evalResult = evaluateReengagementEligibility({
        status: row.status,
        channel: "whatsapp",
        hasContact: true,
        hasOptIn,
        isUnsubscribed: unsub,
        sendsForAbandonment: rowSends,
        sendsLast7d: shopperSends7d.filter((s) => s.channel === "whatsapp").length,
        sendsLast30d: shopperSends30d.filter((s) => s.channel === "whatsapp").length,
        settings,
      });
      if (evalResult.alreadySentAt) sentCount += 1;

      const latestWaSend = rowSends.find((s) => s.channel === "whatsapp") || null;
      whatsappItems.push({
        id: row.id,
        contactKey: row.contact_phone_hash || row.phone_masked,
        contactMasked: row.phone_masked,
        productTitle: row.product_title || row.product_handle || row.product_id || "—",
        productUrl: row.product_url || "",
        recommendedSize: row.recommended_size || "—",
        tryonAt: row.tryon_at,
        status: unsub ? "unsubscribed" : row.status,
        hasOptIn,
        isUnsubscribed: unsub,
        lastSentAt: evalResult.alreadySentAt,
        deliveryStatus: latestWaSend?.status || null,
        lastDeliveryStatus: latestWaSend?.status || null,
        lastWhatsappStatus: latestWaSend?.status || null,
        lastWhatsappMode: latestWaSend?.mode || null,
        lastWhatsappDeliveryMode: latestWaSend
          ? latestWaSend.template === "wa_me_manual"
            ? "manual"
            : "meta"
          : null,
        lastWhatsappSentAt: latestWaSend?.sent_at || null,
        lastWhatsappError: latestWaSend?.error_detail || null,
        providerMessageId: latestWaSend?.provider_message_id || null,
        eligible: evalResult.eligible,
        canResendWithConfirm: evalResult.canResendWithConfirm,
        blockReason: evalResult.reason,
      });
    }
  }

  const dedupedEmailItems = deduplicateReengagementItems(emailItems);
  const dedupedWhatsappItems = deduplicateReengagementItems(whatsappItems);
  const dedupedAll = [...dedupedEmailItems, ...dedupedWhatsappItems];
  const uniqueRecovered = dedupedAll.filter((item) => item.status === "recovered").length;
  const uniqueSent = dedupedAll.filter((item) => Boolean(item.lastSentAt)).length;

  const whatsappRaw = await loadStoreWhatsappStatus({
    sb,
    readBody,
    storePlatform: "shopify",
    storeKey: shop,
  });
  const { accessTokenEncrypted: _omitToken, ...whatsappStatus } = whatsappRaw;

  return {
    schemaMissing: false,
    serviceMissing: false,
    loadFailed: false,
    zohoConfigured: isZohoMailConfigured(),
    whatsapp: whatsappStatus,
    settings,
    emailItems: dedupedEmailItems,
    whatsappItems: dedupedWhatsappItems,
    counts: {
      email: dedupedEmailItems.length,
      whatsapp: dedupedWhatsappItems.length,
      recovered: uniqueRecovered,
      sent: uniqueSent,
    },
    abandonedCount: abandonedIds.length,
  };
}

export async function sendManualReengagement({
  shopDomain,
  abandonedTryonId,
  channel,
  deliveryMode = "manual",
  subject,
  message,
  couponCode,
  confirmResend = false,
  sentBy = "merchant",
  appUrl = "",
  mode = "manual",
  dryRun = false,
  allowlist = null,
  fetchImpl = fetch,
}) {
  const shop = normalizeShopDomain(shopDomain);
  if (!abandonedTryonId || (channel !== "email" && channel !== "whatsapp")) {
    return { ok: false, error: "invalid_request" };
  }
  const sbCall = (path, opts = {}) => sb(path, { ...opts, fetchImpl });

  const rowRes = await sbCall(
    `/rest/v1/abandoned_tryons?id=eq.${encodeURIComponent(abandonedTryonId)}&shop_domain=eq.${encodeURIComponent(shop)}&limit=1`,
  );
  const rowBody = await readBody(rowRes);
  if (isMissingTable(rowRes, rowBody)) return { ok: false, error: "schema_missing" };
  const row = Array.isArray(rowBody) ? rowBody[0] : null;
  if (!row) return { ok: false, error: "not_found" };

  const settings = await getReengagementSettings(shop, { fetchImpl }).catch(() => ({
    ...DEFAULT_REENGAGEMENT_SETTINGS,
  }));

  // Resolve shopper & real contact server-side (never sent to browser table)
  let shopper = null;
  if (row.shopper_id) {
    const shRes = await sbCall(
      `/rest/v1/shoppers?id=eq.${encodeURIComponent(row.shopper_id)}&deleted_at=is.null&select=id,email,phone_e164_encrypted,phone_masked&limit=1`,
    );
    const shBody = await readBody(shRes);
    shopper = Array.isArray(shBody) ? shBody[0] || null : null;
  }

  const targetEmail = normalizeEmail(shopper?.email);
  const targetPhone = shopper?.phone_e164_encrypted
    ? normalizePhoneE164(decryptPiiNode(shopper.phone_e164_encrypted))
    : "";

  const hasContact = channel === "email" ? Boolean(targetEmail) : Boolean(targetPhone);

  if (mode === "auto") {
    const gate = resolveAutoDispatchAllowlist(allowlist, process.env);
    if (
      gate.mode === "closed" ||
      (gate.mode === "allowlist" && !isPhoneAllowedByAutoAllowlist(targetPhone, gate.phones))
    ) {
      const reason = gate.mode === "closed" ? "allowlist_empty_closed" : "allowlist_skipped";
      console.info(
        gate.mode === "closed"
          ? "[reengagement:auto] skipped: allowlist_empty_closed"
          : "[reengagement:auto] skipped by allowlist",
        {
          reason,
          shop,
          abandonedTryonId: row.id,
          phoneMasked: row.phone_masked || null,
        },
      );
      return { ok: false, error: reason, skipped: true };
    }
  }

  // Verify consent
  const consentScope =
    channel === "email" ? "merchant_reengagement_email" : "merchant_reengagement_whatsapp";
  let hasOptIn = false;
  if (row.shopper_id) {
    const cRes = await sbCall(
      `/rest/v1/shopper_consents?shopper_id=eq.${encodeURIComponent(row.shopper_id)}&scope=eq.${encodeURIComponent(consentScope)}&select=shopper_id,scope,status,shop_domain,created_at&order=created_at.asc`,
    );
    const cBody = await readBody(cRes);
    if (cRes.ok && Array.isArray(cBody)) {
      hasOptIn = deriveLatestConsentStatus(cBody, row.shopper_id, consentScope, shop);
    }
  }

  // Verify unsubscribe (shop or global) + WhatsApp profile-level opt-out (whatsapp-opt-out sets marketing_whatsapp_revoked_at)
  const uRes = await sbCall(
    `/rest/v1/reengagement_unsubscribes?or=(scope.eq.global,shop_domain.eq.${encodeURIComponent(shop)})&select=shopper_id,contact_email_hash,contact_phone_hash,channel,scope,shop_domain`,
  );
  const uBody = uRes.ok ? (await readBody(uRes)) || [] : [];
  let unsubscribed = isContactUnsubscribed(uBody, {
    shopperId: row.shopper_id,
    emailHash: row.contact_email_hash,
    phoneHash: row.contact_phone_hash,
    shopDomain: shop,
    channel,
  });

  if (!unsubscribed && channel === "whatsapp" && row.shopper_id) {
    const pRes = await sbCall(
      `/rest/v1/shopper_shop_profiles?shop_domain=eq.${encodeURIComponent(shop)}&shopper_id=eq.${encodeURIComponent(row.shopper_id)}&select=id,marketing_whatsapp_revoked_at,consent_revoked_at&limit=5`,
    );
    const pBody = pRes.ok ? (await readBody(pRes)) || [] : [];
    if (
      Array.isArray(pBody) &&
      pBody.some((p) => Boolean(p?.marketing_whatsapp_revoked_at || p?.consent_revoked_at))
    ) {
      unsubscribed = true;
    }
  }

  // Check frequency limits (30d/7d) & full idempotency for this abandoned_tryon_id (any mode, any age)
  const since30dIso = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const since7dIso = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const sFilter = row.shopper_id
    ? `shop_domain=eq.${encodeURIComponent(shop)}&channel=eq.${encodeURIComponent(channel)}&or=(abandoned_tryon_id.eq.${encodeURIComponent(row.id)},and(shopper_id.eq.${encodeURIComponent(row.shopper_id)},sent_at.gte.${encodeURIComponent(since30dIso)}))`
    : `shop_domain=eq.${encodeURIComponent(shop)}&channel=eq.${encodeURIComponent(channel)}&abandoned_tryon_id=eq.${encodeURIComponent(row.id)}`;

  const sRes = await sbCall(`/rest/v1/reengagement_sends?${sFilter}&select=id,abandoned_tryon_id,channel,mode,status,sent_at`);
  const sBody = sRes.ok ? (await readBody(sRes)) || [] : [];
  const nonFailed = Array.isArray(sBody) ? sBody.filter((s) => s.status !== "failed") : [];
  const successful30d = nonFailed.filter((s) => String(s.sent_at || "") >= since30dIso);
  const successful7d = successful30d.filter((s) => String(s.sent_at || "") >= since7dIso);
  const sendsForAbandonment = Array.isArray(sBody)
    ? sBody.filter((s) => s.abandoned_tryon_id === row.id)
    : [];

  const sendModeCheck = mode === "auto" ? "auto" : "manual";
  const check = evaluateReengagementEligibility({
    status: row.status,
    channel,
    hasContact,
    hasOptIn,
    isUnsubscribed: unsubscribed,
    sendsForAbandonment,
    sendsLast7d: successful7d.length,
    sendsLast30d: successful30d.length,
    settings,
    confirmResend: sendModeCheck === "auto" ? false : Boolean(confirmResend),
  });

  if (!check.eligible) {
    return { ok: false, error: check.reason || "not_eligible" };
  }

  const normalizedDeliveryMode =
    String(deliveryMode || "manual").trim().toLowerCase() === "meta" ? "meta" : "manual";
  const sendMode = mode === "auto" ? "auto" : "manual";
  const finalMessage = String(
    message ||
      (channel === "whatsapp" && normalizedDeliveryMode === "meta"
        ? renderReengagementTemplate(
            settings.whatsappMessage || DEFAULT_REENGAGEMENT_SETTINGS.whatsappMessage,
            {
              productTitle: row.product_title,
              recommendedSize: row.recommended_size,
              productUrl: row.product_url,
              couponCode: couponCode || settings.couponCode || "",
            },
          )
        : ""),
  ).trim();
  if (!finalMessage && !(channel === "whatsapp" && normalizedDeliveryMode === "meta")) {
    return { ok: false, error: "empty_message" };
  }

  const baseAppUrl = String(appUrl || process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "");
  const shopUnsubToken = createUnsubscribeToken({
    shopperId: row.shopper_id || null,
    emailHash: row.contact_email_hash || null,
    phoneHash: row.contact_phone_hash || null,
    channel,
    scope: "shop",
    shopDomain: shop,
  });
  const globalUnsubToken = createUnsubscribeToken({
    shopperId: row.shopper_id || null,
    emailHash: row.contact_email_hash || null,
    phoneHash: row.contact_phone_hash || null,
    channel: "all",
    scope: "global",
    shopDomain: null,
  });
  const shopUnsubUrl = baseAppUrl
    ? `${baseAppUrl}/reengagement/unsubscribe?token=${encodeURIComponent(shopUnsubToken)}`
    : "";
  const globalUnsubUrl = baseAppUrl
    ? `${baseAppUrl}/reengagement/unsubscribe?token=${encodeURIComponent(globalUnsubToken)}`
    : "";

  if (channel === "whatsapp") {
    if (normalizedDeliveryMode === "meta") {
      const waConn = await loadStoreWhatsappStatus({
        sb: sbCall,
        readBody,
        storePlatform: "shopify",
        storeKey: shop,
      });
      if (!waConn.connected || !waConn.phoneNumberId || !waConn.accessTokenEncrypted) {
        return { ok: false, error: "whatsapp_not_connected" };
      }
      if (waConn.templateStatus !== "APPROVED") {
        return { ok: false, error: "template_not_approved", templateStatus: waConn.templateStatus };
      }
      const decryptedToken = decryptPiiNode(waConn.accessTokenEncrypted);
      if (!decryptedToken) {
        return { ok: false, error: "whatsapp_token_unavailable" };
      }

      const effectiveCoupon = String(couponCode || settings.couponCode || "").trim().slice(0, 64);
      if (dryRun) {
        return {
          ok: true,
          dryRun: true,
          wouldSend: true,
          channel: "whatsapp",
          deliveryMode: "meta",
          shopDomain: shop,
          abandonedTryonId: row.id,
          shopperId: row.shopper_id || null,
          phoneMasked: row.phone_masked || null,
          productTitle: row.product_title || "",
          tryonAt: row.tryon_at || null,
        };
      }

      const components = buildRecoveryTemplateComponents({
        productTitle: row.product_title,
        recommendedSize: row.recommended_size,
        couponCode: effectiveCoupon,
        productUrl: row.product_url,
        productHandle: row.product_handle,
      });

      const effectiveSentBy = String(sentBy || (sendMode === "auto" ? "auto_cron" : "merchant")).slice(0, 120);
      let claimId = null;
      if (sendMode === "auto") {
        const claimRes = await sbCall(`/rest/v1/reengagement_sends`, {
          method: "POST",
          prefer: "return=representation",
          body: {
            shop_domain: shop,
            abandoned_tryon_id: row.id,
            shopper_id: row.shopper_id || null,
            channel: "whatsapp",
            mode: "auto",
            template: DEFAULT_RECOVERY_TEMPLATE_NAME,
            message_preview: finalMessage.slice(0, 500),
            coupon_code: effectiveCoupon || null,
            status: "pending",
            sent_by: effectiveSentBy,
            sent_at: new Date().toISOString(),
          },
        });
        const claimBody = await readBody(claimRes);
        if (!claimRes.ok) {
          const errText = typeof claimBody === "string" ? claimBody : JSON.stringify(claimBody || "");
          if (claimRes.status === 409 || errText.includes("23505") || errText.toLowerCase().includes("duplicate")) {
            return { ok: false, error: "already_claimed", skipped: true };
          }
          console.error("[reengagement:auto] claim insert failed:", claimRes.status, errText.slice(0, 300));
          return { ok: false, error: "claim_failed", detail: errText.slice(0, 300) };
        }
        claimId = Array.isArray(claimBody) ? claimBody[0]?.id || null : claimBody?.id || null;
      }

      const metaRes = await sendMetaRecoveryTemplate({
        phoneNumberId: waConn.phoneNumberId,
        accessToken: decryptedToken,
        toE164: targetPhone,
        templateName: DEFAULT_RECOVERY_TEMPLATE_NAME,
        languageCode: DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
        components,
        fetchImpl,
      });

      const nowIso = new Date().toISOString();
      if (!metaRes.ok) {
        const errDetail = String(metaRes.detail || metaRes.error || "meta_send_failed").slice(0, 300);
        if (claimId) {
          await sbCall(`/rest/v1/reengagement_sends?id=eq.${encodeURIComponent(claimId)}`, {
            method: "PATCH",
            body: { status: "failed", error_detail: errDetail, sent_at: nowIso },
          }).catch(() => {});
        } else {
          await sbCall(`/rest/v1/reengagement_sends`, {
            method: "POST",
            body: {
              shop_domain: shop,
              abandoned_tryon_id: row.id,
              shopper_id: row.shopper_id || null,
              channel: "whatsapp",
              mode: sendMode,
              template: DEFAULT_RECOVERY_TEMPLATE_NAME,
              message_preview: finalMessage.slice(0, 500),
              coupon_code: effectiveCoupon || null,
              status: "failed",
              error_detail: errDetail,
              sent_by: effectiveSentBy,
              sent_at: nowIso,
            },
          }).catch(() => {});
        }
        return {
          ok: false,
          channel: "whatsapp",
          deliveryMode: "meta",
          error: metaRes.error || "meta_send_failed",
          detail: metaRes.detail || "",
        };
      }

      const logRes = claimId
        ? await sbCall(`/rest/v1/reengagement_sends?id=eq.${encodeURIComponent(claimId)}`, {
            method: "PATCH",
            prefer: "return=representation",
            body: { status: "sent", provider_message_id: metaRes.wamid, sent_at: nowIso },
          })
        : await sbCall(`/rest/v1/reengagement_sends`, {
            method: "POST",
            prefer: "return=representation",
            body: {
              shop_domain: shop,
              abandoned_tryon_id: row.id,
              shopper_id: row.shopper_id || null,
              channel: "whatsapp",
              mode: sendMode,
              template: DEFAULT_RECOVERY_TEMPLATE_NAME,
              message_preview: finalMessage.slice(0, 500),
              coupon_code: effectiveCoupon || null,
              status: "sent",
              provider_message_id: metaRes.wamid,
              sent_by: effectiveSentBy,
              sent_at: nowIso,
            },
          });
      if (!logRes.ok) {
        return { ok: false, error: "log_failed", wamid: metaRes.wamid };
      }
      return {
        ok: true,
        channel: "whatsapp",
        deliveryMode: "meta",
        wamid: metaRes.wamid,
        status: "sent",
      };
    }

    const waText = shopUnsubUrl
      ? `${finalMessage}\n\nPara não receber mensagens, responda SAIR ou acesse: ${shopUnsubUrl}`
      : `${finalMessage}\n\nPara não receber mensagens, responda SAIR.`;
    const waUrl = buildWhatsAppManualUrl(targetPhone, waText);
    if (!waUrl) return { ok: false, error: "missing_contact" };

    const logRes = await sb(`/rest/v1/reengagement_sends`, {
      method: "POST",
      prefer: "return=representation",
      body: {
        shop_domain: shop,
        abandoned_tryon_id: row.id,
        shopper_id: row.shopper_id || null,
        channel: "whatsapp",
        mode: "manual",
        template: "wa_me_manual",
        message_preview: finalMessage.slice(0, 500),
        coupon_code: String(couponCode || "").trim().slice(0, 64) || null,
        status: "sent",
        sent_by: String(sentBy || "merchant").slice(0, 120),
        sent_at: new Date().toISOString(),
      },
    });
    if (!logRes.ok) {
      return { ok: false, error: "log_failed" };
    }
    return { ok: true, channel: "whatsapp", deliveryMode: "manual", waUrl };
  }

  // Email channel via Zoho Mail (ZeptoMail / SMTP)
  const finalSubject = String(subject || settings.emailSubject || DEFAULT_REENGAGEMENT_SETTINGS.emailSubject)
    .trim()
    .slice(0, 180);

  const footerText = shopUnsubUrl
    ? `\n\n---\nEnviado por ${shop} via Omafit.\nCancelar recebimento desta loja: ${shopUnsubUrl}\nCancelar todos os avisos Omafit: ${globalUnsubUrl}`
    : `\n\n---\nEnviado por ${shop} via Omafit.`;

  const escapeHtml = (s) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const htmlFooter = shopUnsubUrl
    ? `<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0" /><p style="font-size:12px;color:#6b7280">Enviado por ${escapeHtml(shop)} via Omafit. <a href="${escapeHtml(shopUnsubUrl)}">Cancelar recebimento desta loja</a> · <a href="${escapeHtml(globalUnsubUrl)}">Descadastrar de todas as lojas</a></p>`
    : `<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0" /><p style="font-size:12px;color:#6b7280">Enviado por ${escapeHtml(shop)} via Omafit.</p>`;

  const htmlBody = `<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;line-height:1.5;color:#111827"><p>${escapeHtml(finalMessage).replace(/\n/g, "<br/>")}</p>${htmlFooter}</div>`;

  const headers = shopUnsubUrl
    ? {
        "List-Unsubscribe": `<${shopUnsubUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      }
    : undefined;

  try {
    const sent = await sendZohoMail({
      to: targetEmail,
      subject: finalSubject,
      text: `${finalMessage}${footerText}`,
      html: htmlBody,
      headers,
    });

    await sb(`/rest/v1/reengagement_sends`, {
      method: "POST",
      body: {
        shop_domain: shop,
        abandoned_tryon_id: row.id,
        shopper_id: row.shopper_id || null,
        channel: "email",
        mode: "manual",
        template: "manual_email",
        message_preview: finalMessage.slice(0, 500),
        coupon_code: String(couponCode || "").trim().slice(0, 64) || null,
        status: "sent",
        provider_message_id: sent?.messageId || null,
        sent_by: String(sentBy || "merchant").slice(0, 120),
        sent_at: new Date().toISOString(),
      },
    });

    return { ok: true, channel: "email", messageId: sent?.messageId || null };
  } catch (err) {
    // Spec AC-6b: send failure shows error and MUST NOT mark as sent
    const detail = String(err?.message || "email_send_failed").slice(0, 300);
    await sb(`/rest/v1/reengagement_sends`, {
      method: "POST",
      body: {
        shop_domain: shop,
        abandoned_tryon_id: row.id,
        shopper_id: row.shopper_id || null,
        channel: "email",
        mode: "manual",
        template: "manual_email",
        message_preview: finalMessage.slice(0, 500),
        coupon_code: String(couponCode || "").trim().slice(0, 64) || null,
        status: "failed",
        error_detail: detail,
        sent_by: String(sentBy || "merchant").slice(0, 120),
        sent_at: new Date().toISOString(),
      },
    }).catch(() => {});

    return { ok: false, error: "email_send_failed", detail };
  }
}

export async function recordReengagementUnsubscribe({
  shopperId = null,
  emailHash = null,
  phoneHash = null,
  channel = "all",
  scope = "shop",
  shopDomain = null,
  source = "one_click",
}) {
  const normalizedScope = scope === "global" ? "global" : "shop";
  const normalizedShop = normalizedScope === "shop" ? normalizeShopDomain(shopDomain) : null;
  const normalizedChannel = ["email", "whatsapp", "all"].includes(channel) ? channel : "all";

  if (normalizedScope === "shop" && !normalizedShop) {
    return { ok: false, error: "missing_shop" };
  }

  const insertRes = await sb(`/rest/v1/reengagement_unsubscribes`, {
    method: "POST",
    body: {
      shopper_id: shopperId || null,
      contact_email_hash: emailHash || null,
      contact_phone_hash: phoneHash || null,
      channel: normalizedChannel,
      scope: normalizedScope,
      shop_domain: normalizedShop,
      source: String(source || "one_click").slice(0, 60),
    },
  });
  if (!insertRes.ok) {
    return { ok: false, error: "unsubscribe_failed" };
  }

  // Append revoked consent row(s) in shopper_consents if shopperId is present
  if (shopperId) {
    const scopes =
      normalizedChannel === "all"
        ? ["merchant_reengagement_email", "merchant_reengagement_whatsapp"]
        : [normalizedChannel === "email" ? "merchant_reengagement_email" : "merchant_reengagement_whatsapp"];

    await sb(`/rest/v1/shopper_consents`, {
      method: "POST",
      body: scopes.map((s) => ({
        shopper_id: shopperId,
        scope: s,
        status: "revoked",
        consent_version: "v1",
        shop_domain: normalizedShop,
        platform: "shopify",
        source: `unsubscribe:${source}`,
      })),
    }).catch(() => {});
  }

  // Mark matching open abandoned_tryons as unsubscribed
  const matchClauses = [];
  if (shopperId) matchClauses.push(`shopper_id.eq.${encodeURIComponent(shopperId)}`);
  if (emailHash) matchClauses.push(`contact_email_hash.eq.${encodeURIComponent(emailHash)}`);
  if (phoneHash) matchClauses.push(`contact_phone_hash.eq.${encodeURIComponent(phoneHash)}`);

  if (matchClauses.length) {
    const shopClause = normalizedShop ? `shop_domain=eq.${encodeURIComponent(normalizedShop)}&` : "";
    await sb(
      `/rest/v1/abandoned_tryons?${shopClause}status=eq.abandoned&or=(${matchClauses.join(",")})`,
      {
        method: "PATCH",
        body: { status: "unsubscribed", updated_at: new Date().toISOString() },
      },
    ).catch(() => {});
  }

  return { ok: true, scope: normalizedScope, shopDomain: normalizedShop, channel: normalizedChannel };
}

/**
 * Called by Shopify orders/create & orders/paid webhook: marks matching open abandoned_tryons as recovered.
 */
export async function markAbandonedTryonsRecoveredForOrder({
  shopDomain,
  orderId,
  email,
  phone,
  orderCreatedAt,
}) {
  const { url, key } = serviceConfig();
  if (!url || !key) return;
  const shop = normalizeShopDomain(shopDomain);
  if (!shop || !orderId) return;

  const emailHash = hashContactValue(normalizeEmail(email));
  const phoneHash = hashContactValue(normalizePhoneE164(phone));
  if (!emailHash && !phoneHash) return;

  const orParts = [];
  if (emailHash) orParts.push(`contact_email_hash.eq.${encodeURIComponent(emailHash)}`);
  if (phoneHash) orParts.push(`contact_phone_hash.eq.${encodeURIComponent(phoneHash)}`);

  const recoveredAt = orderCreatedAt || new Date().toISOString();
  await sb(
    `/rest/v1/abandoned_tryons?shop_domain=eq.${encodeURIComponent(shop)}&status=eq.abandoned&or=(${orParts.join(",")})`,
    {
      method: "PATCH",
      body: {
        status: "recovered",
        recovered_order_id: String(orderId),
        recovered_at: recoveredAt,
        updated_at: new Date().toISOString(),
      },
    },
  ).catch((err) => {
    console.warn("[reengagement] markAbandonedTryonsRecoveredForOrder failed:", err?.message || err);
  });
}


/**
 * Automatic WhatsApp recovery runner (invoked by internal cron endpoint).
 * Respects settings.enabled, abandonment_window_hours, 7d/30d caps, opt-in,
 * reengagement_unsubscribes, and requires an APPROVED omafit_tryon_recovery_v1 template.
 */
export async function runAutoWhatsappReengagement({
  shopDomain = null,
  nowMs = Date.now(),
  limitPerShop = 50,
  dryRun = false,
  allowlist = null,
  skipSync = false,
  fetchImpl = fetch,
} = {}) {
  const allowlistMode = resolveAutoDispatchAllowlist(allowlist, process.env).mode;
  const { url, key } = serviceConfig();
  if (!url || !key) return { ok: false, error: "supabase_service_missing", allowlistMode };
  const sbCall = (path, opts = {}) => sb(path, { ...opts, fetchImpl });

  const settingsFilter = shopDomain
    ? `shop_domain=eq.${encodeURIComponent(normalizeShopDomain(shopDomain))}`
    : "enabled=eq.true&whatsapp_auto_enabled=eq.true";
  const settingsRes = await sbCall(`/rest/v1/reengagement_settings?${settingsFilter}&shop_domain=like.*.myshopify.com&limit=200`);
  const settingsRows = settingsRes.ok ? (await readBody(settingsRes)) || [] : [];
  const isDryRun = Boolean(dryRun);
  if (!Array.isArray(settingsRows) || settingsRows.length === 0) {
    return {
      ok: true,
      dryRun: isDryRun,
      allowlistMode,
      shopsChecked: 0,
      attempted: 0,
      sent: 0,
      wouldSend: 0,
      skipped: 0,
      failed: 0,
      ...(isDryRun ? { candidates: [] } : {}),
    };
  }

  let shopsChecked = 0;
  let attempted = 0;
  let sent = 0;
  let wouldSend = 0;
  let skipped = 0;
  let failed = 0;
  const candidates = [];

  for (const row of settingsRows) {
    const shop = normalizeShopDomain(row.shop_domain);
    const storedShop = String(row.shop_domain || "").trim().toLowerCase();
    if (!isShopifyShopDomain(storedShop)) continue;
    // Safety gate: require BOTH enabled AND whatsapp_auto_enabled to be true
    if (!row.enabled || !row.whatsapp_auto_enabled) continue;
    shopsChecked += 1;

    const waConn = await loadStoreWhatsappStatus({
      sb: sbCall,
      readBody,
      storePlatform: "shopify",
      storeKey: shop,
    });
    if (!waConn.connected || waConn.templateStatus !== "APPROVED") {
      skipped += 1;
      continue;
    }

    const settings = toSettingsView(row);
    if (!isDryRun && !skipSync) {
      await syncAbandonedTryonsForShop(shop, {
        windowMinutes: settings.abandonmentWindowMinutes,
      }).catch(() => {});
    }
    const cutoffIso = new Date(nowMs - settings.abandonmentWindowMinutes * 60 * 1000).toISOString();
    const minWindowIso = new Date(nowMs - 14 * 24 * 3600 * 1000).toISOString();

    const abRes = await sbCall(
      `/rest/v1/abandoned_tryons?shop_domain=eq.${encodeURIComponent(shop)}&status=eq.abandoned&phone_masked=not.is.null&tryon_at=lte.${encodeURIComponent(cutoffIso)}&tryon_at=gte.${encodeURIComponent(minWindowIso)}&order=tryon_at.asc&limit=${Math.min(100, Math.max(1, Number(limitPerShop) || 50))}`,
    );
    const abRows = abRes.ok ? (await readBody(abRes)) || [] : [];
    if (!Array.isArray(abRows) || abRows.length === 0) continue;

    for (const ab of abRows) {
      attempted += 1;
      const res = await sendManualReengagement({
        shopDomain: shop,
        abandonedTryonId: ab.id,
        channel: "whatsapp",
        deliveryMode: "meta",
        couponCode: settings.couponCode || "",
        confirmResend: false,
        sentBy: "auto_cron",
        mode: "auto",
        dryRun: isDryRun,
        allowlist,
        fetchImpl,
      });
      if (res.ok) {
        if (isDryRun) {
          wouldSend += 1;
          candidates.push({
            shopDomain: shop,
            abandonedTryonId: ab.id,
            shopperId: res.shopperId || ab.shopper_id || null,
            phoneMasked: res.phoneMasked || ab.phone_masked || null,
            productTitle: res.productTitle || ab.product_title || "",
            tryonAt: res.tryonAt || ab.tryon_at || null,
          });
        } else {
          sent += 1;
        }
      } else if (
        res.error === "meta_send_failed" ||
        res.error === "log_failed" ||
        res.error === "claim_failed" ||
        res.error === "whatsapp_token_unavailable"
      ) {
        failed += 1;
      } else {
        skipped += 1;
      }
    }
  }

  return {
    ok: true,
    dryRun: isDryRun,
    allowlistMode,
    shopsChecked,
    attempted,
    sent,
    wouldSend,
    skipped,
    failed,
    ...(isDryRun ? { candidates } : {}),
  };
}
