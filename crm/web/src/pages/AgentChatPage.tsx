import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCheck,
  Clock,
  Loader2,
  MessageSquare,
  Pin,
  PinOff,
  RefreshCw,
  Send,
  Users,
} from "lucide-react";
import { crmApi } from "../api/client";
import type {
  AgentChatKey,
  AgentChatMessage,
  AgentMessageStatus,
  CrmUser,
} from "../types/crm";

interface AgentChatPageProps {
  user: CrmUser;
}

interface ChannelOption {
  key: AgentChatKey;
  title: string;
  shortLabel: string;
  subtitle: string;
  placeholder: string;
  initials: string;
}

const CHANNELS: ChannelOption[] = [
  {
    key: "all",
    title: "Todos os agentes",
    shortLabel: "Todos os agentes",
    subtitle: "Orientações gerais válidas para Ronald e Dexter",
    placeholder: "Escreva uma orientação geral para Ronald e Dexter...",
    initials: "T",
  },
  {
    key: "ronald",
    title: "Ronald · Prospecção",
    shortLabel: "Ronald",
    subtitle: "Mapeamento de lojas, pesquisa e primeira abordagem",
    placeholder: "Escreva uma instrução para o Ronald...",
    initials: "R",
  },
  {
    key: "dexter",
    title: "Dexter · Fechamento",
    shortLabel: "Dexter",
    subtitle: "Demonstrações, acompanhamento e fechamento de pilotos",
    placeholder: "Escreva uma instrução para o Dexter...",
    initials: "D",
  },
];

const STATUS_BADGE: Record<
  AgentMessageStatus,
  { label: string; className: string; icon: typeof Clock }
> = {
  pending: {
    label: "Enviada",
    className: "bg-omafit-bg text-omafit-muted border border-omafit-border",
    icon: Clock,
  },
  acknowledged: {
    label: "Lida",
    className:
      "bg-amber-50 text-amber-800 border border-amber-200",
    icon: Check,
  },
  replied: {
    label: "Respondida",
    className:
      "bg-omafit-safe-bg text-omafit-safe-ink border border-omafit-safe-ink/20",
    icon: CheckCheck,
  },
};

