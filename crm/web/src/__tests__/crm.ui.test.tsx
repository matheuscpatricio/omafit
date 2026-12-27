import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { calculateRoi, SLIDE4_DEFAULT_ROI_INPUTS, ufToRegion } from "../lib/roi";
import { parseMappingInput } from "../lib/mappingParser";
import { MappingPage } from "../pages/MappingPage";
import { AgentChatPage } from "../pages/AgentChatPage";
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
    listTeam: vi.fn(),
    listMappingBatches: vi.fn(),
    getMappingBatch: vi.fn(),
    createMappingBatch: vi.fn(),
    listAgentMessages: vi.fn(),
    sendAgentMessage: vi.fn(),
    toggleAgentMessagePin: vi.fn(),
  },
}));

const MOCK_ANALYTICS: AnalyticsResponse = {
  filters: {},
  generatedAt: new Date().toISOString(),
  overall: {
    counts: {
      mapped: 200,
      qualified_by_agent: 90,
      qualified: 100,
      demos: 45,
      pilots: 22,
      paying_customers: 11,
    },
    conversionPct: {
      mapped_to_qualified_by_agent: 45.0,
      qualified_by_agent_to_demos: 50.0,
      demos_to_pilots: 48.9,
      pilots_to_paying_customers: 50.0,
      overall: 5.5,
    },
    targets: [
      {
        key: "d90",
        targets: {
          mapped: 1500,
          qualified: 450,
          pilots: [70, 80],
          paying_customers: [35, 40],
        },
        progressPct: {
          mapped: 13.3,
          qualified: 22.2,
          pilots: 31.4,
          paying_customers: 31.4,
        },
      },
    ],
  },
  byRegion: [
    {
      region: "Sudeste",
      counts: {
        mapped: 110,
        qualified_by_agent: 52,
        qualified: 55,
        demos: 28,
        pilots: 14,
        paying_customers: 7,
      },
      conversionPct: {
        mapped_to_qualified_by_agent: 47.3,
        qualified_by_agent_to_demos: 53.8,
        demos_to_pilots: 50.0,
        pilots_to_paying_customers: 50.0,
        overall: 6.4,
      },
      byUf: [],
    },
    {
      region: "Sul",
      counts: {
        mapped: 60,
        qualified_by_agent: 26,
        qualified: 28,
        demos: 12,
        pilots: 6,
        paying_customers: 3,
      },
      conversionPct: {
        mapped_to_qualified_by_agent: 43.3,
        qualified_by_agent_to_demos: 46.2,
        demos_to_pilots: 50.0,
        pilots_to_paying_customers: 50.0,
        overall: 5.0,
      },
      byUf: [],
    },
  ],
  byRepresentative: [
    {
      ownerUserId: "rep-1",
      name: "Carlos Silva",
      role: "representative",
      region: "Sudeste",
      counts: {
        mapped: 80,
        qualified_by_agent: 40,
        qualified: 42,
        demos: 20,
        pilots: 10,
        paying_customers: 6,
      },
      conversionPct: {
        mapped_to_qualified_by_agent: 50.0,
        qualified_by_agent_to_demos: 50.0,
        demos_to_pilots: 50.0,
        pilots_to_paying_customers: 60.0,
        overall: 7.5,
      },
      avgDaysPerStage: { mapped: 2, qualified: 4 },
      topLossReasons: [{ reason: "Sem retorno após demo", count: 4, pct: 50 }],
      biggestDrop: {
        from: "mapped",
        to: "qualified_by_agent",
        fromLabel: "Lojistas Mapeados",
        toLabel: "Qualificados pelo Agente",
        dropPct: 50,
        lost: 40,
      },
    },
  ],
  bottlenecks: {
    biggestDrop: {
      from: "mapped",
      to: "qualified_by_agent",
      fromLabel: "Lojistas Mapeados",
      toLabel: "Qualificados pelo Agente",
      dropPct: 55.0,
      lost: 110,
    },
    byRegion: [],
    byRepresentative: [],
    staleDeals: { thresholdDays: 7, count: 4, deals: [] },
    slowestStage: { stage: "pilot", avgDays: 11.2 },
    topLossReasons: [
      { reason: "Sem retorno após demo", count: 8, pct: 44.4 },
      { reason: "Sem orçamento no momento", count: 5, pct: 27.8 },
    ],
    suggestions: [
      "Refinar copy de primeiro contato por e-mail com ROI estimado da categoria.",
    ],
  },
};

