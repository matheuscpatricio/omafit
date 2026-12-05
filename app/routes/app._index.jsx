export { headers } from "../security-headers.js";
/**
 * Página Principal/Dashboard - /app
 *
 * Dashboard principal que o lojista vê ao clicar em Apps > Omafit
 * NOTA: Este é um componente React SPA, não uma rota Remix
 */

import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getShopDomain } from '../utils/getShopDomain';
import { useAppI18n } from '../contexts/AppI18n';
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  Badge,
  Button,
  ProgressBar,
  Banner,
  Spinner
} from '@shopify/polaris';

export default function DashboardPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useAppI18n();
  const baseQueryString = searchParams.toString();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [dashboardData, setDashboardData] = useState({
    shop: null,
    currentPlan: null,
    billingStatus: null,
    imagesIncluded: 0,
    imagesUsed: 0,
    pricePerExtra: 0,
    currency: 'USD',
    usage: null
  });
  const BILLING_PENDING_KEY = 'omafit_pending_billing_activation_at';
  const BILLING_PENDING_MAX_AGE_MS = 10 * 60 * 1000;

  const shopParam = searchParams.get('shop');

  // Carrega ao montar / quando a loja na URL muda.
  // Não use window "focus": no admin embutido cada clique no iframe pode disparar focus e
  // setLoading(true), parecendo "recarregar" a interface inteira.
  useEffect(() => {
    loadDashboardData();
  }, [shopParam]);

  // Atualização em segundo plano ao voltar de outra aba (ex.: aprovação de billing noutro separador).
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      loadDashboardData({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [shopParam]);

  const loadDashboardData = async (opts = {}) => {
    const silent = opts.silent === true;
    try {
      if (!silent) {
        setLoading(true);
        setError(null);
      }

      const shop = getShopDomain(searchParams) || null;

      const fromBillingRefresh = searchParams.get('billing_refresh') === '1';
      const pendingBillingActivation = (() => {
        try {
          const raw = window.sessionStorage?.getItem(BILLING_PENDING_KEY);
          if (!raw) return false;
          const ts = Number(raw);
          if (!Number.isFinite(ts)) {
            window.sessionStorage?.removeItem(BILLING_PENDING_KEY);
            return false;
          }
          const fresh = Date.now() - ts <= BILLING_PENDING_MAX_AGE_MS;
          if (!fresh) {
            window.sessionStorage?.removeItem(BILLING_PENDING_KEY);
          }
          return fresh;
        } catch (_err) {
          return false;
        }
      })();
      const shouldUseAggressiveBillingSync = fromBillingRefresh || pendingBillingActivation;

      const syncBillingWithRetry = async (attempts = 3, delayMs = 2000) => {
        let lastMessage = "";
        for (let i = 0; i < attempts; i++) {
          try {
            const res = await fetch('/api/billing/sync', { credentials: 'include', cache: 'no-store' });
            if (res.ok) return { ok: true, message: "" };
            const body = await res.json().catch(() => ({}));
            const msg = body?.error || `billing sync failed (${res.status})`;
            const detail = body?.detail ? ` | ${body.detail}` : "";
            const sub = body?.activeSubscriptionStatus ? ` | subscription=${body.activeSubscriptionStatus}` : "";
            const hint = body?.resolutionHint ? ` | ${body.resolutionHint}` : "";
            lastMessage = `${msg}${sub}${detail}${hint}`;
            // Erros 500 recorrentes (schema/RLS) não melhoram com polling agressivo.
            if (res.status >= 500) {
              return { ok: false, message: lastMessage, fatal: true };
            }
          } catch (err) {
            lastMessage = err?.message || "billing sync request error";
          }
          if (i < attempts - 1) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }
        return { ok: false, message: lastMessage };
      };

      const waitForActivePlan = async (attempts = 5, delayMs = 2500) => {
        for (let i = 0; i < attempts; i++) {
          const syncResult = await syncBillingWithRetry(1, 0);
          if (!syncResult.ok && syncResult.fatal) {
            if (syncResult.message) setError(syncResult.message);
            return null;
          }
          const latest = await fetchShopData(true);
          if (latest?.plan && latest?.billing_status === 'active') {
            return latest;
          }
          if (i < attempts - 1) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }
        return null;
      };

      const fetchShopData = async (noStore = false) => {
        const response = await fetch('/api/shopify-shop', {
          credentials: 'include',
          cache: noStore ? 'no-store' : 'default'
        });
        if (!response.ok) {
          throw new Error(`${t('dashboard.errorLoadData')}: ${response.statusText}`);
        }
        const data = await response.json();
        return data?.shop || null;
      };

      const hasActivePlan = (row) =>
        Boolean(row?.plan) && String(row?.billing_status || '').toLowerCase() === 'active';

      // Sincronizar plano antes de carregar dados
      const initialSync = await syncBillingWithRetry(
        shouldUseAggressiveBillingSync ? 4 : 2,
        shouldUseAggressiveBillingSync ? 2500 : 1500
      );
      if (!initialSync.ok && initialSync.message) {
        setError(initialSync.message);
      }

      let shopData = await fetchShopData(shouldUseAggressiveBillingSync);

      // Em lojas novas, pode levar alguns segundos para a assinatura ficar visível na Shopify
      if (shouldUseAggressiveBillingSync && !hasActivePlan(shopData)) {
        console.log('[Dashboard] Plano ainda não ativo após retorno de billing; tentando sincronizar novamente...');
        const retrySync = await syncBillingWithRetry(3, 2500);
        if (!retrySync.ok && retrySync.fatal && retrySync.message) {
          setError(retrySync.message);
          return;
        }
        shopData = await fetchShopData(true);
      }

      // Sem sinal de retorno do billing, evita polling longo para lojas sem plano:
      // faz apenas um retry leve se não houver linha da loja.
      if (!shouldUseAggressiveBillingSync && !shopData) {
        const retrySync = await syncBillingWithRetry(1, 0);
        if (!retrySync.ok && retrySync.fatal && retrySync.message) {
          setError(retrySync.message);
          return;
        }
        shopData = await fetchShopData(true);
      }

      // Só aguarda propagação quando veio de fluxo de aprovação de billing.
      if (shouldUseAggressiveBillingSync && !hasActivePlan(shopData)) {
        console.log('[Dashboard] Aguardando propagação final do plano ativo...');
        const activeShopData = await waitForActivePlan(5, 2500);
        if (activeShopData) {
          shopData = activeShopData;
        }
      }

      if (!shopData) {
        // Loja não encontrada, criar registro básico
        setDashboardData({
          shop: shop || '',
          currentPlan: null,
          billingStatus: 'inactive',
          imagesIncluded: 0,
          imagesUsed: 0,
          pricePerExtra: 0,
          currency: 'USD',
          usage: {
            percentage: 0,
            remaining: 0
          }
        });
        return;
      }

      const plan = String(shopData.plan || "").toLowerCase();
      const isOnDemand = plan === "ondemand" || plan === "basic" || plan === "starter" || plan === "free";
      const freeImagesUsed = Math.min(50, Number(shopData.free_images_used) || 0);
      const imagesUsedMonth = shopData.images_used_month || 0;
      const imagesIncluded = shopData.images_included || 0;
      const imagesUsed = isOnDemand ? freeImagesUsed + imagesUsedMonth : imagesUsedMonth;
      const remaining = isOnDemand
        ? Math.max(0, 50 - Math.min(50, imagesUsed))
        : Math.max(0, imagesIncluded - imagesUsedMonth);
      const percentage = imagesIncluded > 0
        ? Math.min(100, Math.round((imagesUsed / imagesIncluded) * 100))
        : 0;

      setDashboardData({
        shop: shopData.shop_domain,
        currentPlan: String(shopData.billing_status || '').toLowerCase() === 'active' ? shopData.plan : null,
        billingStatus: shopData.billing_status,
        imagesIncluded,
        imagesUsed,
        pricePerExtra: shopData.price_per_extra_image || 0,
        currency: shopData.currency || 'USD',
        usage: {
          percentage,
          remaining
        }
      });

      if (shopData?.plan && shopData?.billing_status === 'active') {
        try {
          window.sessionStorage?.removeItem(BILLING_PENDING_KEY);
        } catch (_err) {
          // non-blocking
        }
      }

    } catch (err) {
      console.error('[Dashboard] Erro ao carregar dados:', err);
      if (!silent) {
        setError(err.message);
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  };

  const getBillingStatusBadge = (status) => {
    if (!status) return { tone: 'critical', label: t('dashboard.noPlan') };

    switch (status) {
      case 'active':
        return { tone: 'success', label: t('common.active') };
      case 'pending':
        return { tone: 'warning', label: t('dashboard.pending') };
      case 'cancelled':
        return { tone: 'critical', label: t('dashboard.cancelled') };
      case 'inactive':
        return { tone: 'critical', label: t('common.inactive') };
      case 'manual':
        return { tone: 'info', label: t('dashboard.manual') };
      default:
        return { tone: 'info', label: status };
    }
  };

  const getPlanDisplayName = (plan) => {
    if (!plan) return t('common.none');

    const planKey = plan.toLowerCase();
    const planMap = {
      ondemand: 'plans.ondemand',
      free: 'plans.ondemand',
      basic: 'plans.ondemand',
      starter: 'plans.ondemand',
      growth: 'plans.growth',
      pro: 'plans.pro',
      professional: 'plans.professional',
      enterprise: 'plans.enterprise',
    };

    const key = planMap[planKey];
    return key ? t(key) : plan;
  };

  if (loading) {
    return (
      <Page title={t('dashboard.title')}>
        <Layout>
          <Layout.Section>
            <Card>
              <BlockStack gap="400" inlineAlign="center">
                <Spinner size="large" />
                <Text variant="bodyMd">{t('dashboard.loadingData')}</Text>
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>
      </Page>
    );
  }

  const {
    shop,
    currentPlan,
    billingStatus,
    imagesIncluded,
    imagesUsed,
    pricePerExtra,
    currency,
    usage
  } = dashboardData;

  const statusBadge = getBillingStatusBadge(billingStatus);
  const extraImages = Math.max(0, imagesUsed - imagesIncluded);

  return (
    <Page
      title={t('dashboard.title')}
      subtitle={t('dashboard.subtitle')}
    >
      <Layout>
        <Layout.Section>
          <Banner tone="info">
            <Text as="p" variant="bodyMd">
              {t('dashboard.helpImplementationBefore')}
              <a
                href="https://www.youtube.com/watch?v=PjvUxpgHik4&t=4s"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t('dashboard.helpImplementationLink')}
              </a>
            </Text>
          </Banner>
        </Layout.Section>

        {error && (
          <Layout.Section>
            <Banner tone="critical">
              <p>{t('dashboard.errorLoadData')}: {error}</p>
            </Banner>
          </Layout.Section>
        )}

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text variant="headingMd" as="h2">
                {t('dashboard.accountInfo')}
              </Text>

              <BlockStack gap="300">
                <InlineStack align="space-between" blockAlign="center">
                  <Text variant="bodyMd" tone="subdued">
                    {t('dashboard.store')}
                  </Text>
                  <Text variant="bodyMd" fontWeight="semibold">
                    {shop}
                  </Text>
                </InlineStack>

                <InlineStack align="space-between" blockAlign="center">
                  <Text variant="bodyMd" tone="subdued">
                    {t('dashboard.currentPlan')}
                  </Text>
                  <Text variant="bodyMd" fontWeight="semibold">
                    {getPlanDisplayName(currentPlan)}
                  </Text>
                </InlineStack>

                <InlineStack align="space-between" blockAlign="center">
                  <Text variant="bodyMd" tone="subdued">
                    {t('dashboard.billingStatus')}
                  </Text>
                  <Badge tone={statusBadge.tone}>
                    {statusBadge.label}
                  </Badge>
                </InlineStack>
              </BlockStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        {billingStatus === 'active' && usage && (
          <Layout.Section>
            <Card>
              <BlockStack gap="400">
                <Text variant="headingMd" as="h2">
                  {t('dashboard.monthlyUsage')}
                </Text>

                <BlockStack gap="300">
                  <InlineStack align="space-between" blockAlign="center">
                    <Text variant="bodyLg" fontWeight="semibold">
                      {t('dashboard.imagesGenerated')}
                    </Text>
                    <Text variant="bodyLg" fontWeight="bold">
                      {imagesIncluded === 0
                        ? imagesUsed
                        : `${imagesUsed} / ${imagesIncluded}`}
                    </Text>
                  </InlineStack>

                  {imagesIncluded > 0 && (
                    <>
                      <ProgressBar
                        progress={usage.percentage}
                        tone={usage.percentage > 70 ? 'info' : 'success'}
                      />
                      <InlineStack align="space-between" blockAlign="center">
                        <Text variant="bodyMd" tone="subdued">
                          {t('dashboard.remaining')}
                        </Text>
                        <Text variant="bodyMd">
                          {usage.remaining} {t('dashboard.imagesUnit')}
                        </Text>
                      </InlineStack>
                    </>
                  )}

                  {imagesIncluded > 0 && extraImages > 0 && (
                    <InlineStack align="space-between" blockAlign="center">
                      <Text variant="bodyMd" tone="subdued">
                        {t('dashboard.extraImagesLabel')}
                      </Text>
                      <Text variant="bodyMd" fontWeight="semibold">
                        {extraImages} {t('dashboard.imagesUnit')}
                      </Text>
                    </InlineStack>
                  )}
                </BlockStack>
              </BlockStack>
            </Card>
          </Layout.Section>
        )}

        {(!billingStatus || billingStatus !== 'active') && (
          <Layout.Section>
            <Banner
              tone="warning"
              title={t('dashboard.noPlanActive')}
            >
              <p>{t('dashboard.noPlanMessage')}</p>
            </Banner>
          </Layout.Section>
        )}

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text variant="headingMd" as="h2">
                {t('dashboard.quickActions')}
              </Text>

              <BlockStack gap="300">
                <Button
                  variant="primary"
                  fullWidth
                  onClick={() => {
                  const qs = new URLSearchParams(searchParams);
                  if (shop) qs.set("shop", shop);
                  navigate(`/app/billing?${qs.toString()}`);
                }}
                >
                  {currentPlan ? t('dashboard.managePlan') : t('dashboard.choosePlan')}
                </Button>

                <Button
                  fullWidth
                  onClick={() => navigate(baseQueryString ? `/app/widget?${baseQueryString}` : '/app/widget')}
                >
                  {t('dashboard.configureWidget')}
                </Button>

                <Button
                  fullWidth
                  onClick={() => navigate(baseQueryString ? `/app/size-chart?${baseQueryString}` : `/app/size-chart?shop=${shop}`)}
                >
                  {t('dashboard.configureSizeCharts')}
                </Button>

                <Button
                  fullWidth
                  onClick={() => navigate(baseQueryString ? `/app/analytics?${baseQueryString}` : `/app/analytics?shop=${shop}`)}
                >
                  {t('dashboard.viewAnalytics')}
                </Button>
              </BlockStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">
                {t('dashboard.bestPracticesTitle')}
              </Text>
              <Text variant="bodyMd" tone="subdued">
                {t('dashboard.bestPracticesSubtitle')}
              </Text>
              <BlockStack gap="200">
                <Text variant="bodyMd">{t('dashboard.bestPracticeImages')}</Text>
                <Text variant="bodyMd">{t('dashboard.bestPracticeVariants')}</Text>
                <Text variant="bodyMd">{t('dashboard.bestPracticeCollections')}</Text>
                <Text variant="bodyMd">{t('dashboard.bestPracticeSizeCharts')}</Text>
                <Text variant="bodyMd">{t('dashboard.bestPracticeCatalog')}</Text>
              </BlockStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text variant="headingMd" as="h2">
                {t('dashboard.aboutOmafit')}
              </Text>
              <Text variant="bodyMd" tone="subdued">
                {t('dashboard.aboutDescription')}
              </Text>
              <InlineStack gap="200">
                <Button url="https://omafit.co" external>
                  {t('dashboard.learnMore')}
                </Button>
                <Button url="mailto:contato@omafit.co" external>
                  {t('dashboard.support')}
                </Button>
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}


