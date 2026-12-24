import { useState } from "react";
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Collapsible,
  Divider,
  InlineStack,
  Text,
  TextField,
} from "@shopify/polaris";
import {
  DEFAULT_RECOVERY_TEMPLATE_NAME,
  launchMetaEmbeddedSignup,
} from "../utils/whatsapp-embedded-signup.js";

function templateStatusBadge(templateStatus, t) {
  if (templateStatus === "approved") {
    return <Badge tone="success">{t("tryOnMarketing.reengagement.waTemplateApproved")}</Badge>;
  }
  if (templateStatus === "pending") {
    return <Badge tone="attention">{t("tryOnMarketing.reengagement.waTemplatePending")}</Badge>;
  }
  if (templateStatus === "rejected") {
    return <Badge tone="critical">{t("tryOnMarketing.reengagement.waTemplateRejected")}</Badge>;
  }
  return <Badge>{t("tryOnMarketing.reengagement.waTemplateNotCreated")}</Badge>;
}

/**
 * WhatsApp Business connection section supporting:
 * 1. Official Meta Embedded Signup ("Conectar WhatsApp Business")
 * 2. Connected number + recovery template status & create/sync action
 * 3. Preserved manual Meta credentials setup (Phone Number ID + Access Token + WABA ID)
 */
