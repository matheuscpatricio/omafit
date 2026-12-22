export const ALLOWED_WINDOW_HOURS = [1, 24, 72];

export const DEFAULT_REENGAGEMENT_SETTINGS = Object.freeze({
  enabled: false,
  abandonmentWindowHours: 1,
  couponCode: "",
  emailSubject: "Você provou {{produto}} — seu tamanho {{tamanho}} está esperando",
  emailMessage:
    "Oi! Vimos que você provou {{produto}} (tamanho recomendado: {{tamanho}}). {{cupom}}Volte para finalizar sua compra quando quiser.",
  whatsappMessage:
    "Oi! Vi que você provou {{produto}} (tamanho {{tamanho}}) na nossa loja. {{cupom}}Posso te ajudar a finalizar o pedido?",
  maxPer7d: 1,
  maxPer30d: 3,
});

export function normalizeShopDomain(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
}

export function normalizeEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return "";
  return email;
}

export function normalizePhoneE164(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return "";
  return `+${digits}`;
}

export function maskEmail(email) {
  const normalized = String(email || "").trim().toLowerCase();
  const at = normalized.indexOf("@");
  if (at <= 0) return "";
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export function maskPhone(phoneE164) {
  const digits = String(phoneE164 || "").replace(/\D/g, "");
  if (digits.length < 6) return "";
  const last4 = digits.slice(-4);
  if (digits.startsWith("55") && digits.length >= 12) {
    return `+55 ** ****-${last4}`;
  }
  const cc = digits.slice(0, Math.min(2, digits.length - 4));
  return `+${cc} ** ****-${last4}`;
}

export function buildWhatsAppManualUrl(phoneE164, message) {
  const normalized = normalizePhoneE164(phoneE164);
  if (!normalized) return "";
  const digits = normalized.replace(/\D/g, "");
  const text = String(message || "").trim();
  const qs = text ? `?text=${encodeURIComponent(text)}` : "";
  return `https://wa.me/${digits}${qs}`;
}

export function renderReengagementTemplate(template, vars = {}) {
  const product = String(vars.product || "").trim() || "a peça";
  const size = String(vars.size || "").trim() || "ideal";
  const couponRaw = String(vars.coupon || "").trim();
  const couponSegment = couponRaw ? `Use o cupom ${couponRaw}. ` : "";
  const shop = String(vars.shop || "").trim();

  return String(template || "")
    .replace(/\{\{\s*(produto|product)\s*\}\}/gi, product)
    .replace(/\{\{\s*(tamanho|size)\s*\}\}/gi, size)
    .replace(/\{\{\s*(cupom|coupon)\s*\}\}/gi, couponSegment)
    .replace(/\{\{\s*(loja|shop)\s*\}\}/gi, shop)
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Pure eligibility evaluator enforcing opt-in, unsubscribe (shop & global), recovery, and frequency limits.
 */
export function evaluateReengagementEligibility({
  status = "abandoned",
  channel = "email",
  hasContact = false,
  hasOptIn = false,
  isUnsubscribed = false,
  sendsForAbandonment = [],
  sendsLast7d = 0,
  sendsLast30d = 0,
  settings = DEFAULT_REENGAGEMENT_SETTINGS,
  confirmResend = false,
}) {
  const max7d = Math.max(1, Number(settings?.maxPer7d ?? 1));
  const max30d = Math.max(1, Number(settings?.maxPer30d ?? 3));

  const successfulForAbandonment = (sendsForAbandonment || []).filter(
    (s) => s && s.status !== "failed" && (!channel || s.channel === channel),
  );
  const latestSend = successfulForAbandonment.length
    ? successfulForAbandonment.reduce((acc, cur) =>
        String(cur.sent_at || "") > String(acc.sent_at || "") ? cur : acc,
      )
    : null;
  const alreadySentAt = latestSend?.sent_at || null;

  if (status === "recovered") {
    return { eligible: false, canResendWithConfirm: false, reason: "recovered", alreadySentAt };
  }
  if (status === "unsubscribed" || isUnsubscribed) {
    return { eligible: false, canResendWithConfirm: false, reason: "unsubscribed", alreadySentAt };
  }
  if (!hasContact) {
    return { eligible: false, canResendWithConfirm: false, reason: "missing_contact", alreadySentAt };
  }
  if (!hasOptIn) {
    return { eligible: false, canResendWithConfirm: false, reason: "no_opt_in", alreadySentAt };
  }
  if (sendsLast30d >= max30d) {
    return { eligible: false, canResendWithConfirm: false, reason: "frequency_limit_30d", alreadySentAt };
  }
  if (sendsLast7d >= max7d) {
    return { eligible: false, canResendWithConfirm: false, reason: "frequency_limit_7d", alreadySentAt };
  }
  if (alreadySentAt && !confirmResend) {
    return { eligible: false, canResendWithConfirm: true, reason: "already_sent", alreadySentAt };
  }

  return { eligible: true, canResendWithConfirm: Boolean(alreadySentAt), reason: null, alreadySentAt };
}

export function deriveLatestConsentStatus(rows, shopperId, scope, shopDomain) {
  const normalizedShop = normalizeShopDomain(shopDomain);
  let latest = null;
  for (const row of rows || []) {
    if (!row || row.shopper_id !== shopperId || row.scope !== scope) continue;
    const rowShop = normalizeShopDomain(row.shop_domain);
    if (rowShop && rowShop !== normalizedShop) continue;
    if (!latest || String(row.created_at || "") >= String(latest.created_at || "")) {
      latest = row;
    }
  }
  return latest?.status === "granted";
}

export function isContactUnsubscribed(unsubRows, { shopperId, emailHash, phoneHash, shopDomain, channel }) {
  const normalizedShop = normalizeShopDomain(shopDomain);
  for (const row of unsubRows || []) {
    if (!row) continue;
    const channelMatches = row.channel === "all" || row.channel === channel;
    if (!channelMatches) continue;
    const scopeMatches =
      row.scope === "global" ||
      (row.scope === "shop" && normalizeShopDomain(row.shop_domain) === normalizedShop);
    if (!scopeMatches) continue;

    if (shopperId && row.shopper_id === shopperId) return true;
    if (emailHash && row.contact_email_hash && row.contact_email_hash === emailHash) return true;
    if (phoneHash && row.contact_phone_hash && row.contact_phone_hash === phoneHash) return true;
  }
  return false;
}

/**
 * Matches a tryon_session timestamp against shopper_devices.linked_at for the same shop within a tolerance window.
 * Used when tryon_sessions.shopper_id was not yet persisted at try-on creation time.
 */
export function matchShopperByDeviceTimestamp(tryonAtIso, deviceRows, maxDeltaMs = 10 * 60 * 1000) {
  const targetMs = Date.parse(String(tryonAtIso || ""));
  if (!Number.isFinite(targetMs) || !Array.isArray(deviceRows) || !deviceRows.length) return null;
  let best = null;
  let bestDelta = Infinity;
  for (const row of deviceRows) {
    if (!row?.shopper_id || !row?.linked_at) continue;
    const linkedMs = Date.parse(String(row.linked_at));
    if (!Number.isFinite(linkedMs)) continue;
    const delta = Math.abs(targetMs - linkedMs);
    if (delta <= maxDeltaMs && delta < bestDelta) {
      bestDelta = delta;
      best = row.shopper_id;
    }
  }
  return best;
}

/**
 * Deduplicates abandoned try-on items by unique contact (hash, falling back to masked contact).
 * Keeps the most recent try-on (newest tryon_at) as the representative row, counts total try-ons
 * for that contact, and ensures the strictest restriction (`unsubscribed`) always prevails.
 */
export function deduplicateReengagementItems(items = []) {
  const groups = new Map();

  for (const item of items || []) {
    if (!item) continue;
    const key =
      String(item.contactHash || "").trim().toLowerCase() ||
      String(item.contactMasked || "").trim().toLowerCase() ||
      String(item.id || "");
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  const result = [];
  for (const group of groups.values()) {
    group.sort((a, b) => {
      const aMs = Date.parse(String(a.tryonAt || "")) || 0;
      const bMs = Date.parse(String(b.tryonAt || "")) || 0;
      return bMs - aMs;
    });

    const latest = { ...group[0] };
    const anyUnsubscribed = group.some((g) => Boolean(g.isUnsubscribed) || g.status === "unsubscribed");
    let newestSentAt = latest.lastSentAt || null;
    for (const g of group) {
      if (g.lastSentAt && (!newestSentAt || String(g.lastSentAt) > String(newestSentAt))) {
        newestSentAt = g.lastSentAt;
      }
    }

    latest.tryonCount = group.length;
    latest.extraTryonCount = Math.max(0, group.length - 1);
    latest.lastSentAt = newestSentAt;

    if (anyUnsubscribed) {
      latest.isUnsubscribed = true;
      latest.status = "unsubscribed";
      latest.eligible = false;
      latest.canResendWithConfirm = false;
      latest.blockReason = "unsubscribed";
    }

    delete latest.contactHash;
    result.push(latest);
  }

  result.sort((a, b) => {
    const aMs = Date.parse(String(a.tryonAt || "")) || 0;
    const bMs = Date.parse(String(b.tryonAt || "")) || 0;
    return bMs - aMs;
  });

  return result;
}