function formatTime(iso?: string | null): string {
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

function getAgentDisplayName(msg: AgentChatMessage): string {
  if (msg.sender_name) return msg.sender_name;
  if (msg.sender_type === "partner") return "Sócio";
  if (msg.agent_key === "ronald") return "Ronald · Prospecção";
  if (msg.agent_key === "dexter") return "Dexter · Fechamento";
  return "Agente comercial";
}

function getAgentInitials(msg: AgentChatMessage): string {
  const name = getAgentDisplayName(msg).trim();
  if (name.toLowerCase().startsWith("ronald")) return "R";
  if (name.toLowerCase().startsWith("dexter")) return "D";
  return name.charAt(0).toUpperCase() || "A";
}

export function AgentChatPage({ user }: AgentChatPageProps) {
  const [selectedKey, setSelectedKey] = useState<AgentChatKey>("all");
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState(false);
  const [pinBusyId, setPinBusyId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pinOnSend, setPinOnSend] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const shouldScrollRef = useRef(true);

  const activeChannel = useMemo(
    () => CHANNELS.find((c) => c.key === selectedKey) ?? CHANNELS[0],
    [selectedKey],
  );

  const loadMessages = useCallback(
    async (agentKey: AgentChatKey, silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      setError(null);
      try {
        const res = await crmApi.listAgentMessages(agentKey);
        const list = [...(res.messages ?? [])].sort(
          (a, b) =>
            new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
        );
        setMessages(list);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Não foi possível carregar as mensagens da conversa.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    shouldScrollRef.current = true;
    void loadMessages(selectedKey, false);
  }, [selectedKey, loadMessages]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadMessages(selectedKey, true);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [selectedKey, loadMessages]);

  useEffect(() => {
    if (shouldScrollRef.current && threadEndRef.current) {
      threadEndRef.current.scrollIntoView?.({ behavior: "smooth" });
      shouldScrollRef.current = false;
    }
  }, [messages]);

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.is_pinned),
    [messages],
  );

  const messageById = useMemo(() => {
    const map = new Map<string, AgentChatMessage>();
    for (const m of messages) map.set(m.id, m);
    return map;
  }, [messages]);

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;

    setSending(true);
    setError(null);
    try {
      const res = await crmApi.sendAgentMessage({
        agentKey: selectedKey,
        body: text,
        isPinned: pinOnSend,
      });
      shouldScrollRef.current = true;
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== res.message.id),
        res.message,
      ]);
      setDraft("");
      setPinOnSend(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível enviar a instrução. Tente novamente.",
      );
    } finally {
      setSending(false);
    }
  };

  const handleTogglePin = async (msg: AgentChatMessage) => {
    setPinBusyId(msg.id);
    setError(null);
    try {
      const res = await crmApi.toggleAgentMessagePin(msg.id, !msg.is_pinned);
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, ...res.message } : m)),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível atualizar a orientação fixada.",
      );
    } finally {
      setPinBusyId(null);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <MessageSquare className="w-6 h-6 text-omafit-accent" />
            Agentes
          </h1>
          <p className="text-sm text-omafit-muted mt-1">
            Envie orientações diretas para os agentes comerciais e fixe regras
            ativas para toda a operação.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadMessages(selectedKey, true)}
          disabled={refreshing || loading}
          className="omafit-btn-secondary self-start sm:self-auto"
        >
          <RefreshCw
            className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`}
          />
          Atualizar
        </button>
      </div>

      {/* Main Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Conversation Selector */}
        <aside
          className="lg:col-span-4 omafit-card p-3 space-y-1.5"
          aria-label="Conversas com agentes"
        >
          <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-omafit-muted">
            Conversas
          </p>
          {CHANNELS.map((channel) => {
            const active = channel.key === selectedKey;
            return (
              <button
                key={channel.key}
                type="button"
                onClick={() => setSelectedKey(channel.key)}
                className={`w-full text-left flex items-start gap-3 p-3 rounded-xl transition ${
                  active
                    ? "bg-omafit-ink text-omafit-bg shadow-xs"
                    : "hover:bg-omafit-bg text-omafit-ink"
                }`}
              >
                <span
                  className={`w-9 h-9 rounded-xl shrink-0 inline-flex items-center justify-center font-bold text-sm ${
                    active
                      ? "bg-omafit-accent text-white"
                      : "bg-omafit-bg text-omafit-ink border border-omafit-border"
                  }`}
                >
                  {channel.key === "all" ? (
                    <Users className="w-4 h-4" />
                  ) : (
                    channel.initials
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold leading-snug truncate">
                    {channel.title}
                  </span>
                  <span
                    className={`block text-xs mt-0.5 leading-snug ${
                      active ? "text-omafit-bg/80" : "text-omafit-muted"
                    }`}
                  >
                    {channel.subtitle}
                  </span>
                </span>
              </button>
            );
          })}
        </aside>

        {/* Chat Area */}
        <section className="lg:col-span-8 omafit-card flex flex-col overflow-hidden min-h-[560px] max-h-[75vh]">
          {/* Active Conversation Header */}
          <div className="px-5 py-4 border-b border-omafit-border flex items-center justify-between gap-3 bg-white">
            <div className="min-w-0">
              <h2 className="text-base font-bold truncate">
                {activeChannel.title}
              </h2>
              <p className="text-xs text-omafit-muted truncate">
                {activeChannel.subtitle}
              </p>
            </div>
            <span className="shrink-0 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-omafit-bg text-omafit-muted">
              Exclusivo dos sócios
            </span>
          </div>

          {/* Pinned Guidelines Bar */}
          <div className="px-5 py-3 border-b border-omafit-border bg-omafit-bg/60">
            <div className="flex items-center gap-2 text-xs font-bold text-omafit-ink">
              <Pin className="w-3.5 h-3.5 text-omafit-accent" />
              <span>
                Orientações ativas ({pinnedMessages.length})
              </span>
            </div>
            {pinnedMessages.length === 0 ? (
              <p className="text-xs text-omafit-muted mt-1">
                Nenhuma orientação fixada nesta conversa. Fixe uma mensagem para
                mantê-la sempre ativa para o agente.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {pinnedMessages.map((pm) => (
                  <li
                    key={pm.id}
                    className="flex items-start justify-between gap-3 rounded-xl bg-white border border-omafit-border px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="text-omafit-ink leading-relaxed whitespace-pre-wrap">
                        {pm.body}
                      </p>
                      <p className="text-[11px] text-omafit-muted mt-0.5">
                        Fixada por {pm.sender_name || user.name}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={pinBusyId === pm.id}
                      onClick={() => void handleTogglePin(pm)}
                      className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-omafit-muted hover:text-omafit-ink transition py-0.5"
                    >
                      <PinOff className="w-3.5 h-3.5" />
                      Desafixar
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Error Banner */}
          {error && (
            <div className="mx-5 mt-3 rounded-xl bg-omafit-error-bg text-omafit-error-ink px-4 py-2.5 text-xs font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Message Thread */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-omafit-bg/25">
            {loading ? (
              <div className="h-full flex items-center justify-center py-12 text-sm text-omafit-muted gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                Carregando conversa...
              </div>
            ) : messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center py-12 text-center space-y-1.5">
                <Bot className="w-8 h-8 text-omafit-accent/70" />
                <p className="text-sm font-semibold">
                  Nenhuma instrução enviada ainda
                </p>
                <p className="text-xs text-omafit-muted max-w-sm">
                  Escreva abaixo para direcionar {activeChannel.title.toLowerCase()}{" "}
                  ou definir regras comerciais para o dia a dia.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isPartner = msg.sender_type === "partner";
                const statusInfo =
                  STATUS_BADGE[msg.status] ?? STATUS_BADGE.pending;
                const StatusIcon = statusInfo.icon;
                const repliedTo = msg.reply_to_id
                  ? messageById.get(msg.reply_to_id)
                  : undefined;

                return (
                  <div
                    key={msg.id}
                    className={`flex ${
                      isPartner ? "justify-end" : "justify-start"
                    }`}
                  >
                    <div
                      className={`max-w-[85%] sm:max-w-[78%] rounded-2xl px-4 py-3 space-y-1.5 ${
                        isPartner
                          ? "bg-omafit-ink text-omafit-bg rounded-br-md"
                          : "bg-white border border-omafit-border text-omafit-ink rounded-bl-md shadow-xs"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                          {!isPartner && (
                            <span className="w-6 h-6 rounded-lg bg-omafit-accent/15 text-omafit-accent font-bold text-xs inline-flex items-center justify-center shrink-0">
                              {getAgentInitials(msg)}
                            </span>
                          )}
                          <span
                            className={`text-xs font-semibold truncate ${
                              isPartner
                                ? "text-omafit-bg/90"
                                : "text-omafit-ink"
                            }`}
                          >
                            {isPartner
                              ? msg.sender_name || user.name
                              : getAgentDisplayName(msg)}
                          </span>
                        </div>
                        <span
                          className={`text-[11px] shrink-0 ${
                            isPartner
                              ? "text-omafit-bg/65"
                              : "text-omafit-muted"
                          }`}
                        >
                          {formatTime(msg.created_at)}
                        </span>
                      </div>

                      {repliedTo && (
                        <div className="rounded-lg bg-omafit-bg/70 border-l-2 border-omafit-accent px-2.5 py-1.5 text-[11px] text-omafit-muted">
                          <span className="font-semibold text-omafit-ink">
                            Em resposta a:
                          </span>{" "}
                          {repliedTo.body.length > 100
                            ? `${repliedTo.body.slice(0, 100)}...`
                            : repliedTo.body}
                        </div>
                      )}

                      <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                        {msg.body}
                      </p>

                      {isPartner && (
                        <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${statusInfo.className}`}
                          >
                            <StatusIcon className="w-3 h-3" />
                            {statusInfo.label}
                          </span>

                          <button
                            type="button"
                            disabled={pinBusyId === msg.id}
                            onClick={() => void handleTogglePin(msg)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-omafit-bg/80 hover:text-white transition disabled:opacity-50"
                          >
                            {msg.is_pinned ? (
                              <>
                                <PinOff className="w-3 h-3" />
                                Desafixar
                              </>
                            ) : (
                              <>
                                <Pin className="w-3 h-3" />
                                Fixar orientação
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={threadEndRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={handleSend}
            className="p-4 border-t border-omafit-border bg-white space-y-2.5"
          >
            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={activeChannel.placeholder}
              aria-label="Escrever instrução para o agente"
              className="omafit-input resize-none"
            />
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-omafit-muted cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={pinOnSend}
                  onChange={(e) => setPinOnSend(e.target.checked)}
                  className="rounded border-omafit-border text-omafit-accent focus:ring-omafit-accent"
                />
                <span>Fixar como orientação ativa</span>
              </label>

              <button
                type="submit"
                disabled={sending || !draft.trim()}
                className="omafit-btn-primary py-2"
              >
                {sending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Enviando...
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Enviar instrução
                  </>
                )}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
