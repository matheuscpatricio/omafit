import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { calculateRoi, SLIDE4_DEFAULT_ROI_INPUTS, ufToRegion } from "../lib/roi";
import { AnalyticsPage } from "../pages/AnalyticsPage";
import { ProfileCalendarPage } from "../pages/ProfileCalendarPage";
import { OutreachQueuePage } from "../pages/OutreachQueuePage";
import { AppShell } from "../components/AppShell";
import { crmApi } from "../api/client";
import type { AnalyticsResponse, CrmUser } from "../types/crm";

vi.mock("../api/client", () => ({
  CrmApiError: class extends Error {
    status: number;
    constructor(msg: string, status: number) {
      super(msg);
      this.status = status;
    }
  },
  crmApi: {
    getMe: vi.fn(),
    getAnalytics: vi.fn(),
    listOutreachQueue: vi.fn(),
    approveOutreach: vi.fn(),
    rejectOutreach: vi.fn(),
    getCalendarConnectUrl: vi.fn(),
    updateCalendarWorkingHours: vi.fn(),
    disconnectCalendar: vi.fn(),
  },
}));

const MOCK_ANALYTICS: AnalyticsResponse = {
  period: "30d",
  channel: "all",
  targets: {
    pilots_min: 70,
    pilots_max: 80,
    customers_min: 35,
    customers_max: 40,
  },
  overview: {
    mapped: 200,
    qualified_by_agent: 90,
    demos: 45,
    pilots: 22,
    paying_customers: 11,
    mapped_to_qualified_pct: 45.0,
    qualified_to_demo_pct: 50.0,
    demo_to_pilot_pct: 48.9,
    pilot_to_customer_pct: 50.0,
    overall_conversion_pct: 5.5,
    avg_days_by_stage: { mapped: 2, qualified: 4, demo_done: 7, pilot: 14 },
  },
  by_region: [
    {
      region: "Sudeste",
      mapped: 110,
      qualified_by_agent: 52,
      demos: 28,
      pilots: 14,
      paying_customers: 7,
      mapped_to_qualified_pct: 47.3,
      qualified_to_demo_pct: 53.8,
      demo_to_pilot_pct: 50.0,
      pilot_to_customer_pct: 50.0,
      overall_conversion_pct: 6.4,
      bottleneck_stage: "Demo → Piloto",
      avg_days_in_bottleneck: 8,
    },
    {
      region: "Sul",
      mapped: 60,
      qualified_by_agent: 26,
      demos: 12,
      pilots: 6,
      paying_customers: 3,
      mapped_to_qualified_pct: 43.3,
      qualified_to_demo_pct: 46.2,
      demo_to_pilot_pct: 50.0,
      pilot_to_customer_pct: 50.0,
      overall_conversion_pct: 5.0,
      bottleneck_stage: "Qualif. IA → Demo",
      avg_days_in_bottleneck: 6,
    },
  ],
  by_representative: [
    {
      owner_id: "rep-1",
      owner_name: "Carlos Silva",
      role: "representative",
      mapped: 80,
      qualified_by_agent: 40,
      demos: 20,
      pilots: 10,
      paying_customers: 6,
      mapped_to_qualified_pct: 50.0,
      qualified_to_demo_pct: 50.0,
      demo_to_pilot_pct: 50.0,
      pilot_to_customer_pct: 60.0,
      overall_conversion_pct: 7.5,
      avg_days_to_demo: 5,
      stalled_deals_count: 3,
      top_loss_reason: "Sem retorno após demo",
    },
  ],
  bottlenecks: [
    {
      scope: "overall",
      scope_label: "Funil Geral",
      stage_from: "Mapeados",
      stage_to: "Qualificados (IA)",
      drop_pct: 55.0,
      avg_days_stalled: 6,
      stalled_count: 18,
      recommendation:
        "Refinar copy de primeiro contato por e-mail com ROI estimado da categoria.",
    },
  ],
  loss_reasons: [
    { reason: "Sem retorno após demo", count: 8, pct: 44.4 },
    { reason: "Sem orçamento no momento", count: 5, pct: 27.8 },
  ],
};

describe("ROI Engine & Region Utilities", () => {
  it("computes positive ROI from Slide 4 defaults", () => {
    const res = calculateRoi(SLIDE4_DEFAULT_ROI_INPUTS);
    expect(res.incremental_revenue_brl).toBe(6000);
    expect(res.incremental_margin_brl).toBe(1200);
    expect(res.net_monthly_gain_brl).toBeGreaterThan(800);
    expect(res.roi_multiple).toBeGreaterThan(2);
    expect(res.payback_days).toBeLessThan(20);
  });

  it("maps Brazilian UFs to the correct macro-regions", () => {
    expect(ufToRegion("SP")).toBe("Sudeste");
    expect(ufToRegion("ba")).toBe("Nordeste");
    expect(ufToRegion("RS")).toBe("Sul");
    expect(ufToRegion("DF")).toBe("Centro-Oeste");
    expect(ufToRegion("AM")).toBe("Norte");
    expect(ufToRegion("XX")).toBeNull();
  });
});

