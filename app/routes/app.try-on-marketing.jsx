export { headers } from "../security-headers.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link as RouterLink, useFetcher, useLoaderData, useRevalidator, useSearchParams } from "react-router-dom";
import { redirect } from "react-router";
import { Buffer } from "node:buffer";
import process from "node:process";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  TextField,
  Button,
  Banner,
  Checkbox,
  DataTable,
  Badge,
  Link,
  Tabs,
  Select,
  Modal,
  Divider,
} from "@shopify/polaris";
import { authenticate } from "../shopify.server";
import { ensureShopHasActiveBilling } from "../billing-access.server";
import { useAppI18n } from "../contexts/AppI18n";
import { shopHasWhatsappMarketingAccess } from "../shop-whatsapp-marketing-access.server.js";
import {
  getKlaviyoAdminState,
  saveKlaviyoSettings,
  testStoredOrNewKlaviyo,
} from "../shop-klaviyo.server.js";
import {
  getReengagementAdminState,
  saveReengagementSettings,
  sendManualReengagement,
} from "../reengagement.server.js";
import { renderReengagementTemplate } from "../reengagement-utils.js";
import { WhatsappBusinessConnectionCard } from "../components/WhatsappBusinessConnectionCard.jsx";
import {
  getWhatsappRecoveryMode,
  normalizeDeliveryStatus,
  normalizeWhatsappConnectionStatus,
} from "../utils/whatsapp-embedded-signup.js";

const KLAVIYO_KEYS_URL = "https://www.klaviyo.com/settings/account/api-keys";
const TAB_KEYS = ["email", "whatsapp", "settings", "integrations"];

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const check = await ensureShopHasActiveBilling(admin, session.shop);
  if (!check.active) {
    const url = new URL(request.url);
    const hostFromQuery = url.searchParams.get("host") || "";
    const embeddedFromQuery = url.searchParams.get("embedded") || "";
    const shopHandle = String(session.shop || "").replace(/\.myshopify\.com$/i, "");
    const derivedHost = shopHandle
      ? Buffer.from(`admin.shopify.com/store/${shopHandle}`, "utf8").toString("base64")
      : "";
    const qs = new URLSearchParams();
    if (session.shop) qs.set("shop", session.shop);
    if (hostFromQuery || derivedHost) qs.set("host", hostFromQuery || derivedHost);
    if (embeddedFromQuery) qs.set("embedded", embeddedFromQuery);
    return redirect(`/app/billing?${qs.toString()}`);
  }

  const hasAccess = await shopHasWhatsappMarketingAccess(session.shop);
  if (!hasAccess) {
    return {
      hasAccess: false,
      shopDomain: session.shop,
      schemaMissing: false,
      serviceMissing: false,
      loadFailed: false,
      settings: null,
      leads: [],
      leadsLimited: false,
      reengagement: null,
      periodDays: "30",
      statusFilter: "all",
    };
  }

  const url = new URL(request.url);
  const periodDays = url.searchParams.get("period") || "30";
  const statusFilter = url.searchParams.get("status") || "all";

  const [klaviyoState, reengagement] = await Promise.all([
    getKlaviyoAdminState(session.shop),
    getReengagementAdminState(session.shop, {
      periodDays: periodDays === "all" ? "all" : Number(periodDays) || 30,
      status: statusFilter,
    }),
  ]);

  return {
    hasAccess: true,
    shopDomain: session.shop,
    ...klaviyoState,
    reengagement,
    periodDays,
    statusFilter,
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  let intent = "save";

  try {
    const hasAccess = await shopHasWhatsappMarketingAccess(session.shop);
    if (!hasAccess) return { ok: false, error: "plan" };

    const form = await request.formData();
    intent = String(form.get("intent") || "save");
    if (intent === "save_reengagement") {
      const abandonmentWindowMinutes = Number(form.get("abandonmentWindowMinutes") || 60);
      const result = await saveReengagementSettings(session.shop, {
        enabled: String(form.get("reengagementEnabled") || "") === "1",
        abandonmentWindowMinutes,
        abandonmentWindowHours: Math.max(1, Math.round(abandonmentWindowMinutes / 60)),
        couponCode: String(form.get("couponCode") || ""),
        emailSubject: String(form.get("emailSubject") || ""),
        emailMessage: String(form.get("emailMessage") || ""),
        whatsappMessage: String(form.get("whatsappMessage") || ""),
        maxPer7d: Number(form.get("maxPer7d") || 1),
        maxPer30d: Number(form.get("maxPer30d") || 3),
        whatsappAutoEnabled: String(form.get("whatsappAutoEnabled") || "") === "1",
        captureEmailEnabled: form.has("captureEmailEnabled")
          ? String(form.get("captureEmailEnabled")) === "1"
          : true,
        captureWhatsappEnabled: form.has("captureWhatsappEnabled")
          ? String(form.get("captureWhatsappEnabled")) === "1"
          : true,
      });
      return { ok: Boolean(result.ok), error: result.error || null, detail: result.detail || "", intent };
    }

    if (intent === "send_manual") {
      const appUrl = String(process.env.SHOPIFY_APP_URL || new URL(request.url).origin || "").replace(/\/$/, "");
      const result = await sendManualReengagement({
        shopDomain: session.shop,
        abandonedTryonId: String(form.get("abandonedTryonId") || ""),
        channel: String(form.get("channel") || "email"),
        deliveryMode: String(form.get("deliveryMode") || "manual"),
        subject: String(form.get("subject") || ""),
        message: String(form.get("message") || ""),
        couponCode: String(form.get("couponCode") || ""),
        confirmResend: String(form.get("confirmResend") || "") === "1",
        sentBy: session.onlineAccessInfo?.associated_user?.email || session.shop || "merchant",
        appUrl,
      });
      return {
        ok: Boolean(result.ok),
        error: result.error || null,
        detail: result.detail || "",
        intent,
        channel: result.channel || String(form.get("channel") || "email"),
        deliveryMode: result.deliveryMode || String(form.get("deliveryMode") || "manual"),
        waUrl: result.waUrl || "",
      };
    }

    const apiKey = String(form.get("apiKey") || "");
    const listId = String(form.get("listId") || "");
    const enabled = String(form.get("enabled") || "") === "1";

    if (intent === "test") {
      const result = await testStoredOrNewKlaviyo(session.shop, { apiKey, listId });
      return { ok: Boolean(result.ok), error: result.error || null, intent, accountName: result.accountName || "" };
    }
    const result = await saveKlaviyoSettings(session.shop, { apiKey, listId, enabled });
    return {
      ok: Boolean(result.ok),
      error: result.error || null,
      intent: "save",
      accountName: result.accountName || "",
      enabled: result.enabled,
    };
  } catch (error) {
    return { ok: false, error: error?.code || "save_failed", intent };
  }
};

