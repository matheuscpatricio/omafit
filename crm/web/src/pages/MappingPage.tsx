import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  User,
} from "lucide-react";
import { crmApi } from "../api/client";
import {
  computeBatchCounts,
  normalizeMappingStatus,
  parseMappingInput,
  type NormalizedMappingStatus,
} from "../lib/mappingParser";
import type {
  BrazilRegion,
  CrmUser,
  MappingBatch,
  MappingBatchItem,
} from "../types/crm";

interface MappingPageProps {
  user: CrmUser;
  onOpenDeal: (dealId: string) => void;
}

const REGIONS: BrazilRegion[] = [
  "Sudeste",
  "Sul",
  "Nordeste",
  "Centro-Oeste",
  "Norte",
];

const STATUS_META: Record<
  NormalizedMappingStatus,
  {
    label: string;
    badgeClass: string;
    icon: typeof Clock;
  }
> = {
  queued: {
    label: "Na fila",
    badgeClass: "bg-omafit-bg text-omafit-muted border border-omafit-border",
    icon: Clock,
  },
  processing: {
    label: "Mapeando",
    badgeClass:
      "bg-omafit-accent/15 text-omafit-accent border border-omafit-accent/30",
    icon: Loader2,
  },
  mapped: {
    label: "Mapeada",
    badgeClass:
      "bg-omafit-safe-bg text-omafit-safe-ink border border-omafit-safe-ink/20",
    icon: CheckCircle2,
  },
  duplicate_protected: {
    label: "Carteira protegida",
    badgeClass: "bg-slate-100 text-slate-700 border border-slate-200",
    icon: ShieldAlert,
  },
  opted_out: {
    label: "Não contatar",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-200",
    icon: Ban,
  },
  failed: {
    label: "Erro",
    badgeClass:
      "bg-omafit-error-bg text-omafit-error-ink border border-omafit-error-ink/20",
    icon: AlertTriangle,
  },
};

function formatDateTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getBatchOwnerId(batch: MappingBatch): string | null {
  return batch.owner_user_id ?? batch.owner_id ?? null;
}

function getItemDomain(item: MappingBatchItem): string | null {
  return item.normalized_domain ?? item.domain ?? null;
}

function getItemName(item: MappingBatchItem): string {
  return (
    item.store_name ||
    item.name ||
    getItemDomain(item) ||
    item.raw_input ||
    "Loja sem nome"
  );
}

function getItemInstagram(item: MappingBatchItem): string | null {
  return item.instagram_handle ?? item.instagram ?? null;
}

function getItemSummary(
  item: MappingBatchItem,
  status: NormalizedMappingStatus,
): string {
  if (item.result_summary) return item.result_summary;
  if (item.error_message) return item.error_message;
  if (item.skip_reason) return item.skip_reason;
  if (status === "duplicate_protected") {
    return "Site já cadastrado ou protegido na carteira de outro representante.";
  }
  if (status === "opted_out") {
    return "Loja marcada para não receber contato; bloqueada automaticamente.";
  }
  if (status === "processing") {
    return "Agente analisando site, plataforma e perfil da loja...";
  }
  if (status === "queued") {
    return "Aguardando o agente comercial iniciar o mapeamento.";
  }
  return "—";
}