describe("ROI Engine & Region Utilities", () => {
  it("computes positive ROI from Slide 4 defaults", () => {
    const res = calculateRoi(SLIDE4_DEFAULT_ROI_INPUTS);
    expect(res.incremental_revenue_brl).toBe(6000);
    expect(res.incremental_margin_brl).toBe(1200);
    expect(res.net_monthly_gain_brl).toBeGreaterThan(750);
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

    await user.click(screen.getByRole("button", { name: /Por Região/i }));
    expect(await screen.findByText("Sudeste")).toBeInTheDocument();
    expect(screen.getByText("Sul")).toBeInTheDocument();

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
    name: "Ana Representante",
    role: "representative",
    active: true,
    calendar_connected: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(crmApi.getMe).mockResolvedValue({ user: repUser });
    vi.mocked(crmApi.updateCalendarWorkingHours).mockResolvedValue({
      businessHours: {
        days: [1, 2, 3, 4, 5],
        start: "09:00",
        end: "18:00",
        timezone: "America/Sao_Paulo",
        slotMinutes: 30,
      },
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
          account: {
            id: "a-1",
            name: "Maroni Menswear",
            domain: "maroni.com.br",
            platform: "shopify",
            channel: "direct",
            opt_out: false,
            created_at: new Date().toISOString(),
          },
          recipient: "joao@maroni.com.br",
          channel: "email",
          subject: "Provador virtual + redução de trocas na Maroni",
          message_body: "Olá João, simulamos um ganho de R$ 1.200/mês...",
          status: "pending_review",
          created_by_type: "agent",
          created_at: new Date().toISOString(),
        },
      ],
    });
    vi.mocked(crmApi.approveOutreach).mockResolvedValue({
      item: {
        id: "q-1",
        deal_id: "d-1",
        account_id: "a-1",
        recipient: "joao@maroni.com.br",
        channel: "email",
        subject: "ok",
        message_body: "ok",
        status: "sent",
        created_by_type: "agent",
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
        messageBody: "Olá João, simulamos um ganho de R$ 1.200/mês...",
      });
    });
  });
});

describe("AppShell Role Visibility", () => {
  it("hides admin-only tabs from representatives", () => {
    const rep: CrmUser = {
      id: "u-2",
      email: "rep@omafit.co",
      name: "Rep",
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

    expect(screen.getByRole("button", { name: /Funil de Vendas/i })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Mapear Lojas/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Perfil & Agenda/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Agentes/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Análise/i })).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Revisão Humana/i }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Equipe/i })).toBeNull();
  });
});

describe("Mapping Input Parser (multiline & CSV)", () => {
  it("parses URLs, bare domains, nome/url/@instagram rows, CSV headers, and deduplicates", () => {
    const raw = [
      "nome,url,instagram",
      "https://www.maroni.com.br/produtos",
      "Ateliê Sol, ateliesol.com.br, @ateliesol",
      "Loja Duplicada; https://maroni.com.br; @maroni",
      "modacarioca.com.br",
    ].join("\n");

    const parsed = parseMappingInput(raw);
    expect(parsed.skippedHeader).toBe(true);
    expect(parsed.skippedDuplicates).toBe(1);
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0].domain).toBe("maroni.com.br");
    expect(parsed.items[1]).toMatchObject({
      name: "Ateliê Sol",
      domain: "ateliesol.com.br",
      instagram: "@ateliesol",
    });
    expect(parsed.items[2].domain).toBe("modacarioca.com.br");
  });
});