function statusBadge(status, t) {
  if (status === "synced") return <Badge tone="success">{t("tryOnMarketing.statusSynced")}</Badge>;
  if (status === "error") return <Badge tone="critical">{t("tryOnMarketing.statusError")}</Badge>;
  return <Badge>{t("tryOnMarketing.statusStored")}</Badge>;
}

function deliveryStatusBadge(status, t) {
  const meta = normalizeDeliveryStatus(status);
  if (!meta) return null;
  const labelMap = {
    sent: t("tryOnMarketing.reengagement.deliveryStatusSent"),
    delivered: t("tryOnMarketing.reengagement.deliveryStatusDelivered"),
    read: t("tryOnMarketing.reengagement.deliveryStatusRead"),
    failed: t("tryOnMarketing.reengagement.deliveryStatusFailed"),
  };
  return <Badge tone={meta.tone}>{labelMap[meta.key]}</Badge>;
}

function abandonmentStatusBadge(status, t) {
  if (status === "recovered") {
    return <Badge tone="success">{t("tryOnMarketing.reengagement.statusRecovered")}</Badge>;
  }
  if (status === "unsubscribed") {
    return <Badge tone="critical">{t("tryOnMarketing.reengagement.statusUnsubscribed")}</Badge>;
  }
  return <Badge tone="attention">{t("tryOnMarketing.reengagement.statusAbandoned")}</Badge>;
}

function blockReasonLabel(reason, t) {
  if (!reason) return "";
  const map = {
    no_opt_in: t("tryOnMarketing.reengagement.reasonNoOptIn"),
    unsubscribed: t("tryOnMarketing.reengagement.reasonUnsubscribed"),
    recovered: t("tryOnMarketing.reengagement.reasonRecovered"),
    frequency_limit_7d: t("tryOnMarketing.reengagement.reasonFreq7d"),
    frequency_limit_30d: t("tryOnMarketing.reengagement.reasonFreq30d"),
    missing_contact: t("tryOnMarketing.reengagement.reasonMissingContact"),
  };
  return map[reason] || "";
}