describe("AnalyticsPage (Partner / Admin)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(crmApi.getAnalytics).mockResolvedValue(MOCK_ANALYTICS);
  });

  it("renders 5 funnel stages, switches to Region and Representative tabs, and shows bottlenecks", async () => {
    const user = userEvent.setup();
    const onSelectRep = vi.fn();

    render(<AnalyticsPage onSelectRepresentative={onSelectRep} />);

    expect(await screen.findByText("Lojistas Mapeados")).toBeInTheDocument();
    expect(screen.getByText("200")).toBeInTheDocument();
    expect(screen.getByText("Qualificados pelo Agente")).toBeInTheDocument();
    expect(screen.getByText("Demonstrações")).toBeInTheDocument();
    expect(screen.getByText("Pilotos")).toBeInTheDocument();
    expect(screen.getByText("Clientes Pagantes")).toBeInTheDocument();
    expect(
      screen.getByText(/Gargalos & Pontos de Melhoria/i),
    ).toBeInTheDocument();

    // Switch to Por Região
    await user.click(screen.getByRole("button", { name: /Por Região/i }));
    expect(await screen.findByText("Sudeste")).toBeInTheDocument();
    expect(screen.getByText("Sul")).toBeInTheDocument();

    // Switch to Por Representante and click Ver funil
    await user.click(
      screen.getByRole("button", { name: /Por Representante/i }),
    );
    expect(await screen.findByText("Carlos Silva")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Ver funil/i }));
    expect(onSelectRep).toHaveBeenCalledWith("rep-1");
  });
});

describe("ProfileCalendarPage (Google Calendar Connector)", () => {
  const repUser: CrmUser = {
    id: "u-1",
    email: "rep@omafit.co",
    full_name: "Ana Representante",
    role: "representative",
    active: true,
    calendar_connected: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(crmApi.getMe).mockResolvedValue({ user: repUser });
    vi.mocked(crmApi.updateCalendarWorkingHours).mockResolvedValue({
      connected: false,
      calendar_email: null,
      business_hours: {
        days: [1, 2, 3, 4, 5],
        start_time: "09:00",
        end_time: "18:00",
        timezone: "America/Sao_Paulo",
        slot_duration_min: 30,
      },
      last_synced_at: null,
    });
  });

  it("displays Conectar Google Calendar button and saves business hours", async () => {
    const user = userEvent.setup();
    render(<ProfileCalendarPage user={repUser} />);

    expect(
      screen.getByRole("button", { name: /Conectar Google Calendar/i }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /Salvar Horário Comercial/i }),
    );

    await waitFor(() => {
      expect(crmApi.updateCalendarWorkingHours).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByText(/Horário comercial atualizado/i),
    ).toBeInTheDocument();
  });
});

describe("OutreachQueuePage (Human Review)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(crmApi.listOutreachQueue).mockResolvedValue({
      items: [
        {
          id: "q-1",
          deal_id: "d-1",
          account_id: "a-1",
          company_name: "Maroni Menswear",
          contact_name: "João",
          contact_target: "joao@maroni.com.br",
          channel: "email",
          subject: "Provador virtual + redução de trocas na Maroni",
          body: "Olá João, simulamos um ganho de R$ 1.200/mês...",
          status: "pending_review",
          created_at: new Date().toISOString(),
        },
      ],
    });
    vi.mocked(crmApi.approveOutreach).mockResolvedValue({
      item: {
        id: "q-1",
        deal_id: "d-1",
        account_id: "a-1",
        company_name: "Maroni Menswear",
        contact_target: "joao@maroni.com.br",
        channel: "email",
        body: "ok",
        status: "sent",
        created_at: new Date().toISOString(),
      },
    });
  });

  it("approves and dispatches a pending outreach item in 1 click", async () => {
    const user = userEvent.setup();
    const onCount = vi.fn();
    render(<OutreachQueuePage onPendingCountChange={onCount} />);

    expect(await screen.findByText("Maroni Menswear")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /Aprovar e Disparar/i }),
    );

    await waitFor(() => {
      expect(crmApi.approveOutreach).toHaveBeenCalledWith("q-1", {
        subject: "Provador virtual + redução de trocas na Maroni",
        body: "Olá João, simulamos um ganho de R$ 1.200/mês...",
      });
    });
  });
});

describe("AppShell Role Visibility", () => {
  it("hides admin-only tabs from representatives", () => {
    const rep: CrmUser = {
      id: "u-2",
      email: "rep@omafit.co",
      full_name: "Rep",
      role: "representative",
      active: true,
    };

    render(
      <AppShell
        user={rep}
        route="/"
        pendingReviewCount={3}
        onNavigate={() => {}}
        onSignOut={() => {}}
      >
        <div>Conteúdo</div>
      </AppShell>,
    );

    expect(screen.getByRole("button", { name: /Pipeline/i })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Perfil & Agenda/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Análise/i })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Revisão Humana/i }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Equipe/i })).toBeNull();
  });
});
