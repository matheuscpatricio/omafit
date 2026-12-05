export { headers } from "../security-headers.js";
import { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Page, Layout, BlockStack, Spinner, Card, Text, Banner, Button } from '@shopify/polaris';
import { UsageIndicator } from './UsageIndicator';
import { getShopDomain } from '../utils/getShopDomain';
import { useAppI18n } from '../contexts/AppI18n';

export default function BillingPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useAppI18n();
  const shopDomain = getShopDomain(searchParams) || '';
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);

      // Sincronizar plano da Shopify com Supabase antes de carregar
      try {
        const syncRes = await fetch('/api/billing/sync', { credentials: 'include', cache: 'no-store' });
        if (!syncRes.ok) {
          const syncBody = await syncRes.json().catch(() => ({}));
          const details = [
            syncBody?.activeSubscriptionStatus ? `subscription=${syncBody.activeSubscriptionStatus}` : null,
            syncBody?.diagnostics?.bootstrapStrategy ? `bootstrap=${syncBody.diagnostics.bootstrapStrategy}` : null,
            syncBody?.diagnostics?.bootstrapErrors?.[0] ? `supabase=${syncBody.diagnostics.bootstrapErrors[0]}` : null,
            syncBody?.resolutionHint ? `fix=${syncBody.resolutionHint}` : null,
          ].filter(Boolean).join(" | ");
          const baseMsg = syncBody?.error || t('billing.errorSyncBilling') + ` (${syncRes.status})`;
          const msg = details ? `${baseMsg} [${details}]` : baseMsg;
          throw new Error(msg);
        }
      } catch (syncErr) {
        console.warn('[Billing] Sync failed:', syncErr);
        setError(syncErr?.message || t('billing.errorSyncBillingWithShopify'));
      }

      const response = await fetch('/api/shopify-shop', {
        credentials: 'include',
        cache: 'no-store'
      });

      if (!response.ok) {
        throw new Error(t('billing.errorLoadDataWithStatus', { status: response.statusText }));
      }

      const shopData = await response.json();
      const shop = shopData?.shop || null;
      const isBillingActive = String(shop?.billing_status || '').toLowerCase() === 'active';

      console.log('[Billing] Shop data loaded:', { shopDomain, plan: shop?.plan, billingStatus: shop?.billing_status, imagesIncluded: shop?.images_included });

      const plan = String(shop?.plan || "").toLowerCase();
      const isOnDemand = plan === "ondemand" || plan === "basic" || plan === "starter" || plan === "free";
      const isEnterprise = plan === "enterprise";
      const freeImagesUsed = Math.min(50, Number(shop?.free_images_used) || 0);
      const imagesUsedMonth = shop?.images_used_month || 0;
      const imagesIncluded = Number(shop?.images_included) || 0;
      const imagesUsed = isOnDemand ? freeImagesUsed + imagesUsedMonth : imagesUsedMonth;
      const extraImages = isEnterprise ? 0 : Math.max(0, imagesUsed - imagesIncluded);
      const withinLimit = isEnterprise || imagesUsed <= imagesIncluded;
      const percentage =
        isEnterprise || imagesIncluded <= 0
          ? 0
          : Math.min(100, (imagesUsed / imagesIncluded) * 100);

      setData({
        shop: shopDomain,
        currentPlan: isBillingActive ? (shop?.plan || null) : null,
        billingStatus: shop?.billing_status || null,
        usage: isBillingActive && shop ? {
          plan: shop?.plan || null,
          isEnterprise,
          used: imagesUsed,
          included: imagesIncluded,
          remaining: isEnterprise
            ? null
            : isOnDemand
              ? Math.max(0, 50 - Math.min(50, imagesUsed))
              : Math.max(0, imagesIncluded - imagesUsedMonth),
          extraImages,
          percentage,
          withinLimit,
          pricePerExtra: Number(shop?.price_per_extra_image) || 0.12
        } : null
      });
    } catch (error) {
      console.error('[Billing] Error loading data:', error);
      setError(error.message || t('billing.errorLoadData'));
    } finally {
      setLoading(false);
    }
  };

  const [error, setError] = useState(null);

  useEffect(() => {
    const err = searchParams.get("error");
    if (err) setError(decodeURIComponent(err));
  }, [searchParams]);

  // URL da página de pricing plans da Shopify Admin
  // Formato: https://admin.shopify.com/store/{shop}/charges/{app-handle}/pricing_plans
  const getPricingPlansUrl = () => {
    if (!shopDomain || shopDomain === 'demo-shop.myshopify.com') return null;
    // Remove .myshopify.com se presente, ou usa o shop domain diretamente
    const shopName = shopDomain.replace('.myshopify.com', '');
    // App handle do Managed Pricing na Shopify.
    // Configure VITE_SHOPIFY_APP_HANDLE no ambiente para garantir que o link
    // aponte para o app correto (evita abrir pricing legado de outro handle).
    const appHandle = (import.meta.env.VITE_SHOPIFY_APP_HANDLE || 'omafit-1').trim();
    if (!appHandle) return null;
    return `https://admin.shopify.com/store/${shopName}/charges/${appHandle}/pricing_plans`;
  };

  if (loading) {
    return (
      <Page title={t('billing.title')}>
        <Layout>
          <Layout.Section>
            <Card>
              <BlockStack gap="400" inlineAlign="center">
                <Spinner size="large" />
                <Text variant="bodyMd">{t('billing.loading')}</Text>
              </BlockStack>
            </Card>
          </Layout.Section>
        </Layout>
      </Page>
    );
  }

  const shouldShowChoosePlanLabel = (data?.billingStatus || '').toLowerCase() !== 'active';
  const sectionTitle = shouldShowChoosePlanLabel
    ? t('billing.chooseYourPlanHere')
    : t('billing.needToChangePlan');
  const primaryButtonLabel = shouldShowChoosePlanLabel
    ? t('dashboard.choosePlan')
    : t('billing.wantToChangePlan');

  return (
    <Page
      title={t('billing.title')}
      backAction={{ content: t('common.dashboard'), onAction: () => {
        const qs = new URLSearchParams(searchParams);
        qs.set("shop", shopDomain);
        navigate(`/app?${qs.toString()}`);
      }}}
    >
      <Layout>
        {data?.usage && (
          <Layout.Section>
            <UsageIndicator usage={data.usage} />
          </Layout.Section>
        )}

        {error && (
          <Layout.Section>
            <Banner tone="critical" onDismiss={() => setError(null)}>
              {error}
            </Banner>
          </Layout.Section>
        )}
        {data && String(data.billingStatus || '').toLowerCase() !== 'active' && (
          <Layout.Section>
            <Banner tone="warning">
              {t('dashboard.noPlanMessage')}
            </Banner>
          </Layout.Section>
        )}
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text as="h2" variant="headingMd">
                {sectionTitle}
              </Text>
              <Text as="p" tone="subdued">
                {t('billing.clickButtonBelow')}
              </Text>
              <Button
                variant="primary"
                onClick={() => {
                  const url = getPricingPlansUrl();
                  if (url) {
                    console.log('[Billing] Opening pricing plans URL:', url);
                    // Marca localmente que estamos iniciando escolha de plano (Managed Pricing).
                    // Ao voltar para o admin, o dashboard usa esse sinal para fazer re-sync agressivo.
                    try {
                      window.sessionStorage?.setItem('omafit_pending_billing_activation_at', String(Date.now()));
                    } catch (_err) {
                      // non-blocking
                    }
                    // Força navegação no topo para sair do iframe
                    if (typeof window !== "undefined" && window.top && window.top !== window.self) {
                      window.top.location.href = url;
                    } else {
                      window.location.href = url;
                    }
                  } else {
                    console.warn('[Billing] Pricing plans URL not available');
                  }
                }}
              >
                {primaryButtonLabel}
              </Button>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
