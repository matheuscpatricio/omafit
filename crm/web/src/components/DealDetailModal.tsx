import { useEffect, useState, type FormEvent } from "react";
import {
  Ban,
  Bot,
  Calculator,
  CheckCircle2,
  ExternalLink,
  MessageSquarePlus,
  User,
  Video,
  X,
} from "lucide-react";
import { crmApi } from "../api/client";
import {
  DEAL_STAGES,
  INTERACTION_CHANNEL_LABELS,
  LOSS_REASONS,
  SLIDE4_DEFAULT_ROI_INPUTS,
  calculateRoi,
  formatBrl,
} from "../lib/roi";
import type {
  CrmDeal,
  CrmInteraction,
  DealStage,
  InteractionChannel,
  RoiSimulationInputs,
} from "../types/crm";

interface DealDetailModalProps {
  deal: CrmDeal;
  onClose: () => void;
  onUpdated: (deal: CrmDeal) => void;
}

function hydrateRoiInputs(
  assumptions?: Record<string, unknown> | null,
): RoiSimulationInputs {
  if (!assumptions) return { ...SLIDE4_DEFAULT_ROI_INPUTS };
  const n = (k: string, alt: string, fallback: number) => {
    const v = assumptions[k] ?? assumptions[alt];
    return typeof v === "number" && Number.isFinite(v) ? v : fallback;
  };
  return {
    monthly_revenue_brl: n(
      "monthlyRevenueBrl",
      "monthly_revenue_brl",
      SLIDE4_DEFAULT_ROI_INPUTS.monthly_revenue_brl,
    ),
    monthly_orders: n(
      "monthlyOrders",
      "monthly_orders",
      SLIDE4_DEFAULT_ROI_INPUTS.monthly_orders,
    ),
    avg_ticket_brl: n(
      "avgTicketBrl",
      "avg_ticket_brl",
      SLIDE4_DEFAULT_ROI_INPUTS.avg_ticket_brl,
    ),
    contribution_margin_pct: n(
      "contributionMarginPct",
      "contribution_margin_pct",
      SLIDE4_DEFAULT_ROI_INPUTS.contribution_margin_pct,
    ),
    return_rate_pct: n(
      "returnRatePct",
      "return_rate_pct",
      SLIDE4_DEFAULT_ROI_INPUTS.return_rate_pct,
    ),
    size_return_share_pct: n(
      "sizeReturnSharePct",
      "size_return_share_pct",
      SLIDE4_DEFAULT_ROI_INPUTS.size_return_share_pct,
    ),
    conversion_lift_pct: n(
      "additionalSalesLiftPct",
      "conversion_lift_pct",
      SLIDE4_DEFAULT_ROI_INPUTS.conversion_lift_pct,
    ),
    return_reduction_pct: n(
      "sizeReturnReductionPct",
      "return_reduction_pct",
      SLIDE4_DEFAULT_ROI_INPUTS.return_reduction_pct,
    ),
    omafit_monthly_cost_brl: n(
      "monthlySubscriptionBrl",
      "omafit_monthly_cost_brl",
      SLIDE4_DEFAULT_ROI_INPUTS.omafit_monthly_cost_brl,
    ),
  };
}