export function WhatsappBusinessConnectionCard({
  status,
  loading,
  t,
  onStatusRefresh,
  compact = false,
}) {
  const [connecting, setConnecting] = useState(false);
  const [syncingTemplate, setSyncingTemplate] = useState(false);
  const [savingManual, setSavingManual] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const missingWabaId = Boolean(status.missingWabaId || (status.connected && !status.wabaId));
  const [manualOpen, setManualOpen] = useState(!compact && ((!status.connected && !status.embeddedSignupReady) || missingWabaId));
  const [phoneNumberId, setPhoneNumberId] = useState(status.phoneNumberId || "");
  const [wabaId, setWabaId] = useState(status.wabaId || "");
  const [accessToken, setAccessToken] = useState("");
  const [feedback, setFeedback] = useState(null);

  async function handleEmbeddedSignup() {
    setFeedback(null);
    setConnecting(true);
    try {
      const payload = await launchMetaEmbeddedSignup({
        metaAppId: status.metaAppId,
        metaConfigId: status.metaConfigId,
      });
      const res = await fetch("/api/whatsapp-admin/embedded-signup/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: payload.code,
          waba_id: payload.waba_id || undefined,
          phone_number_id: payload.phone_number_id || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) {
        throw new Error(data?.error || t("tryOnMarketing.reengagement.waConnectError"));
      }
      setFeedback({ tone: "success", text: t("tryOnMarketing.reengagement.waConnectSuccess") });
      await onStatusRefresh();
    } catch (err) {
      const msg = String(err?.message || "");
      if (msg === "embedded_signup_cancelled") {
        setFeedback({ tone: "info", text: t("tryOnMarketing.reengagement.waConnectCancelled") });
      } else {
        setFeedback({
          tone: "critical",
          text: msg || t("tryOnMarketing.reengagement.waConnectError"),
        });
      }
    } finally {
      setConnecting(false);
    }
  }

  async function handleSyncTemplate() {
    setFeedback(null);
    setSyncingTemplate(true);
    try {
      const res = await fetch("/api/whatsapp-admin/templates/recovery/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template_name: DEFAULT_RECOVERY_TEMPLATE_NAME }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) {
        const errMsg = data?.code === "waba_id_missing" ? "waba_id_missing" : (data?.error || t("tryOnMarketing.reengagement.waTemplateSyncError"));
        throw new Error(errMsg);
      }
      setFeedback({ tone: "success", text: t("tryOnMarketing.reengagement.waTemplateSyncSuccess") });
      await onStatusRefresh();
    } catch (err) {
      const rawMsg = String(err?.message || "");
      const isMissingWaba = /waba\s+not\s+connected|waba_id_missing|falta\s+o\s+waba\s*id/i.test(rawMsg);
      if (isMissingWaba) {
        setManualOpen(true);
      }
      setFeedback({
        tone: isMissingWaba ? "warning" : "critical",
        text: isMissingWaba
          ? t("tryOnMarketing.reengagement.waMissingWabaError")
          : rawMsg || t("tryOnMarketing.reengagement.waTemplateSyncError"),
      });
    } finally {
      setSyncingTemplate(false);
    }
  }

  async function handleManualConnect() {
    setFeedback(null);
    setSavingManual(true);
    try {
      const res = await fetch("/api/whatsapp-admin/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone_number_id: phoneNumberId.trim(),
          access_token: accessToken.trim(),
          waba_id: wabaId.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) {
        throw new Error(data?.error || t("tryOnMarketing.reengagement.waConnectError"));
      }
      setAccessToken("");
      setFeedback({ tone: "success", text: t("tryOnMarketing.reengagement.waConnectSuccess") });
      await onStatusRefresh();
    } catch (err) {
      setFeedback({
        tone: "critical",
        text: String(err?.message || t("tryOnMarketing.reengagement.waConnectError")),
      });
    } finally {
      setSavingManual(false);
    }
  }

  async function handleDisconnect() {
    setFeedback(null);
    setDisconnecting(true);
    try {
      const res = await fetch("/api/whatsapp-admin/connection", {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.error) {
        throw new Error(data?.error || t("tryOnMarketing.reengagement.waDisconnectError"));
      }
      setPhoneNumberId("");
      setWabaId("");
      setAccessToken("");
      setFeedback({ tone: "success", text: t("tryOnMarketing.reengagement.waDisconnectSuccess") });
      await onStatusRefresh();
    } catch (err) {
      setFeedback({
        tone: "critical",
        text: String(err?.message || t("tryOnMarketing.reengagement.waDisconnectError")),
      });
    } finally {
      setDisconnecting(false);
    }
  }

  const canSaveManual = Boolean(phoneNumberId.trim() && accessToken.trim());

  return (
    <BlockStack gap="300">
      <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
        <BlockStack gap="050">
          <Text as="h2" variant="headingMd">
            {t("tryOnMarketing.reengagement.waBusinessTitle")}
          </Text>
          {!compact ? (
            <Text as="p" variant="bodySm" tone="subdued">
              {t("tryOnMarketing.reengagement.waBusinessSubtitle")}
            </Text>
          ) : null}
        </BlockStack>
        <InlineStack gap="200" blockAlign="center" wrap>
          {status.connected && !missingWabaId ? (
            <Badge tone="success">
              {t("tryOnMarketing.reengagement.waConnectedNumber", {
                phone: status.displayPhone || "WhatsApp Business",
              })}
            </Badge>
          ) : missingWabaId ? (
            <Badge tone="attention">
              {t("tryOnMarketing.reengagement.waMissingWabaBadge")}
            </Badge>
          ) : (
            <Badge>{t("tryOnMarketing.reengagement.waNotConnected")}</Badge>
          )}
          <InlineStack gap="100" blockAlign="center">
            <Text as="span" variant="bodySm" tone="subdued">
              {t("tryOnMarketing.reengagement.waTemplateLabel", {
                name: DEFAULT_RECOVERY_TEMPLATE_NAME,
              })}
              :
            </Text>
            {templateStatusBadge(status.templateStatus, t)}
          </InlineStack>
        </InlineStack>
      </InlineStack>

      {missingWabaId ? (
        <Banner tone="warning">
          <p>{t("tryOnMarketing.reengagement.waMissingWabaBanner")}</p>
        </Banner>
      ) : null}

      {feedback ? <Banner tone={feedback.tone}>{feedback.text}</Banner> : null}

      <InlineStack gap="200" blockAlign="center" wrap>
        <Button
          variant="primary"
          loading={connecting}
          disabled={loading || !status.embeddedSignupReady}
          onClick={handleEmbeddedSignup}
        >
          {t("tryOnMarketing.reengagement.waConnectButton")}
        </Button>

        {status.connected ? (
          <Button
            loading={syncingTemplate}
            disabled={loading || missingWabaId}
            onClick={handleSyncTemplate}
          >
            {t("tryOnMarketing.reengagement.waTemplateSyncButton")}
          </Button>
        ) : null}

        <Button
          variant="plain"
          onClick={() => setManualOpen((prev) => !prev)}
          ariaExpanded={manualOpen}
        >
          {t("tryOnMarketing.reengagement.waManualSetupToggle")}
        </Button>

        {status.connected || missingWabaId ? (
          <Button
            variant="plain"
            tone="critical"
            loading={disconnecting}
            disabled={loading || connecting || syncingTemplate || savingManual}
            onClick={handleDisconnect}
          >
            {t("tryOnMarketing.reengagement.waDisconnectButton")}
          </Button>
        ) : null}
      </InlineStack>

      {!loading && !status.embeddedSignupReady ? (
        <Text as="p" variant="bodySm" tone="subdued">
          {t("tryOnMarketing.reengagement.waConnectNotReady")}
        </Text>
      ) : null}

      {!compact ? (
        <Box padding="300" background="bg-surface-secondary" borderRadius="200">
          <BlockStack gap="100">
            <Text as="p" variant="bodySm" fontWeight="semibold">
              {t("tryOnMarketing.reengagement.waTemplatePreviewTitle")} ({DEFAULT_RECOVERY_TEMPLATE_NAME})
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              {t("tryOnMarketing.reengagement.waTemplatePreviewBody")}
            </Text>
          </BlockStack>
        </Box>
      ) : null}

      <Collapsible open={manualOpen} id="wa-manual-credentials-collapse">
        <BlockStack gap="300">
          <Divider />
          <Text as="h3" variant="headingSm">
            {t("tryOnMarketing.reengagement.waManualSetupTitle")}
          </Text>
          <Text as="p" variant="bodySm" tone="subdued">
            {t("tryOnMarketing.reengagement.waManualSetupHint")}
          </Text>
          <InlineStack gap="300" wrap>
            <div style={{ flex: "1 1 220px" }}>
              <TextField
                label={t("tryOnMarketing.reengagement.waManualPhoneIdLabel")}
                value={phoneNumberId}
                onChange={setPhoneNumberId}
                placeholder="109876543210987"
                autoComplete="off"
              />
            </div>
            <div style={{ flex: "1 1 220px" }}>
              <TextField
                label={t("tryOnMarketing.reengagement.waManualWabaIdLabel")}
                value={wabaId}
                onChange={setWabaId}
                placeholder="102938475610293"
                autoComplete="off"
              />
            </div>
          </InlineStack>
          <TextField
            label={t("tryOnMarketing.reengagement.waManualTokenLabel")}
            type="password"
            value={accessToken}
            onChange={setAccessToken}
            placeholder="EAA..."
            autoComplete="off"
          />
          <InlineStack>
            <Button
              loading={savingManual}
              disabled={!canSaveManual}
              onClick={handleManualConnect}
            >
              {t("tryOnMarketing.reengagement.waManualSaveButton")}
            </Button>
          </InlineStack>
        </BlockStack>
      </Collapsible>
    </BlockStack>
  );
}
