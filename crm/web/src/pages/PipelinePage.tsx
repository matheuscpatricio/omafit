import { useEffect, useMemo, useState } from "react";
import {
  Bot,
  Clock,
  ExternalLink,
  Filter,
  Plus,
  Search,
  User,
  Video,
} from "lucide-react";
import { crmApi } from "../api/client";
import { DealDetailModal } from "../components/DealDetailModal";
import { NewAccountModal } from "../components/NewAccountModal";
import {
  ACCOUNT_CHANNEL_LABELS,
  DEAL_STAGES,
  daysSince,
  formatBrl,
} from "../lib/roi";
import type {
  AccountChannel,
  BrazilRegion,
  CrmDeal,
  CrmUser,
  DealStage,
} from "../types/crm";

interface PipelinePageProps {
  user: CrmUser;
  initialOwnerFilter?: string;
  onClearInitialOwnerFilter?: () => void;
  initialDealId?: string;
  onClearInitialDealId?: () => void;
}

const REGIONS: BrazilRegion[] = [
  "Sudeste",
  "Sul",
  "Nordeste",
  "Centro-Oeste",
  "Norte",
];

export function PipelinePage({
  user,
  initialOwnerFilter,
  onClearInitialOwnerFilter,
  initialDealId,
  onClearInitialDealId,
}: PipelinePageProps) {
  const [deals, setDeals] = useState<CrmDeal[]>([]);
  const [team, setTeam] = useState<CrmUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState<AccountChannel | "all">(
    "all",
  );
  const [regionFilter, setRegionFilter] = useState<BrazilRegion | "all">("all");
  const [ownerFilter, setOwnerFilter] = useState<string>(
    initialOwnerFilter || "all",
  );

  const [showNewModal, setShowNewModal] = useState(false);
  const [selectedDeal, setSelectedDeal] = useState<CrmDeal | null>(null);

  useEffect(() => {
    if (initialOwnerFilter) {
      setOwnerFilter(initialOwnerFilter);
    }
  }, [initialOwnerFilter]);

  useEffect(() => {
    if (!initialDealId) return;
    const local = deals.find((d) => d.id === initialDealId);
    if (local) {
      setSelectedDeal(local);
      onClearInitialDealId?.();
      return;
    }
    crmApi
      .getDeal(initialDealId)
      .then((res) => {
        if (res.deal) {
          setSelectedDeal({ ...res.deal, account: res.account ?? res.deal.account });
        }
      })
      .catch(() => {})
      .finally(() => {
        onClearInitialDealId?.();
      });
  }, [deals, initialDealId, onClearInitialDealId]);

  const ownerNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of team) map.set(m.id, m.name);
    map.set(user.id, user.name);
    return map;
  }, [team, user.id, user.name]);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const dealsRes = await crmApi.listDeals({
        ownerUserId: ownerFilter,
      });
      setDeals(dealsRes.deals ?? []);
      if (user.role === "admin") {
        crmApi
          .listTeam()
          .then((r) => setTeam(r.users ?? []))
          .catch(() => {});
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao carregar pipeline.",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerFilter]);

  const filteredDeals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return deals.filter((d) => {
      const acc = d.account;
      if (channelFilter !== "all" && acc?.channel !== channelFilter)
        return false;
      if (regionFilter !== "all" && acc?.region !== regionFilter) return false;
      if (q) {
        const hay = `${acc?.name ?? ""} ${acc?.domain ?? ""} ${acc?.cnpj ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [deals, search, channelFilter, regionFilter]);

  const dealsByStage = useMemo(() => {
    const map: Record<DealStage, CrmDeal[]> = {
      mapped: [],
      qualified: [],
      diagnosis_roi: [],
      meeting_booked: [],
      pilot: [],
      negotiation: [],
      won: [],
      lost: [],
    };
    for (const deal of filteredDeals) {
      if (map[deal.stage]) {
        map[deal.stage].push(deal);
      }
    }
    return map;
  }, [filteredDeals]);

  const handleQuickMove = async (deal: CrmDeal, nextStage: DealStage) => {
    if (deal.stage === nextStage) return;
    const prev = deals;
    setDeals((curr) =>
      curr.map((d) => (d.id === deal.id ? { ...d, stage: nextStage } : d)),
    );
    try {
      const res = await crmApi.changeDealStage(deal.id, { stage: nextStage });
      setDeals((curr) =>
        curr.map((d) =>
          d.id === deal.id ? { ...res.deal, account: deal.account } : d,
        ),
      );
    } catch {
      setDeals(prev);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Pipeline Comercial
          </h1>
          <p className="text-sm text-omafit-muted">
            {user.role === "admin"
              ? "Visão completa da operação comercial e qualificação do agente IA."
              : "Sua carteira protegida de lojistas e oportunidades ativas."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="omafit-btn-primary shrink-0"
        >
          <Plus className="w-4 h-4" />
          Nova Conta / Deal
        </button>
      </div>

      {/* Filters */}
      <div className="omafit-card p-4 flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-omafit-muted absolute left-3.5 top-3" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar loja, domínio ou CNPJ..."
            className="omafit-input pl-10"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-omafit-muted">
            <Filter className="w-3.5 h-3.5" />
            Filtros:
          </span>

          <select
            aria-label="Filtrar por canal"
            value={channelFilter}
            onChange={(e) =>
              setChannelFilter(e.target.value as AccountChannel | "all")
            }
            className="omafit-input w-auto py-2 text-xs"
          >
            <option value="all">Todos os canais</option>
            {Object.entries(ACCOUNT_CHANNEL_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por região"
            value={regionFilter}
            onChange={(e) =>
              setRegionFilter(e.target.value as BrazilRegion | "all")
            }
            className="omafit-input w-auto py-2 text-xs"
          >
            <option value="all">Todas as regiões</option>
            {REGIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          {user.role === "admin" && team.length > 0 && (
            <select
              aria-label="Filtrar por representante"
              value={ownerFilter}
              onChange={(e) => {
                setOwnerFilter(e.target.value);
                if (e.target.value === "all") {
                  onClearInitialOwnerFilter?.();
                }
              }}
              className="omafit-input w-auto py-2 text-xs"
            >
              <option value="all">Toda a equipe</option>
              {team.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-omafit-error-bg border border-omafit-error-ink/20 px-4 py-3 text-sm text-omafit-error-ink">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="omafit-card h-64 animate-pulse bg-white/60"
            />
          ))}
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4 -mx-2 px-2">
          {DEAL_STAGES.map((stage) => {
            const list = dealsByStage[stage.key];
            const totalMrr = list.reduce(
              (acc, d) => acc + (d.estimated_mrr_brl ?? 550),
              0,
            );
            return (
              <section
                key={stage.key}
                className="w-80 shrink-0 flex flex-col rounded-2xl bg-white/70 border border-omafit-border p-3.5"
              >
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${stage.badgeClass}`}
                    >
                      {stage.label}
                    </span>
                    <span className="text-xs font-bold text-omafit-muted">
                      {list.length}
                    </span>
                  </div>
                  <span className="text-[11px] font-semibold text-omafit-muted">
                    {formatBrl(totalMrr)}
                  </span>
                </div>

                <div className="space-y-2.5 flex-1">
                  {list.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-omafit-border p-4 text-center text-xs text-omafit-muted">
                      Sem deals nesta etapa
                    </div>
                  ) : (
                    list.map((deal) => {
                      const days = daysSince(deal.stage_entered_at);
                      const acc = deal.account;
                      const ownerName = deal.owner_user_id
                        ? ownerNames.get(deal.owner_user_id) ?? "Representante"
                        : "Sem dono";
                      return (
                        <article
                          key={deal.id}
                          className="rounded-xl bg-white border border-omafit-border p-3.5 shadow-xs hover:border-omafit-accent/60 transition space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedDeal(deal)}
                              className="text-left min-w-0 flex-1 group"
                            >
                              <h3 className="text-sm font-bold text-omafit-ink group-hover:text-omafit-accent truncate">
                                {acc?.name ?? "Lojista"}
                              </h3>
                              <p className="text-xs text-omafit-muted truncate">
                                {acc?.domain ?? "—"}
                              </p>
                            </button>
                            {acc?.platform && (
                              <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md bg-omafit-bg text-omafit-muted shrink-0">
                                {acc.platform}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            {deal.qualified_by === "agent" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                                <Bot className="w-3 h-3" />
                                Agente IA
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-stone-100 text-stone-700 font-medium">
                                <User className="w-3 h-3" />
                                Comercial
                              </span>
                            )}
                            {acc?.region && (
                              <span className="px-2 py-0.5 rounded-full bg-omafit-bg text-omafit-muted">
                                {acc.state_uf ?? acc.region}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-0.5 text-omafit-muted ml-auto">
                              <Clock className="w-3 h-3" />
                              {days}d
                            </span>
                          </div>

                          {deal.meet_url && (
                            <a
                              href={deal.meet_url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-between gap-2 rounded-lg bg-omafit-safe-bg border border-omafit-safe-ink/20 px-2.5 py-1.5 text-xs font-semibold text-omafit-safe-ink hover:opacity-90"
                            >
                              <span className="inline-flex items-center gap-1.5 truncate">
                                <Video className="w-3.5 h-3.5 shrink-0" />
                                Google Meet
                              </span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          )}

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-omafit-border/60">
                            <span className="text-[11px] text-omafit-muted truncate">
                              {ownerName}
                            </span>
                            <select
                              aria-label={`Mover ${acc?.name ?? "deal"} de etapa`}
                              value={deal.stage}
                              onChange={(e) =>
                                handleQuickMove(
                                  deal,
                                  e.target.value as DealStage,
                                )
                              }
                              className="text-[11px] rounded-lg border border-omafit-border bg-omafit-bg/50 px-2 py-1 text-omafit-ink focus:outline-none focus:border-omafit-accent"
                            >
                              {DEAL_STAGES.map((s) => (
                                <option key={s.key} value={s.key}>
                                  {s.shortLabel}
                                </option>
                              ))}
                            </select>
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {showNewModal && (
        <NewAccountModal
          onClose={() => setShowNewModal(false)}
          onCreated={(deal) => setDeals((prev) => [deal, ...prev])}
        />
      )}

      {selectedDeal && (
        <DealDetailModal
          deal={selectedDeal}
          onClose={() => setSelectedDeal(null)}
          onUpdated={(updated) => {
            setDeals((prev) =>
              prev.map((d) => (d.id === updated.id ? updated : d)),
            );
            setSelectedDeal(updated);
          }}
        />
      )}
    </div>
  );
}