export function DealDetailModal({
  deal,
  onClose,
  onUpdated,
}: DealDetailModalProps) {
  const account = deal.account;
  const [stage, setStage] = useState<DealStage>(deal.stage);
  const [lossReason, setLossReason] = useState(deal.loss_reason ?? "");
  const [diagnosis, setDiagnosis] = useState(deal.preliminary_diagnosis ?? "");
  const [roiInputs, setRoiInputs] = useState<RoiSimulationInputs>(() =>
    hydrateRoiInputs(deal.roi_assumptions),
  );
  const [interactions, setInteractions] = useState<CrmInteraction[]>(
    deal.interactions ?? [],
  );
  const [loadingDetails, setLoadingDetails] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [newChannel, setNewChannel] = useState<InteractionChannel>("whatsapp");
  const [newDirection, setNewDirection] = useState<
    "outbound" | "inbound" | "internal"
  >("outbound");
  const [newContent, setNewContent] = useState("");
  const [addingNote, setAddingNote] = useState(false);

  const [optedOut, setOptedOut] = useState(Boolean(account?.opt_out));
  const [optingOut, setOptingOut] = useState(false);

  useEffect(() => {
    let active = true;
    crmApi
      .getDeal(deal.id)
      .then((res) => {
        if (!active) return;
        setInteractions(res.interactions ?? []);
        if (res.deal.preliminary_diagnosis !== undefined) {
          setDiagnosis(res.deal.preliminary_diagnosis ?? "");
        }
        if (res.deal.roi_assumptions) {
          setRoiInputs(hydrateRoiInputs(res.deal.roi_assumptions));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDetails(false);
      });
    return () => {
      active = false;
    };
  }, [deal.id]);

  const roiResult = calculateRoi(roiInputs);

  const handleSaveDeal = async () => {
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      let latest = deal;
      if (stage !== deal.stage) {
        const stageRes = await crmApi.changeDealStage(deal.id, {
          stage,
          lossReason: stage === "lost" ? lossReason || LOSS_REASONS[0] : null,
        });
        latest = { ...stageRes.deal, account: deal.account };
      }
      const roiRes = await crmApi.saveDealRoi(deal.id, roiInputs, diagnosis);
      latest = { ...roiRes.deal, account: deal.account };
      onUpdated(latest);
      setSavedNotice("Diagnóstico, ROI e etapa salvos.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar deal.");
    } finally {
      setSaving(false);
    }
  };

  const handleAddInteraction = async (e: FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    setAddingNote(true);
    try {
      const res = await crmApi.addInteraction(deal.id, {
        channel: newChannel,
        direction: newDirection,
        content: newContent.trim(),
      });
      setInteractions((prev) => [res.interaction, ...prev]);
      setNewContent("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao registrar interação.",
      );
    } finally {
      setAddingNote(false);
    }
  };

  const handleOptOut = async () => {
    if (optedOut) return;
    setOptingOut(true);
    setError(null);
    try {
      const res = await crmApi.registerOptOut(
        deal.account_id,
        "Registrado manualmente na ficha do CRM",
      );
      setOptedOut(true);
      onUpdated({
        ...deal,
        account: res.account ?? (account ? { ...account, opt_out: true } : null),
      });
      setSavedNotice("Opt-out registrado. O agente não contatará mais esta loja.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao registrar opt-out.");
    } finally {
      setOptingOut(false);
    }
  };

  const updateRoiField = (field: keyof RoiSimulationInputs, raw: string) => {
    const num = Number(raw);
    setRoiInputs((prev) => {
      const next = { ...prev, [field]: Number.isFinite(num) ? num : 0 };
      if (field === "monthly_orders" || field === "avg_ticket_brl") {
        next.monthly_revenue_brl = Math.round(
          next.monthly_orders * next.avg_ticket_brl,
        );
      }
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="deal-detail-title"
    >
      <div className="w-full max-w-3xl bg-omafit-bg h-full overflow-y-auto shadow-2xl border-l border-omafit-border p-5 sm:p-7 space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="deal-detail-title" className="text-xl font-bold">
                {account?.name ?? "Lojista"}
              </h2>
              {account?.platform && (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-omafit-ink/10 text-omafit-ink uppercase">
                  {account.platform}
                </span>
              )}
              {account?.region && (
                <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-white border border-omafit-border text-omafit-muted">
                  {account.city ? `${account.city}/` : ""}
                  {account.state_uf} · {account.region}
                </span>
              )}
              {optedOut && (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-omafit-error-bg text-omafit-error-ink">
                  Opt-out ativo
                </span>
              )}
            </div>
            <p className="text-sm text-omafit-muted mt-1">
              {account?.domain ?? "—"}
              {account?.cnpj ? ` · CNPJ ${account.cnpj}` : ""}
            </p>
            {(account?.decision_maker_name ||
              account?.decision_maker_email ||
              account?.decision_maker_phone) && (
              <p className="text-xs text-omafit-muted mt-1">
                Contato: {account.decision_maker_name ?? "—"}{" "}
                {account.decision_maker_email
                  ? `· ${account.decision_maker_email}`
                  : ""}{" "}
                {account.decision_maker_phone
                  ? `· ${account.decision_maker_phone}`
                  : ""}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white border border-omafit-border text-omafit-muted hover:text-omafit-ink"
            aria-label="Fechar ficha"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Google Meet Banner */}
        {deal.meet_url && (
          <div className="rounded-2xl bg-omafit-safe-bg border border-omafit-safe-ink/20 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-omafit-safe-ink">
              <Video className="w-5 h-5 shrink-0" />
              <div>
                <p className="text-sm font-semibold">
                  Demonstração agendada no Google Calendar
                </p>
                {deal.meeting_scheduled_at && (
                  <p className="text-xs opacity-85">
                    {new Date(deal.meeting_scheduled_at).toLocaleString("pt-BR")}
                  </p>
                )}
              </div>
            </div>
            <a
              href={deal.meet_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-omafit-safe-ink text-white px-3.5 py-2 text-xs font-semibold hover:opacity-90"
            >
              Entrar no Google Meet
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-omafit-error-bg border border-omafit-error-ink/20 px-4 py-3 text-sm text-omafit-error-ink">
            {error}
          </div>
        )}

        {savedNotice && (
          <div className="rounded-xl bg-omafit-safe-bg border border-omafit-safe-ink/20 px-4 py-3 text-sm text-omafit-safe-ink flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {savedNotice}
          </div>
        )}

        {/* Stage & Diagnosis */}
        <section className="omafit-card p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="deal-stage-select"
                className="block text-xs font-semibold text-omafit-muted mb-1"
              >
                Etapa do Funil
              </label>
              <select
                id="deal-stage-select"
                value={stage}
                onChange={(e) => setStage(e.target.value as DealStage)}
                className="omafit-input"
              >
                {DEAL_STAGES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            {stage === "lost" && (
              <div>
                <label
                  htmlFor="loss-reason-select"
                  className="block text-xs font-semibold text-omafit-muted mb-1"
                >
                  Motivo da Perda (usado em Gargalos)
                </label>
                <select
                  id="loss-reason-select"
                  value={lossReason}
                  onChange={(e) => setLossReason(e.target.value)}
                  className="omafit-input"
                >
                  <option value="">Selecione o motivo...</option>
                  {LOSS_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="diagnosis-textarea"
              className="block text-xs font-semibold text-omafit-muted mb-1"
            >
              Diagnóstico Preliminar (Agente IA / Comercial)
            </label>
            <textarea
              id="diagnosis-textarea"
              rows={3}
              value={diagnosis}
              onChange={(e) => setDiagnosis(e.target.value)}
              placeholder="Principais dores de tamanho/troca da loja, catálogo, plataforma e prontidão para piloto..."
              className="omafit-input"
            />
          </div>
        </section>

        {/* ROI Calculator (Slide 4) */}
        <section className="omafit-card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Calculator className="w-5 h-5 text-omafit-accent" />
            <div>
              <h3 className="text-sm font-bold">
                Simulador de ROI (Premissas Slide 4)
              </h3>
              <p className="text-xs text-omafit-muted">
                Ajuste com os números reais do lojista durante a qualificação ou
                demo.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                Pedidos / mês
              </label>
              <input
                type="number"
                value={roiInputs.monthly_orders}
                onChange={(e) => updateRoiField("monthly_orders", e.target.value)}
                className="omafit-input text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                Ticket médio (R$)
              </label>
              <input
                type="number"
                value={roiInputs.avg_ticket_brl}
                onChange={(e) => updateRoiField("avg_ticket_brl", e.target.value)}
                className="omafit-input text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                Margem contrib. (%)
              </label>
              <input
                type="number"
                value={roiInputs.contribution_margin_pct}
                onChange={(e) =>
                  updateRoiField("contribution_margin_pct", e.target.value)
                }
                className="omafit-input text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                Plano Omafit (R$/mês)
              </label>
              <input
                type="number"
                value={roiInputs.omafit_monthly_cost_brl}
                onChange={(e) =>
                  updateRoiField("omafit_monthly_cost_brl", e.target.value)
                }
                className="omafit-input text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                Taxa de trocas (%)
              </label>
              <input
                type="number"
                value={roiInputs.return_rate_pct}
                onChange={(e) => updateRoiField("return_rate_pct", e.target.value)}
                className="omafit-input text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                Ganho conversão (%)
              </label>
              <input
                type="number"
                value={roiInputs.conversion_lift_pct}
                onChange={(e) =>
                  updateRoiField("conversion_lift_pct", e.target.value)
                }
                className="omafit-input text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                Redução trocas (%)
              </label>
              <input
                type="number"
                value={roiInputs.return_reduction_pct}
                onChange={(e) =>
                  updateRoiField("return_reduction_pct", e.target.value)
                }
                className="omafit-input text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                Faturamento base
              </label>
              <div className="omafit-input bg-omafit-bg/60 font-semibold">
                {formatBrl(roiResult.monthly_revenue_brl)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="rounded-xl bg-omafit-bg/70 p-3">
              <p className="text-[11px] text-omafit-muted">Margem incremental</p>
              <p className="text-base font-bold text-omafit-ink">
                {formatBrl(roiResult.incremental_margin_brl)}
              </p>
            </div>
            <div className="rounded-xl bg-omafit-bg/70 p-3">
              <p className="text-[11px] text-omafit-muted">Economia em trocas</p>
              <p className="text-base font-bold text-omafit-ink">
                {formatBrl(roiResult.saved_returns_brl)}
              </p>
            </div>
            <div className="rounded-xl bg-omafit-safe-bg p-3">
              <p className="text-[11px] text-omafit-safe-ink">
                Ganho líquido / mês
              </p>
              <p className="text-base font-bold text-omafit-safe-ink">
                {formatBrl(roiResult.net_monthly_gain_brl)}
              </p>
            </div>
            <div className="rounded-xl bg-omafit-ink text-omafit-bg p-3">
              <p className="text-[11px] opacity-80">ROI / Payback</p>
              <p className="text-base font-bold">
                {roiResult.roi_multiple}x · {roiResult.payback_days}d
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={handleOptOut}
              disabled={optedOut || optingOut}
              className="inline-flex items-center gap-1.5 rounded-xl border border-omafit-error-ink/30 bg-omafit-error-bg px-3.5 py-2 text-xs font-semibold text-omafit-error-ink hover:opacity-90 disabled:opacity-50"
            >
              <Ban className="w-3.5 h-3.5" />
              {optedOut
                ? "Opt-out registrado"
                : optingOut
                  ? "Registrando..."
                  : "Registrar Opt-out"}
            </button>

            <button
              type="button"
              onClick={handleSaveDeal}
              disabled={saving}
              className="omafit-btn-primary"
            >
              {saving ? "Salvando..." : "Salvar Diagnóstico, ROI & Etapa"}
            </button>
          </div>
        </section>

        {/* Unified Timeline */}
        <section className="omafit-card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="w-5 h-5 text-omafit-accent" />
            <h3 className="text-sm font-bold">
              Timeline Unificada (Agente IA &amp; Comercial)
            </h3>
          </div>

          <form
            onSubmit={handleAddInteraction}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <select
              value={newChannel}
              onChange={(e) =>
                setNewChannel(e.target.value as InteractionChannel)
              }
              className="omafit-input sm:w-32"
              aria-label="Canal da interação"
            >
              {Object.entries(INTERACTION_CHANNEL_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              value={newDirection}
              onChange={(e) =>
                setNewDirection(
                  e.target.value as "outbound" | "inbound" | "internal",
                )
              }
              className="omafit-input sm:w-32"
              aria-label="Direção da interação"
            >
              <option value="outbound">Enviado</option>
              <option value="inbound">Recebido</option>
              <option value="internal">Nota interna</option>
            </select>
            <input
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="Registrar resumo da call, mensagem ou follow-up..."
              className="omafit-input flex-1"
            />
            <button
              type="submit"
              disabled={addingNote || !newContent.trim()}
              className="omafit-btn-secondary shrink-0"
            >
              Registrar
            </button>
          </form>

          {loadingDetails ? (
            <p className="text-xs text-omafit-muted">Carregando histórico...</p>
          ) : interactions.length === 0 ? (
            <p className="text-xs text-omafit-muted">
              Nenhuma interação registrada ainda neste deal.
            </p>
          ) : (
            <ul className="space-y-3">
              {interactions.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl border border-omafit-border bg-omafit-bg/40 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      {item.author_type === "agent" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                          <Bot className="w-3 h-3" />
                          Agente IA
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-omafit-ink/10 text-omafit-ink">
                          <User className="w-3 h-3" />
                          Comercial
                        </span>
                      )}
                      <span className="text-omafit-muted">
                        {INTERACTION_CHANNEL_LABELS[item.channel] ?? item.channel}{" "}
                        · {item.direction}
                      </span>
                    </div>
                    <span className="text-[11px] text-omafit-muted">
                      {new Date(item.created_at).toLocaleString("pt-BR")}
                    </span>
                  </div>
                  {item.subject && (
                    <p className="text-xs font-semibold text-omafit-ink mb-0.5">
                      {item.subject}
                    </p>
                  )}
                  <p className="text-sm text-omafit-ink whitespace-pre-wrap">
                    {item.content}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
