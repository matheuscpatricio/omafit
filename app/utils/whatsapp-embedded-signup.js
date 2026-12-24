/**
 * Helpers for Meta WhatsApp Business Embedded Signup, connection status normalization,
 * recovery template preview, and delivery status badges.
 */

export const DEFAULT_RECOVERY_TEMPLATE_NAME = "omafit_tryon_recovery_v1";
export const META_GRAPH_SDK_VERSION = "v21.0";
export const FACEBOOK_SDK_URL = "https://connect.facebook.net/en_US/sdk.js";

/**
 * Normalizes the WhatsApp connection payload returned by whatsapp-admin
 * (supports both camelCase from the new contract and legacy snake_case).
 *
 * @param {Record<string, any> | null | undefined} raw
 */
export function normalizeWhatsappConnectionStatus(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const metaAppId = String(src.metaAppId ?? src.meta_app_id ?? "").trim() || null;
  const metaConfigId = String(src.metaConfigId ?? src.meta_config_id ?? "").trim() || null;
  const rawTemplateStatus = String(src.templateStatus ?? src.template_status ?? "")
    .trim()
    .toLowerCase();

  let templateStatus = "not_created";
  if (rawTemplateStatus === "approved") templateStatus = "approved";
  else if (rawTemplateStatus === "pending" || rawTemplateStatus === "in_review") templateStatus = "pending";
  else if (rawTemplateStatus === "rejected" || rawTemplateStatus === "paused" || rawTemplateStatus === "disabled") {
    templateStatus = "rejected";
  }

  const embeddedSignupReady = Boolean(
    src.embeddedSignupReady ?? src.embedded_signup_ready ?? (metaAppId && metaConfigId),
  );

  return {
    connected: Boolean(src.connected),
    displayPhone: String(src.displayPhone ?? src.display_phone ?? "").trim() || null,
    wabaId: String(src.wabaId ?? src.waba_id ?? "").trim() || null,
    templateStatus,
    embeddedSignupReady,
    metaAppId,
    metaConfigId,
  };
}

/**
 * Returns whether Meta Cloud API automatic/1-click sending is ready for sales recovery.
 *
 * @param {ReturnType<typeof normalizeWhatsappConnectionStatus>} status
 * @returns {"meta" | "manual"}
 */
export function getWhatsappRecoveryMode(status) {
  if (status?.connected && status?.templateStatus === "approved") {
    return "meta";
  }
  return "manual";
}

/**
 * Normalizes a Meta/reengagement delivery status into a UI badge descriptor.
 *
 * @param {string | null | undefined} status
 * @returns {{ key: "sent" | "delivered" | "read" | "failed", tone: "info" | "success" | "critical" } | null}
 */
export function normalizeDeliveryStatus(status) {
  const s = String(status || "").trim().toLowerCase();
  if (s === "sent" || s === "queued" || s === "accepted") return { key: "sent", tone: "info" };
  if (s === "delivered") return { key: "delivered", tone: "success" };
  if (s === "read") return { key: "read", tone: "success" };
  if (s === "failed" || s === "undelivered" || s === "error") return { key: "failed", tone: "critical" };
  return null;
}

/**
 * Parses a Meta Embedded Signup window `message` event payload for waba_id / phone_number_id.
 *
 * @param {string} origin
 * @param {unknown} data
 * @returns {{ waba_id: string | null, phone_number_id: string | null } | null}
 */
export function extractEmbeddedSignupSessionInfo(origin, data) {
  if (!origin || !/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/i.test(origin)) {
    return null;
  }
  let parsed = data;
  if (typeof data === "string") {
    try {
      parsed = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || parsed.type !== "WA_EMBEDDED_SIGNUP") {
    return null;
  }
  if (parsed.event !== "FINISH" && parsed.event !== "FINISH_ONLY_WABA") {
    return null;
  }
  const info = parsed.data && typeof parsed.data === "object" ? parsed.data : {};
  return {
    waba_id: String(info.waba_id || "").trim() || null,
    phone_number_id: String(info.phone_number_id || "").trim() || null,
  };
}

/**
 * Loads the Meta Facebook JS SDK (if not already present) and opens Embedded Signup.
 * Browser-only helper.
 *
 * @param {{ metaAppId: string, metaConfigId: string }} params
 * @returns {Promise<{ code: string, waba_id: string | null, phone_number_id: string | null }>}
 */
export function launchMetaEmbeddedSignup({ metaAppId, metaConfigId }) {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("browser_only"));
  }
  if (!metaAppId || !metaConfigId) {
    return Promise.reject(new Error("embedded_signup_not_configured"));
  }

  const ensureSdk = () =>
    new Promise((resolve, reject) => {
      if (window.FB && typeof window.FB.login === "function") {
        window.FB.init({
          appId: metaAppId,
          autoLogAppEvents: true,
          xfbml: false,
          version: META_GRAPH_SDK_VERSION,
        });
        resolve(window.FB);
        return;
      }

      const prevInit = window.fbAsyncInit;
      window.fbAsyncInit = () => {
        if (typeof prevInit === "function") prevInit();
        window.FB.init({
          appId: metaAppId,
          autoLogAppEvents: true,
          xfbml: false,
          version: META_GRAPH_SDK_VERSION,
        });
        resolve(window.FB);
      };

      const existingScript = document.getElementById("facebook-jssdk");
      if (existingScript) {
        existingScript.addEventListener("error", () => reject(new Error("fb_sdk_load_failed")), { once: true });
        return;
      }

      const script = document.createElement("script");
      script.id = "facebook-jssdk";
      script.async = true;
      script.defer = true;
      script.crossOrigin = "anonymous";
      script.src = FACEBOOK_SDK_URL;
      script.onerror = () => reject(new Error("fb_sdk_load_failed"));
      document.head.appendChild(script);
    });

  return ensureSdk().then(
    (FB) =>
      new Promise((resolve, reject) => {
        let sessionInfo = { waba_id: null, phone_number_id: null };

        const onMessage = (event) => {
          const info = extractEmbeddedSignupSessionInfo(event.origin, event.data);
          if (info) {
            sessionInfo = info;
          }
        };

        window.addEventListener("message", onMessage);

        FB.login(
          (response) => {
            window.removeEventListener("message", onMessage);
            const code = response?.authResponse?.code;
            if (!code) {
              reject(new Error("embedded_signup_cancelled"));
              return;
            }
            resolve({
              code: String(code),
              waba_id: sessionInfo.waba_id,
              phone_number_id: sessionInfo.phone_number_id,
            });
          },
          {
            config_id: metaConfigId,
            response_type: "code",
            override_default_response_type: true,
            extras: {
              setup: {},
              featureType: "",
              sessionInfoVersion: "3",
            },
          },
        );
      }),
  );
}