describe("MappingPage (/mapear)", () => {
  const adminUser: CrmUser = {
    id: "admin-1",
    email: "matheus@omafit.co",
    name: "Matheus Patrício",
    role: "admin",
    active: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(crmApi.listTeam).mockResolvedValue({
      users: [
        adminUser,
        {
          id: "rep-1",
          email: "carlos@omafit.co",
          name: "Carlos Silva",
          role: "representative",
          region: "Sudeste",
          active: true,
        },
      ],
    });
    vi.mocked(crmApi.listMappingBatches).mockResolvedValue({
      batches: [
        {
          id: "batch-1",
          name: "Moda SP — Dezembro",
          region: "Sudeste",
          owner_user_id: "rep-1",
          total_items: 6,
          queued_count: 1,
          processing_count: 1,
          mapped_count: 1,
          duplicate_protected_count: 1,
          opted_out_count: 1,
          failed_count: 1,
          created_at: new Date().toISOString(),
        },
      ],
    });
    vi.mocked(crmApi.getMappingBatch).mockResolvedValue({
      batch: {
        id: "batch-1",
        name: "Moda SP — Dezembro",
        region: "Sudeste",
        owner_user_id: "rep-1",
        created_at: new Date().toISOString(),
      },
      items: [
        {
          id: "it-1",
          batch_id: "batch-1",
          store_name: "Maroni Menswear",
          domain: "maroni.com.br",
          instagram: "@maronimenswear",
          status: "mapped",
          result_summary: "Shopify moda masculina, ticket médio ~R$ 290.",
          deal_id: "deal-99",
        },
        {
          id: "it-2",
          batch_id: "batch-1",
          store_name: "Ateliê Sol",
          domain: "ateliesol.com.br",
          status: "processing",
        },
        {
          id: "it-3",
          batch_id: "batch-1",
          domain: "novaloja.com.br",
          status: "queued",
        },
        {
          id: "it-4",
          batch_id: "batch-1",
          domain: "protegida.com.br",
          status: "duplicate_protected",
        },
        {
          id: "it-5",
          batch_id: "batch-1",
          domain: "semcontato.com.br",
          status: "opted_out",
        },
        {
          id: "it-6",
          batch_id: "batch-1",
          domain: "fora-do-ar.com.br",
          status: "failed",
          error_message: "Timeout ao acessar o domínio.",
        },
      ],
    });
    vi.mocked(crmApi.createMappingBatch).mockResolvedValue({
      batch: {
        id: "batch-2",
        name: "Lote Sul",
        region: "Sul",
        owner_user_id: "rep-1",
        total_items: 2,
        queued_count: 1,
        duplicate_protected_count: 1,
        created_at: new Date().toISOString(),
      },
      items: [
        {
          id: "it-new-1",
          batch_id: "batch-2",
          domain: "lojasul.com.br",
          status: "queued",
        },
        {
          id: "it-new-2",
          batch_id: "batch-2",
          domain: "jacadastrada.com.br",
          status: "duplicate_protected",
        },
      ],
    });
  });

  it("submits a new batch with admin representative selector and expands store table with deal link", async () => {
    const user = userEvent.setup();
    const onOpenDeal = vi.fn();

    render(<MappingPage user={adminUser} onOpenDeal={onOpenDeal} />);

    expect(await screen.findByText("Moda SP — Dezembro")).toBeInTheDocument();

    // Expand existing batch and verify all 6 status badges + direct deal link
    await user.click(screen.getByRole("button", { name: /Ver lojas \(6\)/i }));
    expect(await screen.findByText("Maroni Menswear")).toBeInTheDocument();
    expect(screen.getByText("Mapeada")).toBeInTheDocument();
    expect(screen.getByText("Mapeando")).toBeInTheDocument();
    expect(screen.getByText("Na fila")).toBeInTheDocument();
    expect(screen.getByText("Carteira protegida")).toBeInTheDocument();
    expect(screen.getByText("Não contatar")).toBeInTheDocument();
    expect(screen.getByText("Erro")).toBeInTheDocument();
    expect(
      screen.getByText(/Shopify moda masculina, ticket médio/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Abrir oportunidade/i }));
    expect(onOpenDeal).toHaveBeenCalledWith("deal-99");

    // Fill and submit a new batch assigned to Carlos Silva
    await user.type(
      screen.getByLabelText(/Nome da lista/i),
      "Lote Sul",
    );
    await user.selectOptions(screen.getByLabelText(/Região/i), "Sul");
    await user.selectOptions(
      screen.getByLabelText(/Representante responsável/i),
      "rep-1",
    );
    await user.type(
      screen.getByLabelText(/Lista de lojas/i),
      "lojasul.com.br\njacadastrada.com.br",
    );
    await user.click(
      screen.getByRole("button", { name: /Enviar para o Agente/i }),
    );

    await waitFor(() => {
      expect(crmApi.createMappingBatch).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Lote Sul",
          region: "Sul",
          ownerId: "rep-1",
          ownerUserId: "rep-1",
        }),
      );
    });
    expect(
      await screen.findByText(/1 na fila do agente, 1 carteira protegida/i),
    ).toBeInTheDocument();
  });
});