export function MappingPage({ user, onOpenDeal }: MappingPageProps) {
  const isAdmin = user.role === "admin";
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [batchName, setBatchName] = useState("");
  const [region, setRegion] = useState<string>("");
  const [ownerUserId, setOwnerUserId] = useState<string>(user.id);
  const [rawText, setRawText] = useState("");
  const [importedFileName, setImportedFileName] = useState<string | null>(null);

  const [team, setTeam] = useState<CrmUser[]>([]);
  const [batches, setBatches] = useState<MappingBatch[]>([]);
  const [batchItemsMap, setBatchItemsMap] = useState<
    Record<string, MappingBatchItem[]>
  >({});
  const [expandedBatchIds, setExpandedBatchIds] = useState<
    Record<string, boolean>
  >({});
  const [loadingBatchItems, setLoadingBatchItems] = useState<
    Record<string, boolean>
  >({});

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitBanner, setSubmitBanner] = useState<string | null>(null);

  const parsed = useMemo(() => parseMappingInput(rawText), [rawText]);

  const ownerNames = useMemo(() => {
    const map = new Map<string, string>();
    map.set(user.id, user.name);
    for (const member of team) {
      map.set(member.id, member.name);
    }
    return map;
  }, [team, user.id, user.name]);

  const loadBatchDetails = useCallback(async (batchId: string) => {
    setLoadingBatchItems((prev) => ({ ...prev, [batchId]: true }));
    try {
      const res = await crmApi.getMappingBatch(batchId);
      const items = res.items ?? res.batch?.items ?? [];
      setBatchItemsMap((prev) => ({ ...prev, [batchId]: items }));
      if (res.batch) {
        setBatches((prev) =>
          prev.map((b) => (b.id === batchId ? { ...b, ...res.batch } : b)),
        );
      }
    } catch {
      // Keep existing state on transient error
    } finally {
      setLoadingBatchItems((prev) => ({ ...prev, [batchId]: false }));
    }
  }, []);

  const loadBatches = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const res = await crmApi.listMappingBatches();
        const list = res.batches ?? [];
        setBatches(list);
        const preloaded: Record<string, MappingBatchItem[]> = {};
        for (const b of list) {
          if (b.items && b.items.length > 0) {
            preloaded[b.id] = b.items;
          }
        }
        if (Object.keys(preloaded).length > 0) {
          setBatchItemsMap((prev) => ({ ...prev, ...preloaded }));
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Erro ao carregar lotes de mapeamento.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadBatches(false);
    if (isAdmin) {
      crmApi
        .listTeam()
        .then((res) => setTeam((res.users ?? []).filter((u) => u.active)))
        .catch(() => {});
    }
  }, [isAdmin, loadBatches]);

  const hasActiveBatches = useMemo(
    () =>
      batches.some((b) => {
        const c = computeBatchCounts(b, batchItemsMap[b.id]);
        return c.queued > 0 || c.processing > 0;
      }),
    [batches, batchItemsMap],
  );

  useEffect(() => {
    if (!hasActiveBatches) return undefined;
    const timer = window.setInterval(() => {
      void loadBatches(true);
      for (const [id, isExpanded] of Object.entries(expandedBatchIds)) {
        if (isExpanded) {
          void loadBatchDetails(id);
        }
      }
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [expandedBatchIds, hasActiveBatches, loadBatchDetails, loadBatches]);

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setRawText((prev) => {
        const trimmedPrev = prev.trim();
        const trimmedNext = text.trim();
        if (!trimmedPrev) return trimmedNext;
        return `${trimmedPrev}\n${trimmedNext}`;
      });
      setImportedFileName(file.name);
      setError(null);
    } catch {
      setError("Não foi possível ler a planilha selecionada.");
    } finally {
      e.target.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed.items.length === 0) {
      setError(
        "Cole pelo menos uma loja ou site (1 por linha) ou importe uma planilha.",
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    setSubmitBanner(null);

    try {
      const targetOwnerId = isAdmin ? ownerUserId || user.id : user.id;
      const res = await crmApi.createMappingBatch({
        name: batchName.trim() || undefined,
        region: region || undefined,
        ownerId: targetOwnerId,
        ownerUserId: targetOwnerId,
        rawText: rawText.trim(),
        items: parsed.items,
      });

      const createdBatch = res.batch;
      const createdItems = res.items ?? createdBatch.items ?? [];
      const counts = computeBatchCounts(createdBatch, createdItems);

      setBatches((prev) => [
        createdBatch,
        ...prev.filter((b) => b.id !== createdBatch.id),
      ]);
      if (createdItems.length > 0) {
        setBatchItemsMap((prev) => ({
          ...prev,
          [createdBatch.id]: createdItems,
        }));
      }
      setExpandedBatchIds((prev) => ({ ...prev, [createdBatch.id]: true }));

      const parts: string[] = [];
      if (counts.queued > 0) parts.push(`${counts.queued} na fila do agente`);
      if (counts.duplicate_protected > 0)
        parts.push(`${counts.duplicate_protected} carteira protegida`);
      if (counts.opted_out > 0) parts.push(`${counts.opted_out} não contatar`);
      if (counts.failed > 0) parts.push(`${counts.failed} com erro`);

      setSubmitBanner(
        parts.length > 0
          ? `Lista enviada! Verificação imediata: ${parts.join(", ")}.`
          : `Lote enviado com ${counts.total} loja(s) para o agente comercial.`,
      );

      setBatchName("");
      setRawText("");
      setImportedFileName(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Erro ao enviar lista de lojas para o agente.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const toggleExpandBatch = (batchId: string) => {
    const willExpand = !expandedBatchIds[batchId];
    setExpandedBatchIds((prev) => ({ ...prev, [batchId]: willExpand }));
    if (willExpand) {
      void loadBatchDetails(batchId);
    }
  };

  const handleManualRefresh = () => {
    void loadBatches(true);
    for (const [id, isExpanded] of Object.entries(expandedBatchIds)) {
      if (isExpanded) {
        void loadBatchDetails(id);
      }
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Sparkles className="w-6 h-6 text-omafit-accent" />
            Mapear Lojas
          </h1>
          <p className="text-sm text-omafit-muted mt-1">
            Envie uma lista de lojas para o agente comercial enriquecer, validar
            proteção de carteira e lista de bloqueio, e abrir as oportunidades já no seu funil.
          </p>
        </div>
        <button
          type="button"
          onClick={handleManualRefresh}
          disabled={refreshing || loading}
          className="omafit-btn-secondary self-start sm:self-auto"
        >
          <RefreshCw
            className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`}
          />
          Atualizar fila
        </button>
      </div>

      {/* Submission Form */}
      <form onSubmit={handleSubmit} className="omafit-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Novo lote de mapeamento</h2>
            <p className="text-xs text-omafit-muted mt-0.5">
              Cole 1 loja ou site por linha, ou no formato{" "}
              <code className="px-1.5 py-0.5 rounded bg-omafit-bg text-omafit-ink">
                nome, site, @instagram
              </code>
              .
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              onChange={(e) => void handleImportCsv(e)}
              className="hidden"
              aria-label="Importar planilha"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="omafit-btn-secondary text-xs py-2"
            >
              <FileSpreadsheet className="w-4 h-4 text-omafit-accent" />
              Importar planilha
            </button>
          </div>
        </div>

        <div
          className={`grid grid-cols-1 gap-3 ${
            isAdmin ? "sm:grid-cols-3" : "sm:grid-cols-2"
          }`}
        >
          <div>
            <label
              htmlFor="mapping-batch-name"
              className="block text-xs font-semibold text-omafit-muted mb-1"
            >
              Nome do lote (opcional)
            </label>
            <input
              id="mapping-batch-name"
              type="text"
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="Ex.: Moda feminina SP — Semana 1"
              className="omafit-input"
            />
          </div>

          <div>
            <label
              htmlFor="mapping-batch-region"
              className="block text-xs font-semibold text-omafit-muted mb-1"
            >
              Região (opcional)
            </label>
            <select
              id="mapping-batch-region"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="omafit-input"
            >
              <option value="">Automática / Todas</option>
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          {isAdmin && (
            <div>
              <label
                htmlFor="mapping-batch-owner"
                className="block text-xs font-semibold text-omafit-muted mb-1"
              >
                Representante responsável
              </label>
              <select
                id="mapping-batch-owner"
                value={ownerUserId}
                onChange={(e) => setOwnerUserId(e.target.value)}
                className="omafit-input"
              >
                <option value={user.id}>{user.name} (você)</option>
                {team
                  .filter((m) => m.id !== user.id)
                  .map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                      {member.region ? ` · ${member.region}` : ""}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </div>

        <div>
          <label
            htmlFor="mapping-stores-textarea"
            className="block text-xs font-semibold text-omafit-muted mb-1"
          >
            Lista de lojas (1 por linha)
          </label>
          <textarea
            id="mapping-stores-textarea"
            rows={7}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            placeholder={
              "https://maroni.com.br\nAteliê Sol, ateliesol.com.br, @ateliesol\nmodacarioca.com.br"
            }
            className="omafit-input font-mono text-xs leading-relaxed resize-y"
          />
        </div>

        {error && (
          <div className="rounded-xl bg-omafit-error-bg text-omafit-error-ink px-4 py-3 text-sm font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {submitBanner && (
          <div className="rounded-xl bg-omafit-safe-bg text-omafit-safe-ink px-4 py-3 text-sm font-medium flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{submitBanner}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-omafit-muted">
            <span className="inline-flex items-center gap-1.5 font-semibold text-omafit-ink bg-omafit-bg px-2.5 py-1 rounded-full">
              <Bot className="w-3.5 h-3.5 text-omafit-accent" />
              {parsed.items.length}{" "}
              {parsed.items.length === 1 ? "loja detectada" : "lojas detectadas"}
            </span>
            {parsed.skippedDuplicates > 0 && (
              <span>
                · {parsed.skippedDuplicates}{" "}
                {parsed.skippedDuplicates === 1
                  ? "duplicata ignorada"
                  : "duplicatas ignoradas"}
              </span>
            )}
            {importedFileName && (
              <span className="text-omafit-ink">
                · Planilha carregada: <strong>{importedFileName}</strong>
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || parsed.items.length === 0}
            className="omafit-btn-primary"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Enviando lote...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                Enviar para o Agente
              </>
            )}
          </button>
        </div>
      </form>

      {/* Batches Panel */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">
            Lotes enviados ({batches.length})
          </h2>
          {hasActiveBatches && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-omafit-accent">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Agente processando em segundo plano
            </span>
          )}
        </div>

        {loading ? (
          <div className="omafit-card p-8 text-center text-sm text-omafit-muted">
            Carregando lotes de mapeamento...
          </div>
        ) : batches.length === 0 ? (
          <div className="omafit-card p-8 text-center space-y-1.5">
            <p className="text-sm font-semibold">
              Nenhum lote de mapeamento enviado ainda
            </p>
            <p className="text-xs text-omafit-muted">
              Cole uma lista de lojas acima ou importe uma planilha para o
              agente iniciar o mapeamento automático.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {batches.map((batch) => {
              const items = batchItemsMap[batch.id] ?? batch.items ?? [];
              const counts = computeBatchCounts(batch, items.length > 0 ? items : undefined);
              const doneCount = Math.max(
                0,
                counts.total - counts.queued - counts.processing,
              );
              const progressPct =
                counts.total > 0
                  ? Math.min(100, Math.round((doneCount / counts.total) * 100))
                  : 0;
              const isExpanded = Boolean(expandedBatchIds[batch.id]);
              const isLoadingItems = Boolean(loadingBatchItems[batch.id]);
              const isActive = counts.queued > 0 || counts.processing > 0;
              const ownerId = getBatchOwnerId(batch);
              const ownerDisplay =
                batch.owner_name ||
                (ownerId ? ownerNames.get(ownerId) : null) ||
                null;

              return (
                <div key={batch.id} className="omafit-card overflow-hidden">
                  <div className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm sm:text-base font-bold truncate">
                            {batch.name ||
                              `Lote de ${formatDateTime(batch.created_at)}`}
                          </h3>
                          <span
                            className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                              isActive
                                ? "bg-omafit-accent/15 text-omafit-accent"
                                : "bg-omafit-safe-bg text-omafit-safe-ink"
                            }`}
                          >
                            {isActive ? "Em andamento" : "Concluído"}
                          </span>
                          {batch.region && (
                            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-omafit-bg text-omafit-muted">
                              {batch.region}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-omafit-muted">
                          <span>Criado em {formatDateTime(batch.created_at)}</span>
                          {isAdmin && ownerDisplay && (
                            <span className="inline-flex items-center gap-1">
                              <User className="w-3.5 h-3.5" />
                              {ownerDisplay}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleExpandBatch(batch.id)}
                        className="omafit-btn-secondary text-xs py-2 self-start sm:self-auto"
                      >
                        {isExpanded ? (
                          <>
                            Ocultar lojas
                            <ChevronUp className="w-4 h-4" />
                          </>
                        ) : (
                          <>
                            Ver lojas ({counts.total})
                            <ChevronDown className="w-4 h-4" />
                          </>
                        )}
                      </button>
                    </div>

                    {/* Progress bar */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-omafit-muted">
                          Progresso: {doneCount} de {counts.total} processadas
                        </span>
                        <span className="font-bold text-omafit-ink">
                          {progressPct}%
                        </span>
                      </div>
                      <div
                        className="h-2.5 w-full rounded-full bg-omafit-bg overflow-hidden flex"
                        role="progressbar"
                        aria-valuenow={progressPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        {counts.total > 0 && (
                          <>
                            <div
                              className="h-full bg-omafit-safe-ink transition-all duration-300"
                              style={{
                                width: `${(counts.mapped / counts.total) * 100}%`,
                              }}
                            />
                            <div
                              className="h-full bg-slate-400 transition-all duration-300"
                              style={{
                                width: `${
                                  ((counts.duplicate_protected +
                                    counts.opted_out) /
                                    counts.total) *
                                  100
                                }%`,
                              }}
                            />
                            <div
                              className="h-full bg-omafit-error-ink transition-all duration-300"
                              style={{
                                width: `${(counts.failed / counts.total) * 100}%`,
                              }}
                            />
                            <div
                              className="h-full bg-omafit-accent/70 transition-all duration-300"
                              style={{
                                width: `${
                                  (counts.processing / counts.total) * 100
                                }%`,
                              }}
                            />
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
                        <span className="px-2 py-0.5 rounded-full bg-omafit-safe-bg text-omafit-safe-ink">
                          Mapeadas: {counts.mapped}
                        </span>
                        {counts.processing > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-omafit-accent/15 text-omafit-accent">
                            Mapeando: {counts.processing}
                          </span>
                        )}
                        {counts.queued > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-omafit-bg text-omafit-muted">
                            Na fila: {counts.queued}
                          </span>
                        )}
                        {counts.duplicate_protected > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                            Carteira protegida: {counts.duplicate_protected}
                          </span>
                        )}
                        {counts.opted_out > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800">
                            Não contatar: {counts.opted_out}
                          </span>
                        )}
                        {counts.failed > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-omafit-error-bg text-omafit-error-ink">
                            Erro: {counts.failed}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Expandable store table */}
                  {isExpanded && (
                    <div className="border-t border-omafit-border bg-omafit-bg/35">
                      {isLoadingItems && items.length === 0 ? (
                        <div className="p-5 text-center text-xs text-omafit-muted flex items-center justify-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Carregando lojas do lote...
                        </div>
                      ) : items.length === 0 ? (
                        <div className="p-5 text-center text-xs text-omafit-muted">
                          Nenhuma loja encontrada neste lote.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="border-b border-omafit-border text-[11px] uppercase tracking-wider text-omafit-muted bg-omafit-bg/60">
                                <th className="py-2.5 px-4 font-semibold">
                                  Loja / Site
                                </th>
                                <th className="py-2.5 px-4 font-semibold">
                                  Status
                                </th>
                                <th className="py-2.5 px-4 font-semibold">
                                  Resumo do agente
                                </th>
                                <th className="py-2.5 px-4 font-semibold text-right">
                                  Funil
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-omafit-border/70 text-sm">
                              {items.map((item) => {
                                const status = normalizeMappingStatus(
                                  item.status,
                                );
                                const meta = STATUS_META[status];
                                const StatusIcon = meta.icon;
                                const domain = getItemDomain(item);
                                const storeName = getItemName(item);
                                const ig = getItemInstagram(item);
                                const summary = getItemSummary(item, status);

                                return (
                                  <tr
                                    key={item.id}
                                    className="bg-white/80 hover:bg-white transition"
                                  >
                                    <td className="py-3 px-4 align-top">
                                      <p className="font-semibold text-omafit-ink leading-snug">
                                        {storeName}
                                      </p>
                                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-omafit-muted">
                                        {domain && (
                                          <a
                                            href={`https://${domain}`}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="inline-flex items-center gap-1 hover:text-omafit-accent underline-offset-2 hover:underline"
                                          >
                                            {domain}
                                            <ExternalLink className="w-3 h-3" />
                                          </a>
                                        )}
                                        {ig && (
                                          <span className="text-omafit-muted/90">
                                            {ig}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-3 px-4 align-top whitespace-nowrap">
                                      <span
                                        className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${meta.badgeClass}`}
                                      >
                                        <StatusIcon
                                          className={`w-3.5 h-3.5 ${
                                            status === "processing"
                                              ? "animate-spin"
                                              : ""
                                          }`}
                                        />
                                        {meta.label}
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 align-top text-xs text-omafit-muted max-w-md">
                                      <p className="leading-relaxed">
                                        {summary}
                                      </p>
                                    </td>
                                    <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                                      {item.deal_id ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onOpenDeal(item.deal_id!)
                                          }
                                          className="inline-flex items-center gap-1 text-xs font-semibold text-omafit-accent hover:text-omafit-accent-hover transition"
                                        >
                                          Abrir no funil
                                          <ArrowUpRight className="w-3.5 h-3.5" />
                                        </button>
                                      ) : (
                                        <span className="text-xs text-omafit-muted/60">
                                          —
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
