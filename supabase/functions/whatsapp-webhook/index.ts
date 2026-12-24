import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { recordDeliveredMessageBilling } from "../_shared/whatsapp-marketing-billing.ts";
import { verifyWebhookSignature } from "../_shared/meta-whatsapp.ts";
import { encryptPhoneE164 } from "../_shared/pii-crypto.ts";
import { normalizePhoneE164 } from "../_shared/merchant-store-auth.ts";
import { cancelPendingForProfile } from "../_shared/whatsapp-enqueue-utility.ts";
import { isProductionRuntime } from "../_shared/security-env.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const META_APP_SECRET = Deno.env.get("META_APP_SECRET") || Deno.env.get("WHATSAPP_APP_SECRET") || "";
const VERIFY_TOKEN = (Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN") || "").trim();
const REENGAGEMENT_HASH_SECRET = (
  Deno.env.get("OMAFIT_EDGE_SECRET") ||
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  "omafit-reengagement-secret-dev"
).trim();

const OPT_OUT_KEYWORDS = new Set(["STOP", "SAIR", "CANCELAR", "PARAR", "UNSUBSCRIBE", "REMOVER"]);

function sanitizeDeliveryPayload(st: Record<string, unknown>): Record<string, unknown> {
  return {
    id: st.id ?? null,
    status: st.status ?? null,
    timestamp: st.timestamp ?? null,
    recipient_id: st.recipient_id ?? null,
    errors: st.errors ?? null,
  };
}

function formatWhatsappStatusError(st: Record<string, unknown>): string | null {
  const errors = st.errors as Array<{ title?: string; message?: string; code?: number }> | undefined;
  if (!errors?.length) return null;
  return errors
    .map((entry) => entry.title || entry.message || (entry.code != null ? `code_${entry.code}` : "failed"))
    .join("; ");
}

async function hashContactValue(normalizedValue: string): Promise<string> {
  const clean = String(normalizedValue || "").trim().toLowerCase();
  if (!clean) return "";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(REENGAGEMENT_HASH_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(clean));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function recordReengagementOptOut(
  supabase: ReturnType<typeof createClient>,
  rawFrom: string,
  phoneNumberId?: string | null,
): Promise<boolean> {
  const normalized = normalizePhoneE164(rawFrom.startsWith("+") ? rawFrom : `+${rawFrom}`);
  if (!normalized) return false;

  const phoneHash = await hashContactValue(normalized);
  if (!phoneHash) return false;

  let shopDomain: string | null = null;
  if (phoneNumberId) {
    const { data: conn } = await supabase
      .from("shop_whatsapp_connections")
      .select("shop_domain, store_key")
      .eq("phone_number_id", phoneNumberId)
      .limit(1)
      .maybeSingle();
    if (conn) {
      shopDomain = String(conn.shop_domain || conn.store_key || "").trim().toLowerCase() || null;
    }
  }

  const scope = shopDomain ? "shop" : "global";

  // Avoid duplicate opt-out rows for the same phone + scope + shop
  let existsQuery = supabase
    .from("reengagement_unsubscribes")
    .select("id")
    .eq("contact_phone_hash", phoneHash)
    .eq("channel", "whatsapp")
    .eq("scope", scope)
    .limit(1);
  if (shopDomain) {
    existsQuery = existsQuery.eq("shop_domain", shopDomain);
  } else {
    existsQuery = existsQuery.is("shop_domain", null);
  }
  const { data: existing } = await existsQuery.maybeSingle();
  if (existing?.id) return true;

  const { error } = await supabase.from("reengagement_unsubscribes").insert({
    shopper_id: null,
    contact_email_hash: null,
    contact_phone_hash: phoneHash,
    channel: "whatsapp",
    scope,
    shop_domain: shopDomain,
    source: "whatsapp_reply",
  });
  if (error) {
    console.error("[whatsapp-webhook] reengagement_unsubscribes insert failed", error);
    return false;
  }
  return true;
}

async function updateReengagementSendStatus(
  supabase: ReturnType<typeof createClient>,
  wamid: string,
  status: string,
  st: Record<string, unknown>,
): Promise<void> {
  if (status !== "delivered" && status !== "read" && status !== "failed") return;
  const patch: Record<string, unknown> = { status };
  if (status === "failed") {
    const reason = formatWhatsappStatusError(st);
    if (reason) patch.error_detail = reason.slice(0, 300);
  }
  const { error } = await supabase
    .from("reengagement_sends")
    .update(patch)
    .eq("provider_message_id", wamid)
    .eq("channel", "whatsapp");
  if (error) {
    console.error("[whatsapp-webhook] reengagement_sends update failed", error);
  }
}

async function revokeMarketingByPhone(
  supabase: ReturnType<typeof createClient>,
  rawFrom: string,
): Promise<number> {
  const normalized = normalizePhoneE164(rawFrom.startsWith("+") ? rawFrom : `+${rawFrom}`);
  if (!normalized) return 0;

  const encrypted = await encryptPhoneE164(normalized);
  let query = supabase
    .from("shopper_shop_profiles")
    .select("id, shop_domain")
    .is("marketing_whatsapp_revoked_at", null)
    .not("marketing_whatsapp_consent_at", "is", null);

  if (encrypted) {
    query = query.or(`phone_e164.eq.${encrypted},phone_e164.eq.${normalized}`);
  } else {
    query = query.eq("phone_e164", normalized);
  }

  const { data: profiles } = await query.limit(20);
  if (!profiles?.length) return 0;

  const now = new Date().toISOString();
  let count = 0;
  for (const profile of profiles) {
    await supabase
      .from("shopper_shop_profiles")
      .update({ marketing_whatsapp_revoked_at: now, updated_at: now })
      .eq("id", profile.id);
    await cancelPendingForProfile(supabase, profile.id, profile.shop_domain);
    await supabase.from("shopper_profile_events").insert({
      shop_domain: profile.shop_domain,
      device_id: "whatsapp-stop",
      event: "marketing_whatsapp_revoked",
    });
    count++;
  }
  return count;
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);

  if (req.method === "GET") {
    if (isProductionRuntime() && !VERIFY_TOKEN) {
      return new Response("Webhook verify token not configured", { status: 503 });
    }
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    const expectedToken = VERIFY_TOKEN || "omafit_whatsapp_verify";
    if (mode === "subscribe" && token === expectedToken && challenge) {
      return new Response(challenge, { status: 200 });
    }
    return new Response("Forbidden", { status: 403 });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  if (isProductionRuntime() && !META_APP_SECRET) {
    return new Response("META_APP_SECRET is required", { status: 503 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get("X-Hub-Signature-256");

  if (META_APP_SECRET) {
    const valid = await verifyWebhookSignature(rawBody, signature, META_APP_SECRET);
    if (!valid) return new Response("Invalid signature", { status: 403 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }

  let optOutCount = 0;

  const entries = payload.entry as Array<Record<string, unknown>> | undefined;
  for (const entry of entries || []) {
    const changes = entry.changes as Array<Record<string, unknown>> | undefined;
    for (const change of changes || []) {
      const value = change.value as Record<string, unknown> | undefined;
      const metadata = value?.metadata as { phone_number_id?: string } | undefined;
      const phoneNumberId = metadata?.phone_number_id ? String(metadata.phone_number_id).trim() : null;

      const messages = value?.messages as Array<Record<string, unknown>> | undefined;
      for (const msg of messages || []) {
        const from = String(msg.from || "");
        const textBody = String((msg.text as { body?: string } | undefined)?.body || "").trim().toUpperCase();
        if (from && OPT_OUT_KEYWORDS.has(textBody)) {
          optOutCount += await revokeMarketingByPhone(supabase, from);
          const recorded = await recordReengagementOptOut(supabase, from, phoneNumberId);
          if (recorded) optOutCount += 1;
        }
      }

      const statuses = value?.statuses as Array<Record<string, unknown>> | undefined;
      for (const st of statuses || []) {
        const wamid = String(st.id || "");
        const status = String(st.status || "");
        if (!wamid) continue;

        // Always update sales-recovery sends matching this wamid
        await updateReengagementSendStatus(supabase, wamid, status, st);

        const { data: recipient } = await supabase
          .from("whatsapp_campaign_recipients")
          .select("id, campaign_id, status, store_platform, store_key")
          .eq("wamid", wamid)
          .maybeSingle();

        if (!recipient) continue;

        const now = new Date().toISOString();
        const update: Record<string, unknown> = { updated_at: now };
        if (status === "delivered") update.status = "delivered";
        else if (status === "read") update.status = "read";
        else if (status === "failed") {
          update.status = "failed";
          const reason = formatWhatsappStatusError(st);
          if (reason) update.error_reason = reason;
        }

        await supabase.from("whatsapp_campaign_recipients").update(update).eq("id", recipient.id);

        const deliveryPatch: Record<string, unknown> = {
          status,
          raw_payload: sanitizeDeliveryPayload(st),
        };
        if (status === "delivered") deliveryPatch.delivered_at = now;
        if (status === "read") deliveryPatch.read_at = now;
        if (status === "failed") deliveryPatch.failed_at = now;

        await supabase.from("whatsapp_message_deliveries").update(deliveryPatch).eq("wamid", wamid);

        if (status === "delivered" && recipient.campaign_id) {
          try {
            await recordDeliveredMessageBilling({
              supabase,
              recipientId: String(recipient.id),
              storePlatform: String(recipient.store_platform),
              storeKey: String(recipient.store_key),
              wamid,
            });
          } catch (billingErr) {
            console.error("[whatsapp-webhook] billing event failed", billingErr);
          }
        }

        if (recipient.campaign_id) {
          const { data: rows } = await supabase
            .from("whatsapp_campaign_recipients")
            .select("status")
            .eq("campaign_id", recipient.campaign_id);
          const stats = { pending: 0, sent: 0, delivered: 0, read: 0, failed: 0 };
          for (const r of rows || []) {
            const s = String(r.status);
            if (s in stats) (stats as Record<string, number>)[s]++;
          }
          await supabase
            .from("whatsapp_campaigns")
            .update({ stats, updated_at: now })
            .eq("id", recipient.campaign_id);
        }
      }
    }
  }

  return new Response(JSON.stringify({ success: true, opt_out_processed: optOutCount }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
