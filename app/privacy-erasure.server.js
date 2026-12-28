/**
 * Exclusão e exportação de dados pessoais com a service role.
 * Falha explícita para o webhook da Shopify poder reenviar.
 */

import { hashContactValue } from "./reengagement-crypto.server.js";

const SHOP_TABLES = [
  "widget_email_leads",
  "shop_klaviyo_connections",
  "session_analytics",
  "tryon_sessions",
  "user_measurements",
  "ar_eyewear_assets",
  "whatsapp_message_billing_events",
  "order_analytics_omafit",
  "size_chart_entries",
  "size_charts",
  "widget_configurations",
  "widget_keys",
  "shopify_shops",
  "reengagement_sends",
  "reengagement_unsubscribes",
  "abandoned_tryons",
  "reengagement_settings",
  "shopper_sessions",
  "shopper_consents",
  "shopper_devices",
  "shopper_shop_profiles",
];

const STORAGE_BUCKETS = ["self-hosted-results", "tryon-images", "ar-eyewear-glb", "privacy-exports"];

function serviceConfig() {
  const url = String(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !key) {
    throw new Error("supabase_service_role_missing");
  }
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

function missingRelation(status, text) {
  return status === 404 || /PGRST205|42P01|does not exist|Could not find the table/i.test(text || "");
}

async function rest(path, { method = "GET", body, prefer } = {}) {
  const { url, key } = serviceConfig();
  const response = await fetch(`${url}${path}`, {
    method,
    headers: headers(key, prefer ? { Prefer: prefer } : {}),
    body: body == null ? undefined : JSON.stringify(body),
  });
  const text = await response.text().catch(() => "");
  if (missingRelation(response.status, text)) return { missing: true, rows: [] };
  if (!response.ok && /column|schema cache/i.test(text)) return { missing: true, rows: [] };
  if (!response.ok) {
    throw new Error(`supabase_${method.toLowerCase()}_failed_${response.status}`);
  }
  let rows = [];
  if (text) {
    try {
      const parsed = JSON.parse(text);
      rows = Array.isArray(parsed) ? parsed : [];
    } catch {
      rows = [];
    }
  }
  return { missing: false, rows };
}

export function normalizeShopDomain(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
}

async function deleteWhere(table, filter) {
  const result = await rest(`/rest/v1/${table}?${filter}`, { method: "DELETE", prefer: "return=minimal" });
  if (result.missing) return { table, skipped: true };
  return { table, skipped: false };
}

export async function deactivateShop(shopDomain) {
  const shop = normalizeShopDomain(shopDomain);
  if (!shop) throw new Error("shop_required");
  const filter = `shop_domain=eq.${encodeURIComponent(shop)}`;
  const patch = await rest(`/rest/v1/widget_keys?${filter}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: { is_active: false, updated_at: new Date().toISOString() },
  });
  if (patch.missing) {
    throw new Error("widget_keys_update_failed");
  }
  return { shop, deactivated: true };
}

export async function deleteShopData(shopDomain) {
  const shop = normalizeShopDomain(shopDomain);
  if (!shop) throw new Error("shop_required");
  const filter = `shop_domain=eq.${encodeURIComponent(shop)}`;
  const tables = [];
  for (const table of SHOP_TABLES) {
    tables.push(await deleteWhere(table, filter));
  }
  const storage = await deleteStoragePrefix(shop);
  return { shop, tables, storage };
}

export async function deleteCustomerData(shopDomain, customer = {}) {
  const shop = normalizeShopDomain(shopDomain);
  if (!shop) throw new Error("shop_required");
  const email = String(customer.email || "").trim().toLowerCase();
  const phone = String(customer.phone || "").trim();
  const customerId = String(customer.id || customer.customer_id || "").trim();
  const shopFilter = `shop_domain=eq.${encodeURIComponent(shop)}`;
  const deleted = [];

  if (email) {
    deleted.push(
      await deleteWhere(
        "widget_email_leads",
        `${shopFilter}&email=eq.${encodeURIComponent(email)}`,
      ),
    );
  }
  if (customerId) {
    deleted.push(
      await deleteWhere("session_analytics", `${shopFilter}&customer_id=eq.${encodeURIComponent(customerId)}`),
    );
    deleted.push(
      await deleteWhere("tryon_sessions", `${shopFilter}&customer_id=eq.${encodeURIComponent(customerId)}`),
    );
    deleted.push(
      await deleteWhere("user_measurements", `${shopFilter}&customer_id=eq.${encodeURIComponent(customerId)}`),
    );
  }
  if (phone) {
    deleted.push(
      await deleteWhere(
        "whatsapp_message_billing_events",
        `${shopFilter}&phone=eq.${encodeURIComponent(phone)}`,
      ),
    );
  }

  const shopperIds = await findShopperIds({ email, phone, shop });
  for (const shopperId of shopperIds) {
    const shopperFilter = `shopper_id=eq.${encodeURIComponent(shopperId)}`;
    deleted.push(await deleteWhere("shopper_sessions", `${shopFilter}&${shopperFilter}`));
    deleted.push(await deleteWhere("shopper_devices", `${shopFilter}&${shopperFilter}`));
    deleted.push(await deleteWhere("shopper_consents", `${shopFilter}&${shopperFilter}`));
    deleted.push(await deleteWhere("shopper_shop_profiles", `${shopFilter}&${shopperFilter}`));
    deleted.push(await deleteWhere("abandoned_tryons", `${shopFilter}&${shopperFilter}`));
    deleted.push(await deleteWhere("reengagement_sends", `${shopFilter}&${shopperFilter}`));
    deleted.push(await deleteWhere("reengagement_unsubscribes", `${shopFilter}&${shopperFilter}`));
  }
  if (email) {
    deleted.push(
      await deleteWhere(
        "shopper_shop_profiles",
        `${shopFilter}&email=eq.${encodeURIComponent(email)}`,
      ),
    );
    const emailHash = hashContactValue(email);
    if (emailHash) {
      deleted.push(
        await deleteWhere(
          "abandoned_tryons",
          `${shopFilter}&contact_email_hash=eq.${encodeURIComponent(emailHash)}`,
        ),
      );
    }
  }
  if (phone) {
    const phoneHash = hashContactValue(phone);
    if (phoneHash) {
      deleted.push(
        await deleteWhere(
          "abandoned_tryons",
          `${shopFilter}&contact_phone_hash=eq.${encodeURIComponent(phoneHash)}`,
        ),
      );
    }
  }
  return { shop, deleted };
}

async function findShopperIds({ email, phone, shop }) {
  const ids = new Set();
  if (email) {
    const shoppers = await rest(
      `/rest/v1/shoppers?email=eq.${encodeURIComponent(email)}&select=id`,
    );
    for (const row of shoppers.rows || []) {
      if (row?.id) ids.add(String(row.id));
    }
    const profiles = await rest(
      `/rest/v1/shopper_shop_profiles?shop_domain=eq.${encodeURIComponent(shop)}&email=eq.${encodeURIComponent(email)}&select=shopper_id`,
    );
    for (const row of profiles.rows || []) {
      if (row?.shopper_id) ids.add(String(row.shopper_id));
    }
  }
  if (phone) {
    const profiles = await rest(
      `/rest/v1/shopper_shop_profiles?shop_domain=eq.${encodeURIComponent(shop)}&phone_e164=eq.${encodeURIComponent(phone)}&select=shopper_id`,
    );
    for (const row of profiles.rows || []) {
      if (row?.shopper_id) ids.add(String(row.shopper_id));
    }
  }
  return [...ids];
}

export async function exportCustomerData(shopDomain, customer = {}, requestId = "") {
  const shop = normalizeShopDomain(shopDomain);
  if (!shop) throw new Error("shop_required");
  const email = String(customer.email || "").trim().toLowerCase();
  const phone = String(customer.phone || "").trim();
  const customerId = String(customer.id || "").trim();
  const shopFilter = `shop_domain=eq.${encodeURIComponent(shop)}`;
  const leads = email
    ? await rest(
        `/rest/v1/widget_email_leads?${shopFilter}&email=eq.${encodeURIComponent(email)}&select=email,product_handle,product_title,created_at`,
      )
    : { rows: [] };
  const sessions = customerId
    ? await rest(
        `/rest/v1/session_analytics?${shopFilter}&customer_id=eq.${encodeURIComponent(customerId)}&select=id,created_at,recommended_size,gender`,
      )
    : { rows: [] };
  const profiles = email
    ? await rest(
        `/rest/v1/shopper_shop_profiles?${shopFilter}&email=eq.${encodeURIComponent(email)}&select=email,phone_e164,updated_at`,
      )
    : { rows: [] };
  const abandoned = email
    ? await rest(
        `/rest/v1/abandoned_tryons?${shopFilter}&contact_email_hash=eq.${encodeURIComponent(hashContactValue(email))}&select=email_masked,phone_masked,product_handle,status,tryon_at`,
      )
    : { rows: [] };

  const payload = {
    shop_domain: shop,
    request_id: String(requestId || ""),
    exported_at: new Date().toISOString(),
    customer: {
      id: customerId || null,
      email: email || null,
      phone: phone || null,
    },
    widget_email_leads: leads.rows || [],
    session_analytics: sessions.missing ? [] : sessions.rows || [],
    shopper_shop_profiles: profiles.missing ? [] : profiles.rows || [],
    abandoned_tryons: abandoned.missing ? [] : abandoned.rows || [],
  };

  const id = String(requestId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80) || "request";
  const objectPath = `${shop}/${id}.json`;
  await uploadJson("privacy-exports", objectPath, payload);
  return {
    shop,
    path: objectPath,
    counts: {
      leads: payload.widget_email_leads.length,
      sessions: payload.session_analytics.length,
      profiles: payload.shopper_shop_profiles.length,
      abandoned: payload.abandoned_tryons.length,
    },
  };
}

async function uploadJson(bucket, objectPath, payload) {
  const { url, key } = serviceConfig();
  const encoded = objectPath.split("/").map((part) => encodeURIComponent(part)).join("/");
  const response = await fetch(`${url}/storage/v1/object/${encodeURIComponent(bucket)}/${encoded}`, {
    method: "POST",
    headers: {
      ...headers(key),
      "Content-Type": "application/json",
      "x-upsert": "true",
    },
    body: JSON.stringify(payload),
  });
  if (response.ok) return;
  const text = await response.text().catch(() => "");
  if (missingRelation(response.status, text) || response.status === 400) {
    throw new Error("privacy_export_bucket_missing");
  }
  throw new Error(`privacy_export_failed_${response.status}`);
}

async function deleteStoragePrefix(prefix) {
  const removed = [];
  for (const bucket of STORAGE_BUCKETS) {
    try {
      const names = await listStorageNames(bucket, prefix);
      if (!names.length) {
        removed.push({ bucket, removed: 0 });
        continue;
      }
      const { url, key } = serviceConfig();
      const response = await fetch(`${url}/storage/v1/object/${encodeURIComponent(bucket)}`, {
        method: "DELETE",
        headers: headers(key),
        body: JSON.stringify({ prefixes: names }),
      });
      if (!response.ok && response.status !== 404) {
        throw new Error(`storage_delete_failed_${response.status}`);
      }
      removed.push({ bucket, removed: names.length });
    } catch (error) {
      if (String(error?.message || "").startsWith("storage_delete_failed")) throw error;
      removed.push({ bucket, skipped: true });
    }
  }
  return removed;
}

async function listStorageNames(bucket, prefix) {
  const { url, key } = serviceConfig();
  const response = await fetch(`${url}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
    method: "POST",
    headers: headers(key),
    body: JSON.stringify({ prefix, limit: 1000 }),
  });
  if (response.status === 404) return [];
  if (!response.ok) return [];
  const rows = await response.json().catch(() => []);
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => String(row?.name || "")).filter(Boolean);
}
