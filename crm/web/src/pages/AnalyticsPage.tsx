import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  MapPin,
  Target,
  TrendingDown,
  Users,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { crmApi } from "../api/client";
import { ACCOUNT_CHANNEL_LABELS, formatPct } from "../lib/roi";
import type { AccountChannel, AnalyticsResponse } from "../types/crm";

interface AnalyticsPageProps {
  onSelectRepresentative?: (ownerId: string) => void;
}

type ViewTab = "overview" | "region" | "representative";

const FUNNEL_COLORS = ["#16100a", "#8a5a44", "#d96845", "#e59866", "#1f5c2e"];

export function AnalyticsPage({ onSelectRepresentative }: AnalyticsPageProps) {
  const [period, setPeriod] = useState<"7d" | "30d" | "90d" | "all">("30d");
  const [channel, setChannel] = useState<AccountChannel | "all">("all");
  const [tab, setTab] = useState<ViewTab>("overview");
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    crmApi
      .getAnalytics({ period, channel })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Erro ao carregar análise comercial.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [period, channel]);

  const counts = data?.overall.counts;
  const conv = data?.overall.conversionPct;
  const d90 = data?.overall.targets?.find((t) => t.key === "d90");
  const pilotsMin = d90?.targets.pilots?.[0] ?? 70;
  const pilotsMax = d90?.targets.pilots?.[1] ?? 80;
  const customersMin = d90?.targets.paying_customers?.[0] ?? 35;
  const customersMax = d90?.targets.paying_customers?.[1] ?? 40;

  const pilotsProgressPct = counts
    ? Math.min(100, Math.round((counts.pilots / pilotsMax) * 100))
    : 0;
  const customersProgressPct = counts
    ? Math.min(100, Math.round((counts.paying_customers / customersMax) * 100))
    : 0;

  const funnelChartData =
    counts && conv
      ? [
          { stage: "Mapeados", total: counts.mapped, rate: 100 },
          {
            stage: "Qualif. IA",
            total: counts.qualified_by_agent,
            rate: conv.mapped_to_qualified_by_agent ?? 0,
          },
          {
            stage: "Demos",
            total: counts.demos,
            rate: conv.qualified_by_agent_to_demos ?? 0,
          },
          {
            stage: "Pilotos",
            total: counts.pilots,
            rate: conv.demos_to_pilots ?? 0,
          },
          {
            stage: "Pagantes",
            total: counts.paying_customers,
            rate: conv.pilots_to_paying_customers ?? 0,
          },
        ]
      : [];

  const regionChartData = (data?.byRegion ?? []).map((r) => ({
    region: r.region,
    mapped: r.counts.mapped,
    qualified_by_agent: r.counts.qualified_by_agent,
    demos: r.counts.demos,
    pilots: r.counts.pilots,
    paying_customers: r.counts.paying_customers,
  }));

  const repChartData = (data?.byRepresentative ?? []).map((rep) => ({
    name: rep.name,
    qualified_by_agent: rep.counts.qualified_by_agent,
    demos: rep.counts.demos,
    pilots: rep.counts.pilots,
    paying_customers: rep.counts.paying_customers,
  }));

  const regionDropMap = new Map(
    (data?.bottlenecks.byRegion ?? []).map((r) => [r.region, r.biggestDrop]),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Análise Comercial (Sócio)
          </h1>
          <p className="text-sm text-omafit-muted">
            Funil completo de aquisição, conversão por região, desempenho por
            representante, gargalos e pontos de melhoria.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Período da análise"
            value={period}
            onChange={(e) =>
              setPeriod(e.target.value as "7d" | "30d" | "90d" | "all")
            }
            className="omafit-input w-auto py-2 text-xs font-medium"
          >
            <option value="7d">Últimos 7 dias</option>
            <option value="30d">Últimos 30 dias</option>
            <option value="90d">Últimos 90 dias (Plano)</option>
            <option value="all">Todo o período</option>
          </select>

          <select
            aria-label="Canal da análise"
            value={channel}
            onChange={(e) =>
              setChannel(e.target.value as AccountChannel | "all")
            }
            className="omafit-input w-auto py-2 text-xs font-medium"
          >
            <option value="all">Todos os canais</option>
            {Object.entries(ACCOUNT_CHANNEL_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-omafit-error-bg border border-omafit-error-ink/20 px-4 py-3 text-sm text-omafit-error-ink">
          {error}
        </div>
      )}

      {loading || !data || !counts || !conv ? (
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map((n) => (
            <div
              key={n}
              className="omafit-card h-28 animate-pulse bg-white/60"
            />
          ))}
        </div>
      ) : (
        <>
          {/* 90-Day Goals Banner */}
          <section className="omafit-card p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-omafit-ink">
                  <Target className="w-4 h-4 text-omafit-accent" />
                  Meta D60 · Pilotos Elegíveis ({pilotsMin}–{pilotsMax})
                </span>
                <span className="text-omafit-accent">
                  {counts.pilots} / {pilotsMax} ({pilotsProgressPct}%)
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-omafit-bg overflow-hidden">
                <div
                  className="h-full rounded-full bg-omafit-accent transition-all"
                  style={{ width: `${pilotsProgressPct}%` }}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs font-semibold mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-omafit-ink">
                  <Target className="w-4 h-4 text-omafit-safe-ink" />
                  Meta D90 · Clientes Pagantes ({customersMin}–{customersMax})
                </span>
                <span className="text-omafit-safe-ink">
                  {counts.paying_customers} / {customersMax} (
                  {customersProgressPct}%)
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-omafit-bg overflow-hidden">
                <div
                  className="h-full rounded-full bg-omafit-safe-ink transition-all"
                  style={{ width: `${customersProgressPct}%` }}
                />
              </div>
            </div>
          </section>

          {/* 5 Funnel KPI Cards */}
          <section
            aria-label="Indicadores do funil"
            className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3.5"
          >
            {[
              {
                label: "Lojistas Mapeados",
                value: counts.mapped,
                sub: "Base total no período",
              },
              {
                label: "Qualificados pelo Agente",
                value: counts.qualified_by_agent,
                sub: `${formatPct(conv.mapped_to_qualified_by_agent)} dos mapeados`,
              },
              {
                label: "Demonstrações",
                value: counts.demos,
                sub: `${formatPct(conv.qualified_by_agent_to_demos)} dos qualificados`,
              },
              {
                label: "Pilotos",
                value: counts.pilots,
                sub: `${formatPct(conv.demos_to_pilots)} das demos`,
              },
              {
                label: "Clientes Pagantes",
                value: counts.paying_customers,
                sub: `${formatPct(conv.pilots_to_paying_customers)} dos pilotos · ${formatPct(conv.overall)} geral`,
              },
            ].map((kpi, idx) => (
              <div key={kpi.label} className="omafit-card p-4">
                <p className="text-xs font-semibold text-omafit-muted">
                  {kpi.label}
                </p>
                <p
                  className="text-3xl font-bold tracking-tight mt-1"
                  style={{ color: FUNNEL_COLORS[idx] }}
                >
                  {kpi.value}
                </p>
                <p className="text-[11px] text-omafit-muted mt-1">{kpi.sub}</p>
              </div>
            ))}
          </section>

          {/* View Switcher */}
          <div className="inline-flex rounded-xl border border-omafit-border bg-white p-1">
            {(
              [
                ["overview", "Visão Geral", BarChart3],
                ["region", "Por Região", MapPin],
                ["representative", "Por Representante", Users],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold transition ${
                  tab === key
                    ? "bg-omafit-ink text-omafit-bg"
                    : "text-omafit-muted hover:text-omafit-ink"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          {/* TAB 1: VISÃO GERAL */}
          {tab === "overview" && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
              <div className="omafit-card p-5 xl:col-span-2">
                <h2 className="text-sm font-bold mb-1">
                  Funil Geral &amp; Passagem entre Etapas
                </h2>
                <p className="text-xs text-omafit-muted mb-4">
                  Volume absoluto por estágio do plano comercial.
                </p>
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={funnelChartData}
                      margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5dccb" />
                      <XAxis dataKey="stage" tick={{ fontSize: 12 }} />
                      <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                      <Tooltip />
                      <Bar dataKey="total" name="Lojistas" radius={[8, 8, 0, 0]}>
                        {funnelChartData.map((_, index) => (
                          <Cell
                            key={`cell-${index}`}
                            fill={FUNNEL_COLORS[index % FUNNEL_COLORS.length]}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="omafit-card p-5">
                <h2 className="text-sm font-bold mb-1">
                  Principais Motivos de Perda
                </h2>
                <p className="text-xs text-omafit-muted mb-4">
                  Distribuição percentual das objeções registradas no funil.
                </p>
                {data.bottlenecks.topLossReasons.length === 0 ? (
                  <p className="text-xs text-omafit-muted">
                    Nenhuma perda registrada no período.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {data.bottlenecks.topLossReasons.map((item) => (
                      <li key={item.reason} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-omafit-ink">
                            {item.reason}
                          </span>
                          <span className="font-semibold text-omafit-muted">
                            {item.count} ({formatPct(item.pct)})
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-omafit-bg overflow-hidden">
                          <div
                            className="h-full rounded-full bg-omafit-accent"
                            style={{ width: `${Math.min(100, item.pct ?? 0)}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: POR REGIÃO */}
          {tab === "region" && (
            <div className="space-y-5">
              <div className="omafit-card p-5">
                <h2 className="text-sm font-bold mb-1">
                  Desempenho por Região do Brasil
                </h2>
                <p className="text-xs text-omafit-muted mb-4">
                  Comparativo de volume nas 5 etapas por região geográfica.
                </p>
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={regionChartData}
                      margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5dccb" />
                      <XAxis dataKey="region" tick={{ fontSize: 12 }} />
                      <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="mapped" name="Mapeados" fill="#16100a" />
                      <Bar
                        dataKey="qualified_by_agent"
                        name="Qualif. IA"
                        fill="#8a5a44"
                      />
                      <Bar dataKey="demos" name="Demos" fill="#d96845" />
                      <Bar dataKey="pilots" name="Pilotos" fill="#e59866" />
                      <Bar
                        dataKey="paying_customers"
                        name="Pagantes"
                        fill="#1f5c2e"
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="omafit-card overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-omafit-bg/70 text-omafit-muted uppercase text-[11px]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Região</th>
                      <th className="px-4 py-3 font-semibold">Mapeados</th>
                      <th className="px-4 py-3 font-semibold">Qualif. IA (%)</th>
                      <th className="px-4 py-3 font-semibold">Demos (%)</th>
                      <th className="px-4 py-3 font-semibold">Pilotos (%)</th>
                      <th className="px-4 py-3 font-semibold">Pagantes (%)</th>
                      <th className="px-4 py-3 font-semibold">Conv. Total</th>
                      <th className="px-4 py-3 font-semibold">Maior Gargalo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-omafit-border">
                    {data.byRegion.map((row) => {
                      const drop = regionDropMap.get(row.region);
                      return (
                        <tr key={row.region} className="hover:bg-omafit-bg/30">
                          <td className="px-4 py-3 font-bold text-omafit-ink">
                            {row.region}
                          </td>
                          <td className="px-4 py-3">{row.counts.mapped}</td>
                          <td className="px-4 py-3">
                            {row.counts.qualified_by_agent}{" "}
                            <span className="text-omafit-muted">
                              (
                              {formatPct(
                                row.conversionPct.mapped_to_qualified_by_agent,
                              )}
                              )
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {row.counts.demos}{" "}
                            <span className="text-omafit-muted">
                              (
                              {formatPct(
                                row.conversionPct.qualified_by_agent_to_demos,
                              )}
                              )
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            {row.counts.pilots}{" "}
                            <span className="text-omafit-muted">
                              ({formatPct(row.conversionPct.demos_to_pilots)})
                            </span>
                          </td>
                          <td className="px-4 py-3 font-semibold text-omafit-safe-ink">
                            {row.counts.paying_customers}{" "}
                            <span className="opacity-80">
                              (
                              {formatPct(
                                row.conversionPct.pilots_to_paying_customers,
                              )}
                              )
                            </span>
                          </td>
                          <td className="px-4 py-3 font-bold">
                            {formatPct(row.conversionPct.overall)}
                          </td>
                          <td className="px-4 py-3 text-omafit-error-ink font-medium">
                            {drop
                              ? `${drop.fromLabel} → ${drop.toLabel} (-${formatPct(drop.dropPct)})`
                              : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: POR REPRESENTANTE */}
          {tab === "representative" && (
            <div className="space-y-5">
              <div className="omafit-card p-5">
                <h2 className="text-sm font-bold mb-1">
                  Desempenho Individual por Representante
                </h2>
                <p className="text-xs text-omafit-muted mb-4">
                  Clique em um representante na tabela abaixo para abrir o
                  funil filtrado da carteira dele.
                </p>
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={repChartData}
                      margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5dccb" />
                      <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                      <YAxis tick={{ fontSize: 12 }} allowDecimals={false} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar
                        dataKey="qualified_by_agent"
                        name="Qualif. IA"
                        fill="#8a5a44"
                      />
                      <Bar dataKey="demos" name="Demos" fill="#d96845" />
                      <Bar dataKey="pilots" name="Pilotos" fill="#e59866" />
                      <Bar
                        dataKey="paying_customers"
                        name="Pagantes"
                        fill="#1f5c2e"
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="omafit-card overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-omafit-bg/70 text-omafit-muted uppercase text-[11px]">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Representante</th>
                      <th className="px-4 py-3 font-semibold">Mapeados</th>
                      <th className="px-4 py-3 font-semibold">Qualif. IA</th>
                      <th className="px-4 py-3 font-semibold">Demos (%)</th>
                      <th className="px-4 py-3 font-semibold">Pilotos (%)</th>
                      <th className="px-4 py-3 font-semibold">Pagantes (%)</th>
                      <th className="px-4 py-3 font-semibold">Conv. Total</th>
                      <th className="px-4 py-3 font-semibold">
                        Principal Perda
                      </th>
                      <th className="px-4 py-3 font-semibold text-right">
                        Carteira
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-omafit-border">
                    {data.byRepresentative.map((rep) => (
                      <tr
                        key={rep.ownerUserId ?? rep.name}
                        className="hover:bg-omafit-bg/30"
                      >
                        <td className="px-4 py-3 font-bold text-omafit-ink">
                          {rep.name}
                        </td>
                        <td className="px-4 py-3">{rep.counts.mapped}</td>
                        <td className="px-4 py-3">
                          {rep.counts.qualified_by_agent}
                        </td>
                        <td className="px-4 py-3">
                          {rep.counts.demos}{" "}
                          <span className="text-omafit-muted">
                            (
                            {formatPct(
                              rep.conversionPct.qualified_by_agent_to_demos,
                            )}
                            )
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {rep.counts.pilots}{" "}
                          <span className="text-omafit-muted">
                            ({formatPct(rep.conversionPct.demos_to_pilots)})
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-omafit-safe-ink">
                          {rep.counts.paying_customers}{" "}
                          <span className="opacity-80">
                            (
                            {formatPct(
                              rep.conversionPct.pilots_to_paying_customers,
                            )}
                            )
                          </span>
                        </td>
                        <td className="px-4 py-3 font-bold">
                          {formatPct(rep.conversionPct.overall)}
                        </td>
                        <td className="px-4 py-3 text-omafit-muted">
                          {rep.topLossReasons[0]?.reason ?? "—"}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {rep.ownerUserId && (
                            <button
                              type="button"
                              onClick={() =>
                                onSelectRepresentative?.(rep.ownerUserId!)
                              }
                              className="inline-flex items-center gap-1 text-omafit-accent font-semibold hover:underline"
                            >
                              Ver funil
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* BOTTLENECKS & IMPROVEMENT POINTS */}
          <section className="omafit-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <TrendingDown className="w-5 h-5 text-omafit-error-ink" />
              <div>
                <h2 className="text-sm font-bold">
                  Gargalos &amp; Pontos de Melhoria (Automático)
                </h2>
                <p className="text-xs text-omafit-muted">
                  Maiores quedas de conversão, oportunidades paradas há mais de{" "}
                  {data.bottlenecks.staleDeals.thresholdDays} dias e ações
                  recomendadas para a revisão semanal.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {data.bottlenecks.biggestDrop && (
                <article className="rounded-xl border border-omafit-error-ink/20 bg-omafit-error-bg/50 p-4 space-y-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-omafit-error-ink inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Maior Queda do Funil
                  </span>
                  <p className="text-sm font-bold text-omafit-ink">
                    {data.bottlenecks.biggestDrop.fromLabel} →{" "}
                    {data.bottlenecks.biggestDrop.toLabel}
                  </p>
                  <p className="text-xs text-omafit-error-ink font-semibold">
                    -{formatPct(data.bottlenecks.biggestDrop.dropPct)} (
                    {data.bottlenecks.biggestDrop.lost} lojistas perdidos na
                    passagem)
                  </p>
                </article>
              )}

              <article className="rounded-xl border border-omafit-border bg-omafit-bg/50 p-4 space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-omafit-muted">
                  Oportunidades Paradas (&gt;{data.bottlenecks.staleDeals.thresholdDays}
                  d)
                </span>
                <p className="text-2xl font-bold text-omafit-ink">
                  {data.bottlenecks.staleDeals.count}
                </p>
                <p className="text-xs text-omafit-muted">
                  {data.bottlenecks.slowestStage
                    ? `Etapa mais lenta: ${data.bottlenecks.slowestStage.stage} (${data.bottlenecks.slowestStage.avgDays}d em média)`
                    : "Tempo médio dentro do prazo"}
                </p>
              </article>

              <article className="rounded-xl border border-omafit-border bg-white p-4 space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-omafit-accent">
                  Pontos de Melhoria Recomendados
                </span>
                <ul className="space-y-1.5 text-xs text-omafit-ink list-disc pl-4">
                  {data.bottlenecks.suggestions.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </article>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
