import { useCallback, useEffect, useState } from "react";
import { crmApi } from "./api/client";
import { AppShell, type AppRoute } from "./components/AppShell";
import { supabase } from "./lib/supabase";
import { AgentChatPage } from "./pages/AgentChatPage";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { LoginPage } from "./pages/LoginPage";
import { MappingPage } from "./pages/MappingPage";
import { OutreachQueuePage } from "./pages/OutreachQueuePage";
import { PipelinePage } from "./pages/PipelinePage";
import { ProfileCalendarPage } from "./pages/ProfileCalendarPage";
import { TeamPage } from "./pages/TeamPage";
import type { CalendarConnection, CrmUser } from "./types/crm";

function normalizeRoute(pathname: string): AppRoute {
  if (pathname.startsWith("/mapear")) return "/mapear";
  if (pathname.startsWith("/agentes")) return "/agentes";
  if (pathname.startsWith("/analytics")) return "/analytics";
  if (pathname.startsWith("/review")) return "/review";
  if (pathname.startsWith("/team")) return "/team";
  if (pathname.startsWith("/perfil") || pathname.startsWith("/profile"))
    return "/perfil";
  return "/";
}

export function App() {
  const [user, setUser] = useState<CrmUser | null>(null);
  const [calendar, setCalendar] = useState<CalendarConnection | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [route, setRoute] = useState<AppRoute>(() =>
    normalizeRoute(window.location.pathname),
  );
  const [pendingReviewCount, setPendingReviewCount] = useState(0);
  const [pipelineOwnerFilter, setPipelineOwnerFilter] = useState<string>("");
  const [pipelineDealId, setPipelineDealId] = useState<string>("");

  const navigate = useCallback((next: AppRoute) => {
    setRoute(next);
    if (window.location.pathname !== next) {
      window.history.pushState({}, "", next);
    }
  }, []);

  const loadSession = useCallback(async () => {
    setBootstrapping(true);
    try {
      const me = await crmApi.getMe();
      setUser(me.user);
      setCalendar(me.calendar ?? null);
      if (me.user.role === "admin") {
        crmApi
          .listOutreachQueue("pending_review")
          .then((res) => setPendingReviewCount(res.items?.length ?? 0))
          .catch(() => {});
      }
    } catch {
      setUser(null);
    } finally {
      setBootstrapping(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
    const onPopState = () => setRoute(normalizeRoute(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [loadSession]);

  const handleSignOut = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    setUser(null);
  };

  if (bootstrapping) {
    return (
      <div className="min-h-screen bg-omafit-bg flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm font-medium text-omafit-muted">
          <span className="w-8 h-8 rounded-lg bg-omafit-ink text-omafit-bg font-bold inline-flex items-center justify-center">
            O
          </span>
          Carregando Omafit CRM...
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onSuccess={() => void loadSession()} />;
  }

  const isAdmin = user.role === "admin";
  const canMapStores = user.role === "admin" || user.role === "representative";
  const effectiveRoute: AppRoute =
    (!isAdmin &&
      (route === "/agentes" || route === "/analytics" || route === "/review" || route === "/team")) ||
    (!canMapStores && route === "/mapear")
      ? "/"
      : route;

  return (
    <AppShell
      user={user}
      route={effectiveRoute}
      pendingReviewCount={pendingReviewCount}
      onNavigate={navigate}
      onSignOut={() => void handleSignOut()}
    >
      {effectiveRoute === "/" && (
        <PipelinePage
          user={user}
          initialOwnerFilter={pipelineOwnerFilter}
          onClearInitialOwnerFilter={() => setPipelineOwnerFilter("")}
          initialDealId={pipelineDealId}
          onClearInitialDealId={() => setPipelineDealId("")}
        />
      )}
      {effectiveRoute === "/mapear" && canMapStores && (
        <MappingPage
          user={user}
          onOpenDeal={(dealId) => {
            setPipelineDealId(dealId);
            navigate("/");
          }}
        />
      )}
      {effectiveRoute === "/agentes" && isAdmin && (
        <AgentChatPage user={user} />
      )}
      {effectiveRoute === "/review" && isAdmin && (
        <OutreachQueuePage onPendingCountChange={setPendingReviewCount} />
      )}
      {effectiveRoute === "/analytics" && isAdmin && (
        <AnalyticsPage
          onSelectRepresentative={(ownerId) => {
            setPipelineOwnerFilter(ownerId);
            navigate("/");
          }}
        />
      )}
      {effectiveRoute === "/team" && isAdmin && <TeamPage />}
      {effectiveRoute === "/perfil" && (
        <ProfileCalendarPage user={user} initialCalendar={calendar} />
      )}
    </AppShell>
  );
}

export default App;
