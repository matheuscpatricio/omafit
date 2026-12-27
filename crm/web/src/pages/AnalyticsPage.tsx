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
import { CHANNEL_LABELS, formatPct } from "../lib/roi";
import type { AnalyticsResponse, OutreachChannel } from "../types/crm";

interface AnalyticsPageProps {
  onSelectRepresentative?: (ownerId: string) => void;
}

type ViewTab = "overview" | "region" | "representative";

const FUNNEL_COLORS = ["#16100a", "#8a5a44", "#d96845", "#e59866", "#1f5c2e"];

export function AnalyticsPage({ onSelectRepresentative }: AnalyticsPageProps) {
  const [period, setPeriod] = useState<"7d" | "30d" | "90d" | "all">("30d");
  const [channel, setChannel] = useState<OutreachChannel | "all">("all");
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

  const goals = data?.targets ?? data?.goals ?? {
    pilots_min: 70,
    pilots_max: 80,
    customers_min: 35,
    customers_max: 40,
  };

  const overview = data?.overview;
  const pilotsProgressPct = overview
    ? Math.min(100, Math.round((overview.pilots / goals.pilots_max) * 100))
    : 0;
  const customersProgressPct = overview
    ? Math.min(
        100,
        Math.round((overview.paying_customers / goals.customers_max) * 100),
      )
    : 0;

  const funnelChartData = overview
    ? [
        {
          stage: "Mapeados",
          total: overview.mapped,
          rate: 100,
        },
        {
          stage: "Qualif. IA",
          total: overview.qualified_by_agent,
          rate: overview.mapped_to_qualified_pct,
        },
        {
          stage: "Demos",
          total: overview.demos,
          rate: overview.qualified_to_demo_pct,
        },
        {
          stage: "Pilotos",
          total: overview.pilots,
          rate: overview.demo_to_pilot_pct,
        },
        {
          stage: "Pagantes",
          total: overview.paying_customers,
          rate: overview.pilot_to_customer_pct,
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Header + Filters */}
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
              setChannel(e.target.value as OutreachChannel | "all")
            }
            className="omafit-input w-auto py-2 text-xs font-medium"
          >
            <option value="all">Todos os canais</option>
            {Object.entries(CHANNEL_LABELS).map(([k, v]) => (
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

      {loading || !data || !overview ? (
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
                  Meta D60 · Pilotos Elegíveis ({goals.pilots_min}–
                  {goals.pilots_max})
                </span>
                <span className="text-omafit-accent">
                  {overview.pilots} / {goals.pilots_max} ({pilotsProgressPct}%)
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
                  Meta D90 · Clientes Pagantes ({goals.customers_min}–
                  {goals.customers_max})
                </span>
                <span className="text-omafit-safe-ink">
                  {overview.paying_customers} / {goals.customers_max} (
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
                value: overview.mapped,
                sub: "Base total no período",
              },
              {
                label: "Qualificados pelo Agente",
                value: overview.qualified_by_agent,
                sub: `${formatPct(overview.mapped_to_qualified_pct)} dos mapeados`,
              },
              {
                label: "Demonstrações",
                value: overview.demos,
                sub: `${formatPct(overview.qualified_to_demo_pct)} dos qualificados`,
              },
              {
                label: "Pilotos",
                value: overview.pilots,
                sub: `${formatPct(overview.demo_to_pilot_pct)} das demos`,
              },
              {
                label: "Clientes Pagantes",
                value: overview.paying_customers,
                sub: `${formatPct(overview.pilot_to_customer_pct)} dos pilotos · ${formatPct(overview.overall_conversion_pct)} geral`,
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
                      <Tooltip
                        formatter={(val: number, name: string) =>
                          name === "rate"
                            ? [formatPct(val), "Conversão da etapa"]
                            : [val, "Lojistas"]
                        }
                      />
                      <Bar dataKey="total" radius={[8, 8, 0, 0]}>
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

              {/* Loss Reasons */}
              <div className="omafit-card p-5 flex flex-col justify-between">
                <div>
                  <h2 className="text-sm font-bold mb-1">
                    Principais Motivos de Perda
                  </h2>
                  <p className="text-xs text-omafit-muted mb-4">
                    Distribuição percentual das objeções registradas no funil.
                  </p>
                  {(data.loss_reasons ?? []).length === 0 ? (
                    <p className="text-xs text-omafit-muted">
                      Nenhuma perda registrada no período.
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {(data.loss_reasons ?? []).map((item) => (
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
                              style={{ width: `${Math.min(100, item.pct)}%` }}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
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
                      data={data.by_region}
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
                      <th className="px-4 py-3 font-semibold">Gargalo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-omafit-border">
                    {data.by_region.map((row) => (
                      <tr key={row.region} className="hover:bg-omafit-bg/30">
                        <td className="px-4 py-3 font-bold text-omafit-ink">
                          {row.region}
                        </td>
                        <td className="px-4 py-3">{row.mapped}</td>
                        <td className="px-4 py-3">
                          {row.qualified_by_agent}{" "}
                          <span className="text-omafit-muted">
                            ({formatPct(row.mapped_to_qualified_pct)})
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {row.demos}{" "}
                          <span className="text-omafit-muted">
                            ({formatPct(row.qualified_to_demo_pct)})
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {row.pilots}{" "}
                          <span className="text-omafit-muted">
                            ({formatPct(row.demo_to_pilot_pct)})
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-omafit-safe-ink">
                          {row.paying_customers}{" "}
                          <span className="opacity-80">
                            ({formatPct(row.pilot_to_customer_pct)})
                          </span>
                        </td>
                        <td className="px-4 py-3 font-bold">
                          {formatPct(row.overall_conversion_pct)}
                        </td>
                        <td className="px-4 py-3 text-omafit-error-ink font-medium">
                          {row.bottleneck_stage} ({row.avg_days_in_bottleneck}d)
                        </td>
                      </tr>
                    ))}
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
                  pipeline filtrado da carteira dele.
                </p>
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.by_representative}
                      margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5dccb" />
                      <XAxis dataKey="owner_name" tick={{ fontSize: 12 }} />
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
                      <th className="px-4 py-3 font-semibold">Parados</th>
                      <th className="px-4 py-3 font-semibold">
                        Principal Perda
                      </th>
                      <th className="px-4 py-3 font-semibold text-right">
                        Carteira
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-omafit-border">
                    {data.by_representative.map((rep) => (
                      <tr key={rep.owner_id} className="hover:bg-omafit-bg/30">
                        <td className="px-4 py-3 font-bold text-omafit-ink">
                          {rep.owner_name}
                        </td>
                        <td className="px-4 py-3">{rep.mapped}</td>
                        <td className="px-4 py-3">{rep.qualified_by_agent}</td>
                        <td className="px-4 py-3">
                          {rep.demos}{" "}
                          <span className="text-omafit-muted">
                            ({formatPct(rep.qualified_to_demo_pct)})
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {rep.pilots}{" "}
                          <span className="text-omafit-muted">
                            ({formatPct(rep.demo_to_pilot_pct)})
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-omafit-safe-ink">
                          {rep.paying_customers}{" "}
                          <span className="opacity-80">
                            ({formatPct(rep.pilot_to_customer_pct)})
                          </span>
                        </td>
                        <td className="px-4 py-3 font-bold">
                          {formatPct(rep.overall_conversion_pct)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full font-semibold ${
                              rep.stalled_deals_count > 0
                                ? "bg-omafit-error-bg text-omafit-error-ink"
                                : "bg-omafit-safe-bg text-omafit-safe-ink"
                            }`}
                          >
                            {rep.stalled_deals_count}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-omafit-muted">
                          {rep.top_loss_reason ?? "—"}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              onSelectRepresentative?.(rep.owner_id)
                            }
                            className="inline-flex items-center gap-1 text-omafit-accent font-semibold hover:underline"
                          >
                            Ver funil
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* BOTTLENECKS & IMPROVEMENT POINTS (Always visible below active tab) */}
          <section className="omafit-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <TrendingDown className="w-5 h-5 text-omafit-error-ink" />
              <div>
                <h2 className="text-sm font-bold">
                  Gargalos &amp; Pontos de Melhoria (Automático)
                </h2>
                <p className="text-xs text-omafit-muted">
                  Maiores quedas de conversão, tempo médio parado por etapa e
                  ações recomendadas para a revisão semanal.
                </p>
              </div>
            </div>

            {data.bottlenecks.length === 0 ? (
              <p className="text-xs text-omafit-muted">
                Sem gargalos críticos detectados neste período.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {data.bottlenecks.map((b, idx) => (
                  <article
                    key={`${b.scope}-${b.scope_label}-${idx}`}
                    className="rounded-xl border border-omafit-error-ink/20 bg-omafit-error-bg/50 p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-omafit-error-ink inline-flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {b.scope_label}
                      </span>
                      <span className="text-xs font-bold text-omafit-error-ink">
                        -{formatPct(b.drop_pct)} queda
                      </span>
                    </div>
                    <p className="text-sm font-bold text-omafit-ink">
                      {b.stage_from} → {b.stage_to}
                    </p>
                    <p className="text-xs text-omafit-muted">
                      Média de <strong>{b.avg_days_stalled} dias</strong> na
                      etapa · <strong>{b.stalled_count}</strong> deals parados.
                    </p>
                    <p className="text-xs text-omafit-ink bg-white/80 rounded-lg p-2.5 border border-omafit-border">
                      <strong>Melhoria:</strong> {b.recommendation}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
