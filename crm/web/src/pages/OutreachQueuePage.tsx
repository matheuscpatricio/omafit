import { useEffect, useState } from "react";
import {
  Ban,
  Check,
  Mail,
  MessageCircle,
  Send,
  X,
} from "lucide-react";
import { crmApi } from "../api/client";
import type { OutreachQueueItem, OutreachQueueStatus } from "../types/crm";

interface OutreachQueuePageProps {
  onPendingCountChange?: (count: number) => void;
}

export function OutreachQueuePage({
  onPendingCountChange,
}: OutreachQueuePageProps) {
  const [items, setItems] = useState<OutreachQueueItem[]>([]);
  const [statusTab, setStatusTab] = useState<OutreachQueueStatus | "all">(
    "pending_review",
  );
  const [draftEdits, setDraftEdits] = useState<
    Record<string, { subject?: string; body: string }>
  >({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadQueue = async (status: OutreachQueueStatus | "all") => {
    setLoading(true);
    setError(null);
    try {
      const res = await crmApi.listOutreachQueue(status);
      const list = res.items ?? [];
      setItems(list);
      if (status === "pending_review") {
        onPendingCountChange?.(list.length);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Erro ao carregar fila de revisão humana.",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQueue(statusTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusTab]);

  const handleApprove = async (item: OutreachQueueItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      const edit = draftEdits[item.id];
      await crmApi.approveOutreach(item.id, {
        subject: edit?.subject ?? item.subject ?? undefined,
        body: edit?.body ?? item.body,
      });
      setItems((prev) => {
        const next = prev.filter((x) => x.id !== item.id);
        if (statusTab === "pending_review") {
          onPendingCountChange?.(next.length);
        }
        return next;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao aprovar e disparar.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (item: OutreachQueueItem) => {
    setBusyId(item.id);
    setError(null);
    try {
      await crmApi.rejectOutreach(item.id, "Rejeitado na revisão humana");
      setItems((prev) => {
        const next = prev.filter((x) => x.id !== item.id);
        if (statusTab === "pending_review") {
          onPendingCountChange?.(next.length);
        }
        return next;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao rejeitar mensagem.",
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Fila de Revisão Humana
          </h1>
          <p className="text-sm text-omafit-muted">
            Abordagens geradas pelo agente IA (E-mail e WhatsApp) aguardando
            aprovação em 1 clique antes do disparo.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-omafit-border bg-white p-1 self-start">
          {(
            [
              ["pending_review", "Pendentes"],
              ["sent", "Enviados"],
              ["rejected", "Rejeitados"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusTab(key)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                statusTab === key
                  ? "bg-omafit-ink text-omafit-bg"
                  : "text-omafit-muted hover:text-omafit-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-omafit-error-bg border border-omafit-error-ink/20 px-4 py-3 text-sm text-omafit-error-ink">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="omafit-card h-40 animate-pulse bg-white/60" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="omafit-card p-10 text-center space-y-2">
          <Check className="w-8 h-8 text-omafit-safe-ink mx-auto" />
          <p className="font-semibold">Fila limpa nesta aba</p>
          <p className="text-sm text-omafit-muted">
            Quando o agente IA montar uma nova abordagem personalizada, ela
            aparece aqui para sua revisão.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const edit = draftEdits[item.id] ?? {
              subject: item.subject ?? "",
              body: item.body,
            };
            const isBlocked = item.status === "blocked_opt_out";
            return (
              <article key={item.id} className="omafit-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${
                        item.channel === "whatsapp"
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-sky-50 text-sky-800 border border-sky-200"
                      }`}
                    >
                      {item.channel === "whatsapp" ? (
                        <MessageCircle className="w-3.5 h-3.5" />
                      ) : (
                        <Mail className="w-3.5 h-3.5" />
                      )}
                      {item.channel === "whatsapp" ? "WhatsApp" : "E-mail"}
                    </span>
                    <div>
                      <h2 className="text-sm font-bold">{item.company_name}</h2>
                      <p className="text-xs text-omafit-muted">
                        Para: {item.contact_name ? `${item.contact_name} · ` : ""}
                        {item.contact_target}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs text-omafit-muted">
                    {new Date(item.created_at).toLocaleString("pt-BR")}
                  </span>
                </div>

                {isBlocked && (
                  <div className="rounded-xl bg-omafit-error-bg px-3.5 py-2 text-xs font-semibold text-omafit-error-ink flex items-center gap-2">
                    <Ban className="w-4 h-4" />
                    Bloqueado automaticamente por opt-out.
                  </div>
                )}

                {item.channel === "email" && (
                  <div>
                    <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                      Assunto
                    </label>
                    <input
                      value={edit.subject ?? ""}
                      disabled={statusTab !== "pending_review"}
                      onChange={(e) =>
                        setDraftEdits((prev) => ({
                          ...prev,
                          [item.id]: { ...edit, subject: e.target.value },
                        }))
                      }
                      className="omafit-input"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-semibold text-omafit-muted mb-1">
                    Mensagem gerada pelo agente (editável antes do envio)
                  </label>
                  <textarea
                    rows={4}
                    value={edit.body}
                    disabled={statusTab !== "pending_review"}
                    onChange={(e) =>
                      setDraftEdits((prev) => ({
                        ...prev,
                        [item.id]: { ...edit, body: e.target.value },
                      }))
                    }
                    className="omafit-input"
                  />
                </div>

                {statusTab === "pending_review" && !isBlocked && (
                  <div className="flex flex-wrap items-center justify-end gap-2.5">
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleReject(item)}
                      className="omafit-btn-secondary text-omafit-error-ink border-omafit-error-ink/25"
                    >
                      <X className="w-4 h-4" />
                      Rejeitar
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleApprove(item)}
                      className="omafit-btn-primary"
                    >
                      <Send className="w-4 h-4" />
                      {busyId === item.id
                        ? "Disparando..."
                        : "Aprovar e Disparar"}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