describe("AgentChatPage (/agentes — Sócios)", () => {
  const partnerUser: CrmUser = {
    id: "admin-1",
    email: "matheus@omafit.co",
    name: "Matheus Patrício",
    role: "admin",
    active: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(crmApi.listAgentMessages).mockResolvedValue({
      messages: [
        {
          id: "m-1",
          agent_key: "all",
          sender_type: "partner",
          sender_name: "Matheus Patrício",
          body: "Priorizar lojas de moda feminina com ticket acima de R$ 250.",
          status: "replied",
          is_pinned: true,
          created_at: "2026-12-27T01:00:00.000Z",
        },
        {
          id: "m-2",
          agent_key: "ronald",
          sender_type: "agent",
          sender_name: "Ronald · Prospecção",
          body: "Combinado! Vou priorizar moda feminina acima de R$ 250.",
          status: "replied",
          is_pinned: false,
          reply_to_id: "m-1",
          created_at: "2026-12-27T01:01:00.000Z",
        },
        {
          id: "m-3",
          agent_key: "all",
          sender_type: "partner",
          sender_name: "Matheus Patrício",
          body: "Focar na região Sul nesta semana.",
          status: "acknowledged",
          is_pinned: false,
          created_at: "2026-12-27T01:02:00.000Z",
        },
      ],
    });
    vi.mocked(crmApi.sendAgentMessage).mockResolvedValue({
      message: {
        id: "m-4",
        agent_key: "ronald",
        sender_type: "partner",
        sender_name: "Matheus Patrício",
        body: "Evitar lojas de calçados por enquanto.",
        status: "pending",
        is_pinned: true,
        created_at: "2026-12-27T01:05:00.000Z",
      },
    });
    vi.mocked(crmApi.toggleAgentMessagePin).mockResolvedValue({
      message: {
        id: "m-1",
        agent_key: "all",
        sender_type: "partner",
        sender_name: "Matheus Patrício",
        body: "Priorizar lojas de moda feminina com ticket acima de R$ 250.",
        status: "replied",
        is_pinned: false,
        created_at: "2026-12-27T01:00:00.000Z",
      },
    });
  });

  it("displays pinned guidelines, friendly status badges, switches conversations, pins/unpins, and sends instructions", async () => {
    const user = userEvent.setup();
    render(<AgentChatPage user={partnerUser} />);

    expect(
      await screen.findByText(/Orientações ativas \(1\)/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Respondida")).toBeInTheDocument();
    expect(screen.getByText("Lida")).toBeInTheDocument();
    expect(
      screen.getByText(/Combinado! Vou priorizar moda feminina/i),
    ).toBeInTheDocument();

    // Unpin active guideline
    const unpinButtons = screen.getAllByRole("button", { name: /Desafixar/i });
    await user.click(unpinButtons[0]);
    await waitFor(() => {
      expect(crmApi.toggleAgentMessagePin).toHaveBeenCalledWith("m-1", false);
    });

    // Switch to Ronald conversation
    await user.click(
      screen.getByRole("button", { name: /Ronald · Prospecção/i }),
    );
    await waitFor(() => {
      expect(crmApi.listAgentMessages).toHaveBeenCalledWith("ronald");
    });

    // Send a pinned instruction
    await user.type(
      screen.getByLabelText(/Escrever instrução para o agente/i),
      "Evitar lojas de calçados por enquanto.",
    );
    await user.click(screen.getByLabelText(/Fixar como orientação ativa/i));
    await user.click(
      screen.getByRole("button", { name: /Enviar instrução/i }),
    );

    await waitFor(() => {
      expect(crmApi.sendAgentMessage).toHaveBeenCalledWith({
        agentKey: "ronald",
        body: "Evitar lojas de calçados por enquanto.",
        isPinned: true,
      });
    });
    expect(await screen.findByText("Enviada")).toBeInTheDocument();
  });
});
