export { headers } from "../security-headers.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { redirect } from "react-router";
import { Buffer } from "node:buffer";
import {
  Page,
  Layout,
  Card,
  Text,
  BlockStack,
  InlineStack,
  Spinner,
  Banner,
  Box,
  Button,
  TextField,
} from "@shopify/polaris";
import { useAppI18n } from "../contexts/AppI18n";
import { authenticate } from "../shopify.server";
import { ensureShopHasActiveBilling } from "../billing-access.server";
import {
  filterHeatmapProducts,
  formatAnalyticsCurrency,
  formatFitLabel,
  formatPercent,
  getAnalyticsCopy,
  getHeatmapCellStyle,
  normalizePeriodDays,
} from "../utils/analytics-ui";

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
  return null;
};

function ProductThumb({ src, alt }) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt || ""}
        loading="lazy"
        style={{
          width: 36,
          height: 36,
          borderRadius: 8,
          objectFit: "cover",
          flexShrink: 0,
          backgroundColor: "#F3F4F6",
          border: "1px solid rgba(0,0,0,0.06)",
        }}
      />
    );
  }
  return (
    <div
      aria-hidden="true"
      style={{
        width: 36,
        height: 36,
        borderRadius: 8,
        flexShrink: 0,
        backgroundColor: "#F3F4F6",
        border: "1px solid rgba(0,0,0,0.06)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 12,
        fontWeight: 600,
        color: "#6B7280",
      }}
    >
      {(alt || "?").slice(0, 2).toUpperCase()}
    </div>
  );
}

function KpiCard({ label, value, subtext }) {
  return (
    <div
      style={{
        background: "#FFFFFF",
        border: "1px solid #E5E7EB",
        borderRadius: 12,
        padding: "16px 18px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        minWidth: 0,
      }}
    >
      <span style={{ fontSize: 12, fontWeight: 500, color: "#6B7280" }}>{label}</span>
      <span style={{ fontSize: 26, fontWeight: 700, color: "#111827", letterSpacing: "-0.02em", lineHeight: 1.15 }}>
        {value}
      </span>
      <span style={{ fontSize: 12, color: "#6B7280", lineHeight: 1.35 }}>{subtext}</span>
    </div>
  );
}

function MiniBarRow({ label, count, percent, barColor = "#4F46E5" }) {
  const safePct = Math.max(0, Math.min(100, Number(percent) || 0));
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, gap: 8 }}>
        <span style={{ fontWeight: 600, color: "#1F2937" }}>{label}</span>
        <span style={{ color: "#6B7280" }}>
          {count} ({formatPercent(safePct, 0) ?? "0"}%)
        </span>
      </div>
      <div style={{ height: 6, borderRadius: 999, background: "#F3F4F6", overflow: "hidden" }}>
        <div
          style={{
            height: "100%",
            width: `${safePct}%`,
            borderRadius: 999,
            background: barColor,
            transition: "width 0.25s ease",
          }}
        />
      </div>
    </div>
  );
}

