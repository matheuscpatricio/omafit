import { useState, type ReactNode } from "react";
import {
  BarChart3,
  Calendar,
  Kanban,
  LogOut,
  Menu,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import type { CrmUser } from "../types/crm";

export type AppRoute = "/" | "/mapear" | "/agentes" | "/review" | "/analytics" | "/team" | "/perfil";

interface AppShellProps {
  user: CrmUser;
  route: AppRoute;
  pendingReviewCount: number;
  onNavigate: (route: AppRoute) => void;
  onSignOut: () => void;
  children: ReactNode;
}

const ROLE_LABELS: Record<CrmUser["role"], string> = {
  admin: "Sócio",
  representative: "Representante",
  agency: "Agência Parceira",
};

export function AppShell({
  user,
  route,
  pendingReviewCount,
  onNavigate,
  onSignOut,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const isAdmin = user.role === "admin";

  const allNavItems: Array<{
    path: AppRoute;
    label: string;
    icon: typeof Kanban;
    badge?: number;
    adminOnly?: boolean;
    roles?: CrmUser["role"][];
  }> = [
    { path: "/", label: "Funil de Vendas", icon: Kanban },
    {
      path: "/mapear",
      label: "Mapear Lojas",
      icon: Sparkles,
      roles: ["admin", "representative"],
    },
    {
      path: "/review",
      label: "Revisão Humana",
      icon: ShieldCheck,
      badge: pendingReviewCount > 0 ? pendingReviewCount : undefined,
      adminOnly: true,
    },
    { path: "/agentes", label: "Agentes", icon: MessageSquare, adminOnly: true },
    { path: "/analytics", label: "Análise", icon: BarChart3, adminOnly: true },
    { path: "/team", label: "Equipe", icon: Users, adminOnly: true },
    { path: "/perfil", label: "Perfil & Agenda", icon: Calendar },
  ];
  const navItems = allNavItems.filter((item) => {
    if (item.adminOnly && !isAdmin) return false;
    if (item.roles && !item.roles.includes(user.role)) return false;
    return true;
  });

  const handleSelect = (path: AppRoute) => {
    onNavigate(path);
    setMobileOpen(false);
  };

  return (
    <div className="min-h-screen bg-omafit-bg text-omafit-ink flex flex-col lg:flex-row">
      {/* Mobile Header */}
      <header className="lg:hidden flex items-center justify-between px-4 py-3 bg-omafit-surface border-b border-omafit-border sticky top-0 z-30">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-omafit-ink text-omafit-bg font-bold text-sm inline-flex items-center justify-center">
            O
          </span>
          <span className="font-bold text-base tracking-tight">Omafit CRM</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          className="p-2 rounded-xl border border-omafit-border bg-white text-omafit-ink"
          aria-label="Abrir menu"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-40 bg-black/30 backdrop-blur-xs">
          <div className="w-72 max-w-[85vw] h-full bg-omafit-surface border-r border-omafit-border p-4 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-omafit-ink text-omafit-bg font-bold text-sm inline-flex items-center justify-center">
                    O
                  </span>
                  <span className="font-bold text-base tracking-tight">
                    Omafit CRM
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  className="p-1.5 rounded-lg text-omafit-muted hover:text-omafit-ink"
                  aria-label="Fechar menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = route === item.path;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => handleSelect(item.path)}
                      className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                        active
                          ? "bg-omafit-ink text-omafit-bg"
                          : "text-omafit-muted hover:bg-omafit-bg hover:text-omafit-ink"
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="w-4 h-4" />
                        {item.label}
                      </span>
                      {item.badge !== undefined && (
                        <span
                          className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                            active
                              ? "bg-omafit-accent text-white"
                              : "bg-omafit-accent/15 text-omafit-accent"
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>
            <div className="pt-4 border-t border-omafit-border">
              <div className="mb-3">
                <p className="text-sm font-semibold truncate">{user.name}</p>
                <p className="text-xs text-omafit-muted truncate">
                  {ROLE_LABELS[user.role]}
                </p>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="w-full omafit-btn-secondary justify-start text-xs"
              >
                <LogOut className="w-4 h-4" />
                Sair
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-omafit-surface border-r border-omafit-border p-5 justify-between sticky top-0 h-screen">
        <div>
          <div className="flex items-center gap-3 mb-8">
            <span className="w-9 h-9 rounded-xl bg-omafit-ink text-omafit-bg font-bold text-base inline-flex items-center justify-center">
              O
            </span>
            <div>
              <p className="font-bold text-base tracking-tight leading-tight">
                Omafit CRM
              </p>
              <p className="text-xs text-omafit-muted">Gestão Comercial</p>
            </div>
          </div>

          <nav className="space-y-1.5" aria-label="Navegação principal">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = route === item.path;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => handleSelect(item.path)}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                    active
                      ? "bg-omafit-ink text-omafit-bg shadow-xs"
                      : "text-omafit-muted hover:bg-omafit-bg hover:text-omafit-ink"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                        active
                          ? "bg-omafit-accent text-white"
                          : "bg-omafit-accent/15 text-omafit-accent"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-omafit-border space-y-3">
          <div className="rounded-xl bg-omafit-bg/70 px-3 py-2.5">
            <p className="text-sm font-semibold truncate">{user.name}</p>
            <p className="text-xs text-omafit-muted truncate">{user.email}</p>
            <span className="mt-1.5 inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full bg-omafit-ink/10 text-omafit-ink">
              {ROLE_LABELS[user.role]}
            </span>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full omafit-btn-secondary justify-start text-xs py-2"
          >
            <LogOut className="w-4 h-4" />
            Sair da conta
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}