function formatDateTime(iso, locale) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TryOnMarketingPage() {
  const data = useLoaderData();
  const fetcher = useFetcher();
  const revalidator = useRevalidator();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t, locale } = useAppI18n();

  const tabParam = searchParams.get("tab") || "email";
  const initialTab = Math.max(0, TAB_KEYS.indexOf(tabParam));
  const [selectedTab, setSelectedTab] = useState(initialTab);

  // Klaviyo state
  const settings = data.settings;
  const [apiKey, setApiKey] = useState("");
  const [listId, setListId] = useState(settings?.listId || "");
  const [enabled, setEnabled] = useState(settings ? settings.enabled : true);

  // Reengagement settings state
  const reeng = data.reengagement;
  const reengSettings = reeng?.settings || {};
  const [reengEnabled, setReengEnabled] = useState(Boolean(reengSettings.enabled));
  const initialWindowMinutes = Number(
    reengSettings.abandonmentWindowMinutes ??
      reengSettings.abandonment_window_minutes ??
      (reengSettings.abandonmentWindowHours ? Number(reengSettings.abandonmentWindowHours) * 60 : 60),
  );
  const [windowMinutes, setWindowMinutes] = useState(String(Number.isFinite(initialWindowMinutes) && initialWindowMinutes > 0 ? initialWindowMinutes : 60));
  const [couponCode, setCouponCode] = useState(reengSettings.couponCode || "");
  const [emailSubject, setEmailSubject] = useState(reengSettings.emailSubject || "");
  const [emailMessage, setEmailMessage] = useState(reengSettings.emailMessage || "");
  const [whatsappMessage, setWhatsappMessage] = useState(reengSettings.whatsappMessage || "");
  const [maxPer7d, setMaxPer7d] = useState(String(reengSettings.maxPer7d || 1));
  const [maxPer30d, setMaxPer30d] = useState(String(reengSettings.maxPer30d || 3));
  const [whatsappAutoEnabled, setWhatsappAutoEnabled] = useState(
    Boolean(reengSettings.whatsappAutoEnabled ?? reengSettings.whatsapp_auto_enabled),
  );
  const [captureEmailEnabled, setCaptureEmailEnabled] = useState(
    (reengSettings.captureEmailEnabled ?? reengSettings.capture_email_enabled) !== false,
  );
  const [captureWhatsappEnabled, setCaptureWhatsappEnabled] = useState(
    (reengSettings.captureWhatsappEnabled ?? reengSettings.capture_whatsapp_enabled) !== false,
  );

  // WhatsApp Business Cloud API connection state
  const [waStatus, setWaStatus] = useState(() => normalizeWhatsappConnectionStatus(null));
  const [waLoading, setWaLoading] = useState(true);

  const refreshWaStatus = useCallback(async () => {
    setWaLoading(true);
    try {
      const res = await fetch("/api/whatsapp-admin/connection", { credentials: "same-origin" });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        setWaStatus(normalizeWhatsappConnectionStatus(json));
      }
    } catch {
      // Keep manual wa.me fallback available even if whatsapp-admin is unreachable
    } finally {
      setWaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (data.hasAccess) {
      refreshWaStatus();
    }
  }, [data.hasAccess, refreshWaStatus]);

  useEffect(() => {
    const s = data.reengagement?.settings;
    if (!s) return;
    setReengEnabled(Boolean(s.enabled));
    const mins = Number(
      s.abandonmentWindowMinutes ??
        s.abandonment_window_minutes ??
        (s.abandonmentWindowHours ? Number(s.abandonmentWindowHours) * 60 : 60),
    );
    setWindowMinutes(String(Number.isFinite(mins) && mins > 0 ? mins : 60));
    setCouponCode(s.couponCode || "");
    setEmailSubject(s.emailSubject || "");
    setEmailMessage(s.emailMessage || "");
    setWhatsappMessage(s.whatsappMessage || "");
    setMaxPer7d(String(s.maxPer7d || 1));
    setMaxPer30d(String(s.maxPer30d || 3));
    setWhatsappAutoEnabled(Boolean(s.whatsappAutoEnabled ?? s.whatsapp_auto_enabled));
    setCaptureEmailEnabled((s.captureEmailEnabled ?? s.capture_email_enabled) !== false);
    setCaptureWhatsappEnabled((s.captureWhatsappEnabled ?? s.capture_whatsapp_enabled) !== false);
  }, [data.reengagement?.settings]);

  const waRecoveryMode = getWhatsappRecoveryMode(waStatus);
  const metaApiReady = waRecoveryMode === "meta";

  // Send preview modal state
  const [modalItem, setModalItem] = useState(null);
  const [modalChannel, setModalChannel] = useState("email");
  const [modalDeliveryMode, setModalDeliveryMode] = useState("manual");
  const [modalSubject, setModalSubject] = useState("");
  const [modalCoupon, setModalCoupon] = useState("");
  const [modalMessage, setModalMessage] = useState("");
  const [confirmResend, setConfirmResend] = useState(false);

  const handledResult = useRef(null);

  useEffect(() => {
    const res = fetcher.data;
    if (!res || handledResult.current === res) return;
    handledResult.current = res;

    if (res.ok && res.intent === "save") {
      setApiKey("");
      revalidator.revalidate();
    } else if (res.ok && res.intent === "save_reengagement") {
      revalidator.revalidate();
    } else if (res.ok && res.intent === "send_manual") {
      if (
        res.channel === "whatsapp" &&
        res.deliveryMode !== "meta" &&
        res.waUrl &&
        typeof window !== "undefined"
      ) {
        window.open(res.waUrl, "_blank", "noopener,noreferrer");
      }
      setModalItem(null);
      setConfirmResend(false);
      revalidator.revalidate();
    }
  }, [fetcher.data, revalidator]);

  if (!data.hasAccess) {
    return (
      <Page title={t("tryOnMarketing.reengagement.pageTitle")}>
        <Layout>
          <Layout.Section>
            <Banner tone="warning">
              <p>
                {t("tryOnMarketing.pilotLocked")}{" "}
                <RouterLink to={`/app/billing${searchParams.toString() ? `?${searchParams.toString()}` : ""}`}>
                  {t("tryOnMarketing.viewPlans")}
                </RouterLink>
              </p>
            </Banner>
          </Layout.Section>
        </Layout>
      </Page>
    );
  }

  const result = fetcher.data;
  const busy = fetcher.state !== "idle";
  const activeTabKey = TAB_KEYS[selectedTab] || "email";
  const isContactTab = activeTabKey === "email" || activeTabKey === "whatsapp";

  function handleTabChange(idx) {
    setSelectedTab(idx);
    const next = new URLSearchParams(searchParams);
    next.set("tab", TAB_KEYS[idx] || "email");
    setSearchParams(next, { replace: true });
  }

  function handleFilterChange(key, value) {
    const next = new URLSearchParams(searchParams);
    next.set(key, value);
    setSearchParams(next, { replace: true });
  }

  function submitKlaviyo(intent) {
    const form = new FormData();
    form.set("intent", intent);
    form.set("apiKey", apiKey);
    form.set("listId", listId);
    form.set("enabled", enabled ? "1" : "0");
    fetcher.submit(form, { method: "post" });
  }

  function submitReengagementSettings(overrides = {}) {
    const isPlainOverride =
      overrides &&
      typeof overrides === "object" &&
      !("nativeEvent" in overrides) &&
      !("currentTarget" in overrides);
    const resolved =
      typeof overrides === "boolean"
        ? { whatsappAutoEnabled: overrides }
        : isPlainOverride
          ? overrides
          : {};
    const nextWhatsappAuto = resolved.whatsappAutoEnabled ?? whatsappAutoEnabled;
    const nextEnabled =
      resolved.enabled !== undefined
        ? Boolean(resolved.enabled)
        : nextWhatsappAuto
          ? true
          : reengEnabled;
    if (nextEnabled !== reengEnabled) {
      setReengEnabled(nextEnabled);
    }
    const nextCaptureEmail = resolved.captureEmailEnabled ?? captureEmailEnabled;
    const nextCaptureWhatsapp = resolved.captureWhatsappEnabled ?? captureWhatsappEnabled;
    const form = new FormData();
    form.set("intent", "save_reengagement");
    form.set("reengagementEnabled", nextEnabled ? "1" : "0");
    form.set("abandonmentWindowMinutes", windowMinutes);
    form.set("abandonmentWindowHours", String(Math.max(1, Math.round(Number(windowMinutes || 60) / 60))));
    form.set("couponCode", couponCode);
    form.set("emailSubject", emailSubject);
    form.set("emailMessage", emailMessage);
    form.set("whatsappMessage", whatsappMessage);
    form.set("maxPer7d", maxPer7d);
    form.set("maxPer30d", maxPer30d);
    form.set("whatsappAutoEnabled", nextWhatsappAuto ? "1" : "0");
    form.set("captureEmailEnabled", nextCaptureEmail ? "1" : "0");
    form.set("captureWhatsappEnabled", nextCaptureWhatsapp ? "1" : "0");
    fetcher.submit(form, { method: "post" });
  }

  function openPreviewModal(item, channel, preferredDeliveryMode = "manual") {
    const vars = {
      product: item.productTitle,
      size: item.recommendedSize !== "—" ? item.recommendedSize : "",
      coupon: couponCode,
      shop: data.shopDomain,
    };
    const rawTpl = channel === "whatsapp" ? whatsappMessage : emailMessage;
    const effectiveMode =
      channel === "whatsapp" && preferredDeliveryMode === "meta" && metaApiReady ? "meta" : "manual";
    setModalItem(item);
    setModalChannel(channel);
    setModalDeliveryMode(effectiveMode);
    setModalCoupon(couponCode);
    setModalSubject(renderReengagementTemplate(emailSubject, vars));
    setModalMessage(renderReengagementTemplate(rawTpl, vars));
    setConfirmResend(false);
  }

  function submitManualSend() {
    if (!modalItem) return;
    const form = new FormData();
    form.set("intent", "send_manual");
    form.set("abandonedTryonId", modalItem.id);
    form.set("channel", modalChannel);
    form.set("deliveryMode", modalChannel === "whatsapp" ? modalDeliveryMode : "manual");
    form.set("subject", modalSubject);
    form.set("couponCode", modalCoupon);
    form.set("message", modalMessage);
    form.set("confirmResend", confirmResend ? "1" : "0");
    fetcher.submit(form, { method: "post" });
  }

  const tabs = [
    {
      id: "email-tab",
      content: `${t("tryOnMarketing.reengagement.tabEmail")} (${reeng?.counts?.email ?? 0})`,
      panelID: "email-panel",
    },
    {
      id: "whatsapp-tab",
      content: `${t("tryOnMarketing.reengagement.tabWhatsapp")} (${reeng?.counts?.whatsapp ?? 0})`,
      panelID: "whatsapp-panel",
    },
    {
      id: "settings-tab",
      content: t("tryOnMarketing.reengagement.tabSettings"),
      panelID: "settings-panel",
    },
    {
      id: "integrations-tab",
      content: t("tryOnMarketing.reengagement.tabIntegrations"),
      panelID: "integrations-panel",
    },
  ];

  const items = activeTabKey === "whatsapp" ? reeng?.whatsappItems || [] : reeng?.emailItems || [];

  const abandonedRows = items.map((item) => {
    const extraCount = item.sessionCount > 1 ? ` (+${item.sessionCount - 1})` : "";
    const productLink =
      item.productUrl && /^https?:\/\//i.test(item.productUrl) ? (
        <Link url={item.productUrl} target="_blank">
          {item.productTitle}
        </Link>
      ) : (
        item.productTitle
      );

    const productSizeCell = (
      <BlockStack gap="050">
        <Text as="span" variant="bodyMd">
          {productLink}
          {extraCount ? (
            <Text as="span" variant="bodySm" tone="subdued">
              {extraCount}
            </Text>
          ) : null}
        </Text>
        {item.recommendedSize && item.recommendedSize !== "—" ? (
          <Text as="span" variant="bodySm" tone="subdued">
            {t("tryOnMarketing.reengagement.sizeShort", { size: item.recommendedSize })}
          </Text>
        ) : null}
      </BlockStack>
    );

    const deliveryBadge =
      activeTabKey === "whatsapp"
        ? deliveryStatusBadge(item.deliveryStatus || item.lastDeliveryStatus || item.whatsappStatus, t)
        : null;

    const statusCell = (
      <BlockStack gap="050">
        <InlineStack gap="100" wrap>
          {abandonmentStatusBadge(item.status, t)}
          {deliveryBadge}
        </InlineStack>
        {item.lastSentAt ? (
          <Text as="span" variant="bodySm" tone="subdued">
            {t("tryOnMarketing.reengagement.sentAt", { when: formatDateTime(item.lastSentAt, locale) })}
          </Text>
        ) : null}
      </BlockStack>
    );

    const canOpenSend = item.eligible || item.canResendWithConfirm;
    const disabledReason = !canOpenSend ? blockReasonLabel(item.blockReason, t) : "";

    const actionCell = canOpenSend ? (
      activeTabKey === "whatsapp" && metaApiReady ? (
        <InlineStack gap="150" wrap>
          <Button
            size="slim"
            variant={item.lastSentAt ? "secondary" : "primary"}
            onClick={() => openPreviewModal(item, "whatsapp", "meta")}
          >
            {t("tryOnMarketing.reengagement.sendMetaApiButton")}
          </Button>
          <Button
            size="slim"
            variant="secondary"
            onClick={() => openPreviewModal(item, "whatsapp", "manual")}
          >
            {t("tryOnMarketing.reengagement.sendManualWaButton")}
          </Button>
        </InlineStack>
      ) : (
        <Button
          size="slim"
          variant={item.lastSentAt ? "secondary" : "primary"}
          onClick={() => openPreviewModal(item, activeTabKey, "manual")}
        >
          {item.lastSentAt
            ? t("tryOnMarketing.reengagement.resendButton")
            : activeTabKey === "whatsapp"
              ? t("tryOnMarketing.reengagement.sendManualWaButton")
              : t("tryOnMarketing.reengagement.sendButton")}
        </Button>
      )
    ) : (
      <BlockStack gap="050">
        <Button size="slim" disabled>
          {t("tryOnMarketing.reengagement.sendButton")}
        </Button>
        {disabledReason ? (
          <Text as="span" variant="bodySm" tone="subdued">
            {disabledReason}
          </Text>
        ) : null}
      </BlockStack>
    );

    return [
      item.contactMasked,
      productSizeCell,
      formatDateTime(item.tryonAt, locale),
      statusCell,
      actionCell,
    ];
  });

  const klaviyoRows = (data.leads || []).map((lead) => {
    const when = lead.created_at ? new Date(lead.created_at) : null;
    const whenLabel = when && !Number.isNaN(when.getTime()) ? when.toLocaleString(locale) : "—";
    const title = lead.product_title || lead.product_handle || "—";
    const product =
      lead.product_url && /^https?:\/\//i.test(lead.product_url) ? (
        <Link url={lead.product_url} target="_blank">
          {title}
        </Link>
      ) : (
        title
      );
    return [lead.email, product, whenLabel, statusBadge(lead.klaviyo_status, t)];
  });

  const needsResendConfirm = Boolean(modalItem?.lastSentAt);
  const canConfirmModalSend = Boolean(modalMessage.trim()) && (!needsResendConfirm || confirmResend);

  const errorBannerText = (() => {
    if (result && !result.ok) {
      if (result.intent === "send_manual") {
        const key = `tryOnMarketing.reengagement.errors.${result.error}`;
        const translated = t(key);
        const detail = result.detail ? ` (${result.detail})` : "";
        return translated !== key ? `${translated}${detail}` : `${t("tryOnMarketing.reengagement.errors.send_failed")}${detail}`;
      }
      const detail = result.detail ? ` (${result.detail})` : "";
      return `${t(`tryOnMarketing.errors.${result.error}`)}${detail}`;
    }
    if (data.serviceMissing || reeng?.serviceMissing) {
      return t("tryOnMarketing.errors.supabase_service_missing");
    }
    return null;
  })();

  return (
    <Page
      title={t("tryOnMarketing.reengagement.pageTitle")}
      subtitle={t("tryOnMarketing.reengagement.pageSubtitle")}
    >
      <Layout>
        {reeng?.schemaMissing ? (
          <Layout.Section>
            <Banner tone="warning">{t("tryOnMarketing.reengagement.schemaMissing")}</Banner>
          </Layout.Section>
        ) : null}

        {errorBannerText ? (
          <Layout.Section>
            <Banner tone="critical">{errorBannerText}</Banner>
          </Layout.Section>
        ) : null}

        {result?.ok && result.intent === "save_reengagement" ? (
          <Layout.Section>
            <Banner tone="success">{t("tryOnMarketing.reengagement.settingsSaved")}</Banner>
          </Layout.Section>
        ) : null}

        {result?.ok && result.intent === "send_manual" ? (
          <Layout.Section>
            <Banner tone="success">
              {result.channel === "whatsapp"
                ? result.deliveryMode === "meta"
                  ? t("tryOnMarketing.reengagement.whatsappMetaSentOk")
                  : t("tryOnMarketing.reengagement.whatsappSentOk")
                : t("tryOnMarketing.reengagement.emailSentOk")}
            </Banner>
          </Layout.Section>
        ) : null}

        {result?.ok && result.intent === "save" ? (
          <Layout.Section>
            <Banner tone="success">
              {result.enabled === false ? t("tryOnMarketing.savedDisabled") : t("tryOnMarketing.saved")}
            </Banner>
          </Layout.Section>
        ) : null}

        {result?.ok && result.intent === "test" ? (
          <Layout.Section>
            <Banner tone="success">
              {t("tryOnMarketing.testOk", {
                account: result.accountName ? ` — ${result.accountName}` : "",
              })}
            </Banner>
          </Layout.Section>
        ) : null}

        <Layout.Section>
          <Card padding="0">
            <Tabs tabs={tabs} selected={selectedTab} onSelect={handleTabChange}>
              <div style={{ padding: "16px" }}>
                {isContactTab ? (
                  <BlockStack gap="400">
                    {activeTabKey === "email" ? (
                      <BlockStack gap="300">
                        <Checkbox
                          label={t("tryOnMarketing.reengagement.captureEmailEnabledLabel")}
                          helpText={t("tryOnMarketing.reengagement.captureEmailEnabledHelp")}
                          checked={captureEmailEnabled}
                          disabled={busy}
                          onChange={(checked) => {
                            setCaptureEmailEnabled(checked);
                            submitReengagementSettings({ captureEmailEnabled: checked });
                          }}
                        />
                        <Divider />
                      </BlockStack>
                    ) : null}
                    {activeTabKey === "whatsapp" ? (
                      <BlockStack gap="300">
                        <Checkbox
                          label={t("tryOnMarketing.reengagement.captureWhatsappEnabledLabel")}
                          helpText={t("tryOnMarketing.reengagement.captureWhatsappEnabledHelp")}
                          checked={captureWhatsappEnabled}
                          disabled={busy}
                          onChange={(checked) => {
                            setCaptureWhatsappEnabled(checked);
                            submitReengagementSettings({ captureWhatsappEnabled: checked });
                          }}
                        />
                        <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
                          <Badge tone={metaApiReady ? "success" : "info"}>
                            {metaApiReady
                              ? t("tryOnMarketing.reengagement.whatsappModeAuto")
                              : t("tryOnMarketing.reengagement.whatsappModeManual")}
                          </Badge>
                          <Checkbox
                            label={t("tryOnMarketing.reengagement.whatsappAutoEnabledLabel")}
                            helpText={
                              metaApiReady
                                ? t("tryOnMarketing.reengagement.whatsappAutoEnabledHelp")
                                : t("tryOnMarketing.reengagement.whatsappAutoRequiresMeta")
                            }
                            checked={whatsappAutoEnabled}
                            disabled={!metaApiReady || busy}
                            onChange={(checked) => {
                              setWhatsappAutoEnabled(checked);
                              submitReengagementSettings({ whatsappAutoEnabled: checked });
                            }}
                          />
                        </InlineStack>
                        <WhatsappBusinessConnectionCard
                          status={waStatus}
                          loading={waLoading}
                          t={t}
                          onStatusRefresh={refreshWaStatus}
                          compact
                        />
                        <Divider />
                      </BlockStack>
                    ) : null}
                    <InlineStack gap="300" align="space-between" blockAlign="end" wrap>
                      <InlineStack gap="300" wrap>
                        <div style={{ minWidth: 150 }}>
                          <Select
                            label={t("tryOnMarketing.reengagement.filterPeriod")}
                            options={[
                              { label: t("tryOnMarketing.reengagement.period7d"), value: "7" },
                              { label: t("tryOnMarketing.reengagement.period30d"), value: "30" },
                              { label: t("tryOnMarketing.reengagement.period90d"), value: "90" },
                              { label: t("tryOnMarketing.reengagement.periodAll"), value: "all" },
                            ]}
                            value={data.periodDays || "30"}
                            onChange={(val) => handleFilterChange("period", val)}
                          />
                        </div>
                        <div style={{ minWidth: 160 }}>
                          <Select
                            label={t("tryOnMarketing.reengagement.filterStatus")}
                            options={[
                              { label: t("tryOnMarketing.reengagement.statusAll"), value: "all" },
                              { label: t("tryOnMarketing.reengagement.statusAbandoned"), value: "abandoned" },
                              { label: t("tryOnMarketing.reengagement.statusRecovered"), value: "recovered" },
                              { label: t("tryOnMarketing.reengagement.statusUnsubscribed"), value: "unsubscribed" },
                            ]}
                            value={data.statusFilter || "all"}
                            onChange={(val) => handleFilterChange("status", val)}
                          />
                        </div>
                      </InlineStack>
                      <InlineStack gap="200">
                        <Badge tone="info">
                          {t("tryOnMarketing.reengagement.summarySent", { count: reeng?.counts?.sent ?? 0 })}
                        </Badge>
                        <Badge tone="success">
                          {t("tryOnMarketing.reengagement.summaryRecovered", { count: reeng?.counts?.recovered ?? 0 })}
                        </Badge>
                      </InlineStack>
                    </InlineStack>

                    {abandonedRows.length ? (
                      <DataTable
                        columnContentTypes={["text", "text", "text", "text", "text"]}
                        headings={[
                          t("tryOnMarketing.reengagement.colContact"),
                          t("tryOnMarketing.reengagement.colProductSize"),
                          t("tryOnMarketing.reengagement.colDate"),
                          t("tryOnMarketing.reengagement.colStatus"),
                          t("tryOnMarketing.reengagement.colAction"),
                        ]}
                        rows={abandonedRows}
                      />
                    ) : (
                      <Text as="p" tone="subdued">
                        {activeTabKey === "whatsapp"
                          ? t("tryOnMarketing.reengagement.emptyWhatsapp")
                          : t("tryOnMarketing.reengagement.emptyEmail")}
                      </Text>
                    )}
                  </BlockStack>
                ) : null}

                {activeTabKey === "settings" ? (
                  <BlockStack gap="400">
                    <Checkbox
                      label={t("tryOnMarketing.reengagement.settingsEnabled")}
                      checked={reengEnabled}
                      onChange={setReengEnabled}
                    />
                    <Checkbox
                      label={t("tryOnMarketing.reengagement.whatsappAutoEnabledLabel")}
                      helpText={
                        metaApiReady
                          ? t("tryOnMarketing.reengagement.whatsappAutoEnabledHelp")
                          : t("tryOnMarketing.reengagement.whatsappAutoRequiresMeta")
                      }
                      checked={whatsappAutoEnabled}
                      disabled={!metaApiReady}
                      onChange={(checked) => {
                        setWhatsappAutoEnabled(checked);
                        if (checked) setReengEnabled(true);
                      }}
                    />
                    <InlineStack gap="300" wrap>
                      <div style={{ minWidth: 180 }}>
                        <Select
                          label={t("tryOnMarketing.reengagement.windowLabel")}
                          options={[
                            { label: t("tryOnMarketing.reengagement.window5m"), value: "5" },
                            { label: t("tryOnMarketing.reengagement.window15m"), value: "15" },
                            { label: t("tryOnMarketing.reengagement.window30m"), value: "30" },
                            { label: t("tryOnMarketing.reengagement.window1h"), value: "60" },
                            { label: t("tryOnMarketing.reengagement.window2h"), value: "120" },
                            { label: t("tryOnMarketing.reengagement.window6h"), value: "360" },
                            { label: t("tryOnMarketing.reengagement.window24h"), value: "1440" },
                          ]}
                          value={windowMinutes}
                          onChange={setWindowMinutes}
                        />
                      </div>
                      <div style={{ minWidth: 180 }}>
                        <TextField
                          label={t("tryOnMarketing.reengagement.couponLabel")}
                          value={couponCode}
                          onChange={setCouponCode}
                          placeholder="VOLTA10"
                          autoComplete="off"
                        />
                      </div>
                      <div style={{ minWidth: 140 }}>
                        <Select
                          label={t("tryOnMarketing.reengagement.max7dLabel")}
                          options={[
                            { label: "1", value: "1" },
                            { label: "2", value: "2" },
                            { label: "3", value: "3" },
                          ]}
                          value={maxPer7d}
                          onChange={setMaxPer7d}
                        />
                      </div>
                      <div style={{ minWidth: 140 }}>
                        <Select
                          label={t("tryOnMarketing.reengagement.max30dLabel")}
                          options={[
                            { label: "1", value: "1" },
                            { label: "2", value: "2" },
                            { label: "3", value: "3" },
                          ]}
                          value={maxPer30d}
                          onChange={setMaxPer30d}
                        />
                      </div>
                    </InlineStack>

                    <Divider />

                    <TextField
                      label={t("tryOnMarketing.reengagement.emailSubjectLabel")}
                      value={emailSubject}
                      onChange={setEmailSubject}
                      autoComplete="off"
                    />
                    <TextField
                      label={t("tryOnMarketing.reengagement.emailMessageLabel")}
                      helpText={t("tryOnMarketing.reengagement.templateHelp")}
                      value={emailMessage}
                      onChange={setEmailMessage}
                      multiline={3}
                      autoComplete="off"
                    />
                    <TextField
                      label={t("tryOnMarketing.reengagement.whatsappMessageLabel")}
                      helpText={t("tryOnMarketing.reengagement.templateHelp")}
                      value={whatsappMessage}
                      onChange={setWhatsappMessage}
                      multiline={3}
                      autoComplete="off"
                    />

                    <InlineStack>
                      <Button variant="primary" loading={busy} onClick={() => submitReengagementSettings()}>
                        {t("tryOnMarketing.reengagement.saveSettings")}
                      </Button>
                    </InlineStack>
                  </BlockStack>
                ) : null}

                {activeTabKey === "integrations" ? (
                  <BlockStack gap="500">
                    <WhatsappBusinessConnectionCard
                      status={waStatus}
                      loading={waLoading}
                      t={t}
                      onStatusRefresh={refreshWaStatus}
                    />

                    <Divider />

                    <BlockStack gap="300">
                      <Text as="h2" variant="headingMd">
                        {t("tryOnMarketing.connectionTitle")}
                      </Text>
                      {settings?.connected ? (
                        <Banner tone="success">
                          {t("tryOnMarketing.connected", {
                            account: settings.accountName || "Klaviyo",
                          })}
                          {settings.keyLast4
                            ? ` ${t("tryOnMarketing.keySaved", { last4: settings.keyLast4 })}`
                            : ""}
                        </Banner>
                      ) : null}
                      {enabled && !listId.trim() ? (
                        <Banner tone="warning">{t("tryOnMarketing.noListWarning")}</Banner>
                      ) : null}
                      <TextField
                        label={t("tryOnMarketing.apiKey")}
                        helpText={t("tryOnMarketing.apiKeyHelp")}
                        type="password"
                        autoComplete="off"
                        value={apiKey}
                        placeholder={settings?.connected ? t("tryOnMarketing.apiKeyPlaceholder") : "pk_..."}
                        onChange={setApiKey}
                      />
                      <TextField
                        label={t("tryOnMarketing.listId")}
                        helpText={t("tryOnMarketing.listIdHelp")}
                        autoComplete="off"
                        value={listId}
                        onChange={setListId}
                      />
                      <Checkbox label={t("tryOnMarketing.enabled")} checked={enabled} onChange={setEnabled} />
                      <InlineStack gap="200">
                        <Button variant="primary" loading={busy} onClick={() => submitKlaviyo("save")}>
                          {t("tryOnMarketing.save")}
                        </Button>
                        <Button loading={busy} onClick={() => submitKlaviyo("test")}>
                          {t("tryOnMarketing.test")}
                        </Button>
                        <Button url={KLAVIYO_KEYS_URL} target="_blank">
                          {t("tryOnMarketing.openKlaviyo")}
                        </Button>
                      </InlineStack>
                    </BlockStack>

                    <Divider />

                    <BlockStack gap="300">
                      <Text as="h2" variant="headingMd">
                        {t("tryOnMarketing.leadsTitle")}
                      </Text>
                      {klaviyoRows.length ? (
                        <DataTable
                          columnContentTypes={["text", "text", "text", "text"]}
                          headings={[
                            t("tryOnMarketing.colEmail"),
                            t("tryOnMarketing.colProduct"),
                            t("tryOnMarketing.colWhen"),
                            t("tryOnMarketing.colStatus"),
                          ]}
                          rows={klaviyoRows}
                        />
                      ) : (
                        <Text as="p" tone="subdued">
                          {t("tryOnMarketing.leadsEmpty")}
                        </Text>
                      )}
                      {data.leadsLimited ? (
                        <Text as="p" tone="subdued">
                          {t("tryOnMarketing.leadsLimit")}
                        </Text>
                      ) : null}
                    </BlockStack>
                  </BlockStack>
                ) : null}
              </div>
            </Tabs>
          </Card>
        </Layout.Section>
      </Layout>

      <Modal
        open={Boolean(modalItem)}
        onClose={() => {
          setModalItem(null);
          setConfirmResend(false);
        }}
        title={
          modalChannel === "whatsapp"
            ? t("tryOnMarketing.reengagement.modalTitleWhatsapp")
            : t("tryOnMarketing.reengagement.modalTitleEmail")
        }
        primaryAction={{
          content:
            modalChannel === "whatsapp"
              ? modalDeliveryMode === "meta"
                ? t("tryOnMarketing.reengagement.modalSendWhatsappMeta")
                : t("tryOnMarketing.reengagement.modalSendWhatsapp")
              : t("tryOnMarketing.reengagement.modalSendEmail"),
          loading: busy,
          disabled: !canConfirmModalSend,
          onAction: submitManualSend,
        }}
        secondaryActions={[
          {
            content: t("tryOnMarketing.reengagement.modalCancel"),
            onAction: () => {
              setModalItem(null);
              setConfirmResend(false);
            },
          },
        ]}
      >
        <Modal.Section>
          {modalItem ? (
            <BlockStack gap="300">
              <Text as="p" variant="bodyMd">
                <strong>{t("tryOnMarketing.reengagement.colContact")}:</strong> {modalItem.contactMasked} ·{" "}
                <strong>{t("tryOnMarketing.reengagement.colProduct")}:</strong> {modalItem.productTitle}
                {modalItem.recommendedSize && modalItem.recommendedSize !== "—"
                  ? ` (${modalItem.recommendedSize})`
                  : ""}
              </Text>

              {needsResendConfirm ? (
                <Banner tone="warning">
                  <BlockStack gap="200">
                    <Text as="p">
                      {t("tryOnMarketing.reengagement.resendWarning", {
                        when: formatDateTime(modalItem.lastSentAt, locale),
                      })}
                    </Text>
                    <Checkbox
                      label={t("tryOnMarketing.reengagement.confirmResendLabel")}
                      checked={confirmResend}
                      onChange={setConfirmResend}
                    />
                  </BlockStack>
                </Banner>
              ) : null}

              {modalChannel === "whatsapp" ? (
                <Select
                  label={t("tryOnMarketing.reengagement.modalDeliveryModeLabel")}
                  options={[
                    ...(metaApiReady
                      ? [
                          {
                            label: t("tryOnMarketing.reengagement.modalDeliveryModeMeta"),
                            value: "meta",
                          },
                        ]
                      : []),
                    {
                      label: t("tryOnMarketing.reengagement.modalDeliveryModeManual"),
                      value: "manual",
                    },
                  ]}
                  value={modalDeliveryMode}
                  onChange={setModalDeliveryMode}
                />
              ) : null}

              {modalChannel === "email" ? (
                <TextField
                  label={t("tryOnMarketing.reengagement.emailSubjectLabel")}
                  value={modalSubject}
                  onChange={setModalSubject}
                  autoComplete="off"
                />
              ) : null}

              <TextField
                label={t("tryOnMarketing.reengagement.couponLabel")}
                value={modalCoupon}
                onChange={setModalCoupon}
                placeholder="VOLTA10"
                autoComplete="off"
              />

              <TextField
                label={t("tryOnMarketing.reengagement.modalMessageLabel")}
                value={modalMessage}
                onChange={setModalMessage}
                multiline={4}
                autoComplete="off"
              />

              <Text as="p" variant="bodySm" tone="subdued">
                {modalChannel === "whatsapp"
                  ? modalDeliveryMode === "meta"
                    ? t("tryOnMarketing.reengagement.whatsappMetaNote")
                    : t("tryOnMarketing.reengagement.whatsappManualNote")
                  : t("tryOnMarketing.reengagement.emailManualNote")}
              </Text>
            </BlockStack>
          ) : null}
        </Modal.Section>
      </Modal>
    </Page>
  );
}