export default function AnalyticsPage() {
  const { locale } = useAppI18n();
  const copy = useMemo(() => getAnalyticsCopy(locale), [locale]);
  const [searchParams, setSearchParams] = useSearchParams();

  const periodDays = normalizePeriodDays(searchParams.get("days") || "30");
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [heatmapQuery, setHeatmapQuery] = useState("");
  const [heatmapMode, setHeatmapMode] = useState("top15");

  const fetchSummary = useCallback(async (days) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ days: String(days) });
      const shopParam = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("shop") : null;
      if (shopParam) qs.set("shop", shopParam);
      const response = await fetch(`/api/analytics/summary?${qs.toString()}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(text || `HTTP ${response.status}`);
      }
      const json = await response.json();
      setSummary(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.errorLoad);
    } finally {
      setLoading(false);
    }
  }, [copy.errorLoad]);

  useEffect(() => {
    void fetchSummary(periodDays);
  }, [periodDays, fetchSummary]);

  const handleChangePeriod = (nextDays) => {
    const next = new URLSearchParams(searchParams);
    next.set("days", String(nextDays));
    setSearchParams(next, { replace: true });
  };

  const kpis = summary?.kpis || null;
  const currency = summary?.currency || "BRL";
  const heatmap = summary?.productHeatmap || { sizes: [], maxCount: 0, totalRecommendations: 0, products: [] };
  const visibleHeatmapProducts = useMemo(
    () => filterHeatmapProducts(heatmap.products, heatmapQuery, heatmapMode),
    [heatmap.products, heatmapQuery, heatmapMode],
  );
  const topProducts = Array.isArray(summary?.topProducts) ? summary.topProducts : [];
  const audience = summary?.audienceProfile || null;

  return (
    <Page title={copy.pageTitle} subtitle={copy.pageSubtitle}>
      <Layout>
        <Layout.Section>
          <BlockStack gap="500">
            {/* Filtro de período 7d / 30d / 90d + Atualizar */}
            <InlineStack align="space-between" blockAlign="center" wrap gap="300">
              <InlineStack gap="200" wrap>
                {[
                  { value: 7, label: copy.period7 },
                  { value: 30, label: copy.period30 },
                  { value: 90, label: copy.period90 },
                ].map((opt) => (
                  <Button
                    key={opt.value}
                    variant={periodDays === opt.value ? "primary" : "secondary"}
                    onClick={() => handleChangePeriod(opt.value)}
                    disabled={loading}
                  >
                    {opt.label}
                  </Button>
                ))}
              </InlineStack>
              <Button onClick={() => void fetchSummary(periodDays)} loading={loading}>
                {copy.reload}
              </Button>
            </InlineStack>

            {error ? (
              <Banner tone="critical" title={copy.errorLoad}>
                <p>{error}</p>
              </Banner>
            ) : null}

            {loading && !summary ? (
              <Card>
                <Box padding="800">
                  <InlineStack align="center" gap="300" blockAlign="center">
                    <Spinner size="small" />
                    <Text as="span" tone="subdued">
                      {copy.loading}
                    </Text>
                  </InlineStack>
                </Box>
              </Card>
            ) : summary ? (
              <>
                {/* 1. Barra de KPIs */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                    gap: 12,
                  }}
                >
                  <KpiCard
                    label={copy.kpiSessions}
                    value={String(kpis?.totalSessions ?? 0)}
                    subtext={copy.kpiSessionsSub(formatPercent(kpis?.recommendationRatePercent))}
                  />
                  <KpiCard
                    label={copy.kpiOrders}
                    value={String(kpis?.omafitOrders ?? 0)}
                    subtext={copy.kpiOrdersSub(formatPercent(kpis?.omafitConversionPercent))}
                  />
                  <KpiCard
                    label={copy.kpiRevenue}
                    value={formatAnalyticsCurrency(kpis?.omafitRevenue ?? 0, currency, locale)}
                    subtext={copy.kpiRevenueSub(kpis?.totalOrders)}
                  />
                  <KpiCard
                    label={copy.kpiReturns}
                    value={String(kpis?.returnsCount ?? 0)}
                    subtext={copy.kpiReturnsSub(
                      formatPercent(kpis?.returnsRatePercent),
                      kpis?.returnsDeltaPercent != null ? Number(formatPercent(kpis.returnsDeltaPercent)) : null,
                    )}
                  />
                </div>

                {/* 2. Mapa de calor: Produto × Tamanho */}
                <Card>
                  <BlockStack gap="400">
                    <InlineStack align="space-between" blockAlign="start" wrap gap="300">
                      <BlockStack gap="100">
                        <Text as="h2" variant="headingMd">
                          {copy.heatmapTitle}
                        </Text>
                        <Text as="p" variant="bodySm" tone="subdued">
                          {copy.heatmapSubtitle}
                        </Text>
                      </BlockStack>
                      <InlineStack gap="200" blockAlign="center" wrap>
                        <div style={{ minWidth: 210 }}>
                          <TextField
                            label={copy.heatmapSearchPlaceholder}
                            labelHidden
                            value={heatmapQuery}
                            onChange={setHeatmapQuery}
                            placeholder={copy.heatmapSearchPlaceholder}
                            autoComplete="off"
                            clearButton
                            onClearButtonClick={() => setHeatmapQuery("")}
                          />
                        </div>
                        <InlineStack gap="100">
                          <Button
                            size="slim"
                            variant={heatmapMode === "top15" ? "primary" : "secondary"}
                            onClick={() => setHeatmapMode("top15")}
                          >
                            {copy.heatmapTop15}
                          </Button>
                          <Button
                            size="slim"
                            variant={heatmapMode === "all" ? "primary" : "secondary"}
                            onClick={() => setHeatmapMode("all")}
                          >
                            {copy.heatmapAll} ({heatmap.products?.length || 0})
                          </Button>
                        </InlineStack>
                      </InlineStack>
                    </InlineStack>

                    {visibleHeatmapProducts.length > 0 && heatmap.sizes?.length > 0 ? (
                      <>
                        <div
                          style={{
                            overflowX: "auto",
                            border: "1px solid #E5E7EB",
                            borderRadius: 10,
                          }}
                        >
                          <table
                            style={{
                              width: "100%",
                              borderCollapse: "separate",
                              borderSpacing: 0,
                              fontSize: 13,
                            }}
                          >
                            <thead>
                              <tr>
                                <th
                                  style={{
                                    position: "sticky",
                                    left: 0,
                                    zIndex: 2,
                                    background: "#F9FAFB",
                                    textAlign: "left",
                                    padding: "10px 12px",
                                    borderBottom: "1px solid #E5E7EB",
                                    fontWeight: 600,
                                    color: "#374151",
                                    minWidth: 230,
                                  }}
                                >
                                  {copy.heatmapProductCol}
                                </th>
                                {heatmap.sizes.map((size) => (
                                  <th
                                    key={size}
                                    style={{
                                      background: "#F9FAFB",
                                      textAlign: "center",
                                      padding: "10px 8px",
                                      borderBottom: "1px solid #E5E7EB",
                                      fontWeight: 600,
                                      color: "#374151",
                                      minWidth: 56,
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {size}
                                  </th>
                                ))}
                                <th
                                  style={{
                                    background: "#F9FAFB",
                                    textAlign: "right",
                                    padding: "10px 12px",
                                    borderBottom: "1px solid #E5E7EB",
                                    fontWeight: 600,
                                    color: "#374151",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {copy.heatmapTotalCol}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {visibleHeatmapProducts.map((product) => {
                                const title = product.productTitle || product.productHandle || copy.unnamedProduct;
                                return (
                                  <tr key={product.productId || title}>
                                    <td
                                      style={{
                                        position: "sticky",
                                        left: 0,
                                        zIndex: 1,
                                        background: "#FFFFFF",
                                        padding: "8px 12px",
                                        borderBottom: "1px solid #F3F4F6",
                                        verticalAlign: "middle",
                                      }}
                                    >
                                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                        <ProductThumb src={product.productImageUrl} alt={title} />
                                        <div style={{ minWidth: 0 }}>
                                          <div
                                            title={title}
                                            style={{
                                              fontWeight: 600,
                                              color: "#111827",
                                              whiteSpace: "nowrap",
                                              overflow: "hidden",
                                              textOverflow: "ellipsis",
                                              maxWidth: 200,
                                            }}
                                          >
                                            {title}
                                          </div>
                                          {product.topSize ? (
                                            <div style={{ fontSize: 11, color: "#6B7280", marginTop: 2 }}>
                                              {copy.heatmapTopSizeLabel}: <strong>{product.topSize}</strong>
                                            </div>
                                          ) : null}
                                        </div>
                                      </div>
                                    </td>
                                    {heatmap.sizes.map((size) => {
                                      const cell = product.cells?.[size];
                                      const count = cell?.count || 0;
                                      const pct = cell?.percent ?? 0;
                                      const style = getHeatmapCellStyle(count, heatmap.maxCount);
                                      return (
                                        <td
                                          key={size}
                                          title={`${title} · ${size}: ${count} (${formatPercent(pct, 0) ?? 0}%)`}
                                          style={{
                                            padding: 4,
                                            borderBottom: "1px solid #F3F4F6",
                                            textAlign: "center",
                                            verticalAlign: "middle",
                                          }}
                                        >
                                          <div
                                            style={{
                                              borderRadius: 6,
                                              padding: "6px 4px",
                                              backgroundColor: style.backgroundColor,
                                              color: style.color,
                                              minHeight: 40,
                                              display: "flex",
                                              flexDirection: "column",
                                              alignItems: "center",
                                              justifyContent: "center",
                                              lineHeight: 1.15,
                                            }}
                                          >
                                            <span style={{ fontWeight: count > 0 ? 700 : 400, fontSize: 12 }}>
                                              {count > 0 ? count : "—"}
                                            </span>
                                            {count > 0 ? (
                                              <span style={{ fontSize: 10, color: style.subColor, marginTop: 2 }}>
                                                {formatPercent(pct, 0) ?? "0"}%
                                              </span>
                                            ) : null}
                                          </div>
                                        </td>
                                      );
                                    })}
                                    <td
                                      style={{
                                        padding: "8px 12px",
                                        borderBottom: "1px solid #F3F4F6",
                                        textAlign: "right",
                                        fontWeight: 600,
                                        color: "#111827",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {product.totalRecommendations ?? product.totalSessions ?? 0}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 6, fontSize: 11, color: "#6B7280" }}>
                          <span>{copy.heatmapLegendLow}</span>
                          {["#F6F6F7", "#EEF2FF", "#C7D2FE", "#818CF8", "#4338CA"].map((hex) => (
                            <span
                              key={hex}
                              style={{
                                width: 14,
                                height: 14,
                                borderRadius: 3,
                                backgroundColor: hex,
                                border: "1px solid rgba(0,0,0,0.06)",
                                display: "inline-block",
                              }}
                            />
                          ))}
                          <span>{copy.heatmapLegendHigh}</span>
                        </div>
                      </>
                    ) : (
                      <Text as="p" tone="subdued">
                        {copy.heatmapEmpty}
                      </Text>
                    )}
                  </BlockStack>
                </Card>

                {/* 3. Ranking de Produtos */}
                <Card>
                  <BlockStack gap="400">
                    <BlockStack gap="100">
                      <Text as="h2" variant="headingMd">
                        {copy.rankingTitle}
                      </Text>
                      <Text as="p" variant="bodySm" tone="subdued">
                        {copy.rankingSubtitle}
                      </Text>
                    </BlockStack>

                    {topProducts.length > 0 ? (
                      <div style={{ overflowX: "auto" }}>
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                          <thead>
                            <tr style={{ borderBottom: "1px solid #E5E7EB", color: "#6B7280", textAlign: "left" }}>
                              <th style={{ padding: "8px 10px", fontWeight: 600 }}>{copy.rankingProduct}</th>
                              <th style={{ padding: "8px 10px", fontWeight: 600, textAlign: "right" }}>{copy.rankingSessions}</th>
                              <th style={{ padding: "8px 10px", fontWeight: 600 }}>{copy.rankingTopSize}</th>
                              <th style={{ padding: "8px 10px", fontWeight: 600 }}>{copy.rankingPreferredFit}</th>
                              <th style={{ padding: "8px 10px", fontWeight: 600, textAlign: "right" }}>{copy.rankingOrdersConv}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {topProducts.map((item) => {
                              const title = item.productTitle || item.productHandle || copy.unnamedProduct;
                              const convStr = formatPercent(item.conversionPercent);
                              return (
                                <tr key={item.productId || title} style={{ borderBottom: "1px solid #F3F4F6" }}>
                                  <td style={{ padding: "10px 10px" }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                      <ProductThumb src={item.productImageUrl} alt={title} />
                                      <span style={{ fontWeight: 600, color: "#111827" }}>{title}</span>
                                    </div>
                                  </td>
                                  <td style={{ padding: "10px 10px", textAlign: "right", fontWeight: 600, color: "#111827" }}>
                                    {item.sessions ?? 0}
                                  </td>
                                  <td style={{ padding: "10px 10px", color: "#374151" }}>
                                    {item.topSize ? (
                                      <span>
                                        <strong>{item.topSize}</strong>
                                        {item.topSizePercent != null ? ` (${formatPercent(item.topSizePercent, 0)}%)` : ""}
                                      </span>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                  <td style={{ padding: "10px 10px", color: "#374151" }}>
                                    {formatFitLabel(item.preferredFit, item.preferredFitIndex, copy)}
                                  </td>
                                  <td style={{ padding: "10px 10px", textAlign: "right", color: "#374151" }}>
                                    {item.orders != null ? (
                                      <span>
                                        <strong>{item.orders}</strong>
                                        {convStr != null ? ` (${convStr}%)` : ""}
                                      </span>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <Text as="p" tone="subdued">
                        {copy.rankingEmpty}
                      </Text>
                    )}
                  </BlockStack>
                </Card>

                {/* 4. Perfil do Público (1 bloco compacto) */}
                <Card>
                  <BlockStack gap="400">
                    <BlockStack gap="100">
                      <Text as="h2" variant="headingMd">
                        {copy.audienceTitle}
                      </Text>
                      <Text as="p" variant="bodySm" tone="subdued">
                        {copy.audienceSubtitle(audience?.totalWithProfile ?? 0)}
                      </Text>
                    </BlockStack>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                        gap: 20,
                      }}
                    >
                      {/* Coluna 1: Distribuição de tamanhos */}
                      <div style={{ display: "grid", gap: 10, alignContent: "start" }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>{copy.audienceSizes}</span>
                        {audience?.sizeDistribution?.length > 0 ? (
                          audience.sizeDistribution.slice(0, 8).map((row) => (
                            <MiniBarRow key={row.size} label={row.size} count={row.count} percent={row.percent} />
                          ))
                        ) : (
                          <span style={{ fontSize: 12, color: "#6B7280" }}>{copy.noProfileData}</span>
                        )}
                      </div>

                      {/* Coluna 2: Preferência de ajuste */}
                      <div style={{ display: "grid", gap: 10, alignContent: "start" }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>{copy.audienceFit}</span>
                        {audience?.fitPreferenceDistribution?.length > 0 ? (
                          audience.fitPreferenceDistribution.map((row) => (
                            <MiniBarRow
                              key={row.fit || String(row.fitIndex)}
                              label={formatFitLabel(row.fit, row.fitIndex, copy)}
                              count={row.count}
                              percent={row.percent}
                              barColor="#0EA5E9"
                            />
                          ))
                        ) : (
                          <span style={{ fontSize: 12, color: "#6B7280" }}>{copy.noProfileData}</span>
                        )}
                      </div>

                      {/* Coluna 3: Médias por gênero */}
                      <div style={{ display: "grid", gap: 10, alignContent: "start" }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>{copy.audienceGender}</span>
                        {[
                          { key: "female", label: copy.genderFemale, stats: audience?.byGender?.female },
                          { key: "male", label: copy.genderMale, stats: audience?.byGender?.male },
                        ].map(({ key, label, stats }) => (
                          <div
                            key={key}
                            style={{
                              padding: "10px 12px",
                              borderRadius: 10,
                              background: "#F9FAFB",
                              border: "1px solid #F3F4F6",
                              display: "grid",
                              gap: 4,
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                              <strong style={{ color: "#111827" }}>{label}</strong>
                              <span style={{ color: "#6B7280" }}>
                                {stats?.count ?? 0} ({formatPercent(stats?.percent ?? 0, 0) ?? "0"}%)
                              </span>
                            </div>
                            <div style={{ fontSize: 12, color: "#4B5563" }}>
                              {copy.avgHeight}:{" "}
                              <strong>{stats?.avgHeightCm != null ? `${Math.round(stats.avgHeightCm)} cm` : "—"}</strong>
                              {" · "}
                              {copy.avgWeight}:{" "}
                              <strong>{stats?.avgWeightKg != null ? `${Math.round(stats.avgWeightKg)} kg` : "—"}</strong>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </BlockStack>
                </Card>
              </>
            ) : (
              <Card>
                <Text as="p" tone="subdued">
                  {copy.noData}
                </Text>
              </Card>
            )}
          </BlockStack>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
