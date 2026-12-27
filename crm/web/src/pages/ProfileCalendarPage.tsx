import { useEffect, useState } from "react";
import { Calendar, CheckCircle2, Clock, Link2, Unlink } from "lucide-react";
import { crmApi } from "../api/client";
import type {
  BusinessHoursConfig,
  CalendarConnection,
  CrmUser,
} from "../types/crm";

interface ProfileCalendarPageProps {
  user: CrmUser;
  initialCalendar?: CalendarConnection | null;
}

const WEEK_DAYS = [
  { id: 1, label: "Seg" },
  { id: 2, label: "Ter" },
  { id: 3, label: "Qua" },
  { id: 4, label: "Qui" },
  { id: 5, label: "Sex" },
  { id: 6, label: "Sáb" },
  { id: 0, label: "Dom" },
];

const DEFAULT_HOURS: BusinessHoursConfig = {
  days: [1, 2, 3, 4, 5],
  start: "09:00",
  end: "18:00",
  timezone: "America/Sao_Paulo",
  slotMinutes: 30,
};

export function ProfileCalendarPage({
  user,
  initialCalendar,
}: ProfileCalendarPageProps) {
  const [calendar, setCalendar] = useState<CalendarConnection>(
    initialCalendar ?? {
      connected: Boolean(user.calendar_connected),
      calendarEmail: user.calendar_email ?? null,
      businessHours: DEFAULT_HOURS,
    },
  );
  const [hours, setHours] = useState<BusinessHoursConfig>(
    initialCalendar?.businessHours ??
      initialCalendar?.business_hours ??
      DEFAULT_HOURS,
  );
  const [connecting, setConnecting] = useState(false);
  const [savingHours, setSavingHours] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const calParam = params.get("calendar");
    if (calParam === "connected") {
      setNotice("Google Calendar conectado com sucesso!");
    } else if (calParam === "error") {
      setError(
        `Falha ao conectar Google Calendar (${params.get("code") ?? "OAUTH_FAILED"}).`,
      );
    }

    crmApi
      .getMe()
      .then((res) => {
        if (res.calendar) {
          setCalendar(res.calendar);
          const bh =
            res.calendar.businessHours ?? res.calendar.business_hours;
          if (bh) setHours(bh);
        }
      })
      .catch(() => {});
  }, []);

  const calendarEmail = calendar.calendarEmail ?? calendar.calendar_email;

  const handleConnect = async () => {
    setConnecting(true);
    setError(null);
    try {
      const res = await crmApi.getCalendarConnectUrl();
      if (res.url) {
        window.location.href = res.url;
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível iniciar a conexão com o Google Calendar.",
      );
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setError(null);
    setNotice(null);
    try {
      await crmApi.disconnectCalendar();
      setCalendar((prev) => ({
        ...prev,
        connected: false,
        calendarEmail: null,
        calendar_email: null,
      }));
      setNotice("Google Calendar desconectado da sua conta.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao desconectar agenda.",
      );
    } finally {
      setDisconnecting(false);
    }
  };

  const toggleDay = (dayId: number) => {
    setHours((prev) => ({
      ...prev,
      days: prev.days.includes(dayId)
        ? prev.days.filter((d) => d !== dayId)
        : [...prev.days, dayId].sort(),
    }));
  };

  const handleSaveHours = async () => {
    setSavingHours(true);
    setError(null);
    setNotice(null);
    try {
      const res = await crmApi.updateCalendarWorkingHours(hours);
      setCalendar((prev) => ({
        ...prev,
        businessHours: res.businessHours,
      }));
      setNotice("Horário comercial atualizado para agendamentos do agente.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao salvar horário comercial.",
      );
    } finally {
      setSavingHours(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Perfil &amp; Google Calendar
        </h1>
        <p className="text-sm text-omafit-muted">
          Conecte sua agenda para o agente IA consultar horários livres reais e
          agendar demonstrações com link automático do Google Meet.
        </p>
      </div>

      {error && (
        <div className="rounded-xl bg-omafit-error-bg border border-omafit-error-ink/20 px-4 py-3 text-sm text-omafit-error-ink">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl bg-omafit-safe-bg border border-omafit-safe-ink/20 px-4 py-3 text-sm text-omafit-safe-ink flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {notice}
        </div>
      )}

      <section className="omafit-card p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-xl bg-omafit-bg flex items-center justify-center text-omafit-accent shrink-0">
              <Calendar className="w-5 h-5" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold">Google Calendar</h2>
                <span
                  className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                    calendar.connected
                      ? "bg-omafit-safe-bg text-omafit-safe-ink"
                      : "bg-stone-100 text-stone-600"
                  }`}
                >
                  {calendar.connected ? "Conectado" : "Não conectado"}
                </span>
              </div>
              <p className="text-xs text-omafit-muted mt-1">
                {calendar.connected && calendarEmail
                  ? `Agenda ativa: ${calendarEmail} (escopos freeBusy + eventos com Google Meet)`
                  : "Ao conectar, o agente comercial agenda demos diretamente na sua agenda sem conflito de horário."}
              </p>
            </div>
          </div>

          {calendar.connected ? (
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={disconnecting}
              className="omafit-btn-secondary text-omafit-error-ink border-omafit-error-ink/25 shrink-0"
            >
              <Unlink className="w-4 h-4" />
              {disconnecting ? "Desconectando..." : "Desconectar"}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting}
              className="omafit-btn-primary shrink-0"
            >
              <Link2 className="w-4 h-4" />
              {connecting ? "Redirecionando..." : "Conectar Google Calendar"}
            </button>
          )}
        </div>

        <div className="pt-5 border-t border-omafit-border space-y-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-omafit-accent" />
            <h3 className="text-sm font-bold">Horário Comercial para Demos</h3>
          </div>

          <div>
            <p className="text-xs font-semibold text-omafit-muted mb-2">
              Dias disponíveis
            </p>
            <div className="flex flex-wrap gap-2">
              {WEEK_DAYS.map((day) => {
                const active = hours.days.includes(day.id);
                return (
                  <button
                    key={day.id}
                    type="button"
                    onClick={() => toggleDay(day.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      active
                        ? "bg-omafit-ink text-omafit-bg border-omafit-ink"
                        : "bg-white text-omafit-muted border-omafit-border hover:text-omafit-ink"
                    }`}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Início
              </label>
              <input
                type="time"
                value={hours.start}
                onChange={(e) =>
                  setHours((prev) => ({ ...prev, start: e.target.value }))
                }
                className="omafit-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Fim
              </label>
              <input
                type="time"
                value={hours.end}
                onChange={(e) =>
                  setHours((prev) => ({ ...prev, end: e.target.value }))
                }
                className="omafit-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-omafit-muted mb-1">
                Duração da demo
              </label>
              <select
                value={hours.slotMinutes}
                onChange={(e) =>
                  setHours((prev) => ({
                    ...prev,
                    slotMinutes: Number(e.target.value),
                  }))
                }
                className="omafit-input"
              >
                <option value={30}>30 minutos</option>
                <option value={45}>45 minutos</option>
                <option value={60}>60 minutos</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-omafit-muted">
              Fuso horário: <strong>{hours.timezone}</strong> (BRT)
            </span>
            <button
              type="button"
              onClick={handleSaveHours}
              disabled={savingHours}
              className="omafit-btn-primary"
            >
              {savingHours ? "Salvando..." : "Salvar Horário Comercial"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
