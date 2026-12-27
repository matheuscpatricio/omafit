import { useEffect, useState, type FormEvent } from "react";
import { Calendar, CheckCircle2, UserPlus } from "lucide-react";
import { crmApi } from "../api/client";
import type { CrmRole, CrmUser } from "../types/crm";

export function TeamPage() {
  const [members, setMembers] = useState<CrmUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<CrmRole>("representative");
  const [inviting, setInviting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadTeam = async () => {
    setLoading(true);
    try {
      const res = await crmApi.listTeam();
      setMembers(res.members ?? []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao carregar equipe.",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTeam();
  }, []);

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    setInviting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await crmApi.inviteTeamMember({
        full_name: fullName.trim(),
        email: email.trim().toLowerCase(),
        role,
      });
      setMembers((prev) => [res.member, ...prev]);
      setFullName("");
      setEmail("");
      setNotice(`Convite enviado para ${res.member.email}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao convidar membro.",
      );
    } finally {
      setInviting(false);
    }
  };

  const handleToggleActive = async (member: CrmUser) => {
    try {
      const res = await crmApi.updateTeamMember(member.id, {
        active: !member.active,
      });
      setMembers((prev) =>
        prev.map((m) => (m.id === member.id ? res.member : m)),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Erro ao atualizar status.",
      );
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Equipe Comercial &amp; Acessos
        </h1>
        <p className="text-sm text-omafit-muted">
          Gerencie sócios (`admin`) e representantes/agências com isolamento de
          carteira via RLS.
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

      {/* Invite Form */}
      <form
        onSubmit={handleInvite}
        className="omafit-card p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-omafit-muted mb-1">
            Nome completo
          </label>
          <input
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Ex.: Danilo Dal Ros"
            className="omafit-input"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-omafit-muted mb-1">
            E-mail
          </label>
          <input
            required
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nome@omafit.co"
            className="omafit-input"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-omafit-muted mb-1">
            Perfil
          </label>
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as CrmRole)}
            className="omafit-input"
          >
            <option value="representative">Representante</option>
            <option value="agency">Agência Parceira</option>
            <option value="admin">Sócio (Admin)</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={inviting}
          className="omafit-btn-primary"
        >
          <UserPlus className="w-4 h-4" />
          {inviting ? "Convidando..." : "Convidar"}
        </button>
      </form>

      {/* Team Table */}
      <div className="omafit-card overflow-x-auto">
        {loading ? (
          <div className="p-6 text-sm text-omafit-muted">
            Carregando equipe...
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-omafit-bg/70 text-omafit-muted uppercase text-[11px]">
              <tr>
                <th className="px-4 py-3 font-semibold">Membro</th>
                <th className="px-4 py-3 font-semibold">Perfil</th>
                <th className="px-4 py-3 font-semibold">Google Calendar</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-omafit-border">
              {members.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3">
                    <p className="font-bold text-omafit-ink">{m.full_name}</p>
                    <p className="text-omafit-muted">{m.email}</p>
                  </td>
                  <td className="px-4 py-3 capitalize font-medium">{m.role}</td>
                  <td className="px-4 py-3">
                    {m.calendar_connected ? (
                      <span className="inline-flex items-center gap-1 text-omafit-safe-ink font-semibold">
                        <Calendar className="w-3.5 h-3.5" />
                        {m.calendar_email ?? "Conectado"}
                      </span>
                    ) : (
                      <span className="text-omafit-muted">Não conectado</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold ${
                        m.active
                          ? "bg-omafit-safe-bg text-omafit-safe-ink"
                          : "bg-stone-100 text-stone-600"
                      }`}
                    >
                      {m.active ? "Ativo" : "Inativo"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleActive(m)}
                      className="text-omafit-accent font-semibold hover:underline"
                    >
                      {m.active ? "Desativar" : "Reativar"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
