import { getAccessToken } from "../lib/supabase";
import type {
  AccountChannel,
  AgentChatKey,
  AgentChatMessage,
  AnalyticsResponse,
  BusinessHoursConfig,
  CalendarConnection,
  CreateAccountPayload,
  CreateMappingBatchPayload,
  CrmAccount,
  CrmDeal,
  CrmInteraction,
  CrmRole,
  CrmUser,
  DealStage,
  InteractionChannel,
  MappingBatch,
  MappingBatchItem,
  OutreachQueueItem,
  RoiSimulationInputs,
} from "../types/crm";

export class CrmApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = "CrmApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const API_BASE =
  (import.meta.env.VITE_CRM_API_BASE_URL as string | undefined)?.replace(
    /\/+$/,
    "",
  ) ?? "";

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = await getAccessToken();
  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!res.ok) {
    const body = (parsed ?? {}) as {
      error?: string | { code?: string; message?: string; details?: unknown };
      message?: string;
      code?: string;
    };
    const nested =
      typeof body.error === "object" && body.error !== null ? body.error : null;
    const message =
      nested?.message ||
      body.message ||
      (typeof body.error === "string" ? body.error : null) ||
      "Não foi possível concluir a solicitação. Tente novamente.";
    throw new CrmApiError(
      message,
      res.status,
      nested?.code ?? body.code,
      nested?.details ?? parsed,
    );
  }

  return parsed as T;
}

function periodToFromIso(period?: "7d" | "30d" | "90d" | "all"): string | null {
  if (!period || period === "all") return null;
  const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

export const crmApi = {
  getMe: () =>
    request<{ user: CrmUser; calendar?: CalendarConnection }>("/api/auth/me"),

  listAccounts: (params?: { search?: string; region?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("q", params.search);
    if (params?.region && params.region !== "all")
      qs.set("region", params.region);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ accounts: CrmAccount[] }>(`/api/accounts${suffix}`);
  },

  createAccountAndDeal: async (payload: CreateAccountPayload) => {
    const res = await request<{
      account: CrmAccount;
      deal?: CrmDeal;
      created?: boolean;
    }>("/api/accounts", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (res.deal) {
      return {
        account: res.account,
        deal: { ...res.deal, account: res.account },
      };
    }
    const dealRes = await request<{ deal: CrmDeal }>("/api/deals", {
      method: "POST",
      body: JSON.stringify({
        accountId: res.account.id,
        stage: "mapped",
        estimatedMrrBrl: payload.estimatedMrrBrl ?? 550,
      }),
    });
    return {
      account: res.account,
      deal: { ...dealRes.deal, account: res.account },
    };
  },

  registerOptOut: (accountId: string, reason?: string) =>
    request<{ account: CrmAccount }>(`/api/accounts/${accountId}/opt-out`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  listDeals: (params?: {
    ownerUserId?: string;
    stage?: string;
    accountId?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.ownerUserId && params.ownerUserId !== "all")
      qs.set("ownerUserId", params.ownerUserId);
    if (params?.stage && params.stage !== "all") qs.set("stage", params.stage);
    if (params?.accountId) qs.set("accountId", params.accountId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ deals: CrmDeal[] }>(`/api/deals${suffix}`);
  },

  getDeal: (dealId: string) =>
    request<{
      deal: CrmDeal;
      account: CrmAccount | null;
      interactions: CrmInteraction[];
    }>(`/api/deals/${dealId}`),

  changeDealStage: (
    dealId: string,
    payload: { stage: DealStage; lossReason?: string | null },
  ) =>
    request<{ deal: CrmDeal }>(`/api/deals/${dealId}/stage`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateDealMeta: (
    dealId: string,
    payload: {
      preliminaryDiagnosis?: string;
      lossReason?: string | null;
      estimatedMrrBrl?: number | null;
    },
  ) =>
    request<{ deal: CrmDeal }>(`/api/deals/${dealId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  saveDealRoi: (
    dealId: string,
    inputs: RoiSimulationInputs,
    preliminaryDiagnosis?: string,
  ) =>
    request<{ deal: CrmDeal }>(`/api/deals/${dealId}/roi`, {
      method: "POST",
      body: JSON.stringify({
        preliminaryDiagnosis,
        input: {
          monthlyRevenueBrl: inputs.monthly_revenue_brl,
          monthlyOrders: inputs.monthly_orders,
          avgTicketBrl: inputs.avg_ticket_brl,
          contributionMarginPct: inputs.contribution_margin_pct,
          returnRatePct: inputs.return_rate_pct,
          sizeReturnSharePct: inputs.size_return_share_pct,
          additionalSalesLiftPct: inputs.conversion_lift_pct,
          sizeReturnReductionPct: inputs.return_reduction_pct,
          monthlySubscriptionBrl: inputs.omafit_monthly_cost_brl,
        },
      }),
    }),

  addInteraction: (
    dealId: string,
    payload: {
      channel: InteractionChannel;
      direction: "outbound" | "inbound" | "internal";
      subject?: string;
      content: string;
    },
  ) =>
    request<{ interaction: CrmInteraction }>(
      `/api/deals/${dealId}/interactions`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  listOutreachQueue: (status?: string) => {
    const suffix = status && status !== "all" ? `?status=${status}` : "";
    return request<{ items: OutreachQueueItem[] }>(
      `/api/outreach-queue${suffix}`,
    );
  },

  approveOutreach: (
    itemId: string,
    overrides?: { subject?: string; messageBody?: string },
  ) =>
    request<{ item: OutreachQueueItem }>(
      `/api/outreach-queue/${itemId}/approve`,
      {
        method: "POST",
        body: JSON.stringify(overrides ?? {}),
      },
    ),

  rejectOutreach: (itemId: string, reason?: string) =>
    request<{ item: OutreachQueueItem }>(
      `/api/outreach-queue/${itemId}/reject`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    ),

  getAnalytics: (params?: {
    period?: "7d" | "30d" | "90d" | "all";
    channel?: AccountChannel | "all";
    region?: string;
    ownerUserId?: string;
  }) => {
    const qs = new URLSearchParams();
    const from = periodToFromIso(params?.period);
    if (from) qs.set("from", from);
    if (params?.channel && params.channel !== "all")
      qs.set("channel", params.channel);
    if (params?.region && params.region !== "all")
      qs.set("region", params.region);
    if (params?.ownerUserId && params.ownerUserId !== "all")
      qs.set("ownerUserId", params.ownerUserId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<AnalyticsResponse>(`/api/analytics${suffix}`);
  },

  listTeam: () => request<{ users: CrmUser[] }>("/api/team"),

  inviteTeamMember: (payload: {
    email: string;
    name: string;
    role: CrmRole;
    region?: string;
  }) =>
    request<{ user: CrmUser }>("/api/team", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateTeamMember: (
    memberId: string,
    payload: { active?: boolean; role?: CrmRole; name?: string },
  ) =>
    request<{ user: CrmUser }>(`/api/team/${memberId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  getCalendarStatus: () =>
    request<CalendarConnection>("/api/calendar/google/status"),

  getCalendarConnectUrl: () =>
    request<{ url: string }>("/api/calendar/google/connect"),

  updateCalendarWorkingHours: (hours: BusinessHoursConfig) =>
    request<{ businessHours: BusinessHoursConfig }>(
      "/api/calendar/business-hours",
      {
        method: "PATCH",
        body: JSON.stringify(hours),
      },
    ),

  disconnectCalendar: () =>
    request<{ disconnected: boolean }>("/api/calendar/google", {
      method: "DELETE",
    }),

  listMappingBatches: () =>
    request<{ batches: MappingBatch[] }>("/api/mapping/batches"),

  getMappingBatch: (batchId: string) =>
    request<{ batch: MappingBatch; items?: MappingBatchItem[] }>(
      `/api/mapping/batches/${batchId}`,
    ),

  createMappingBatch: (payload: CreateMappingBatchPayload) =>
    request<{ batch: MappingBatch; items?: MappingBatchItem[] }>(
      "/api/mapping/batches",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  listAgentMessages: (agentKey?: AgentChatKey) => {
    const suffix = agentKey ? `?agentKey=${encodeURIComponent(agentKey)}` : "";
    return request<{ messages: AgentChatMessage[] }>(
      `/api/agent-chat/messages${suffix}`,
    );
  },

  sendAgentMessage: (payload: {
    agentKey: AgentChatKey;
    body: string;
    isPinned?: boolean;
  }) =>
    request<{ message: AgentChatMessage }>("/api/agent-chat/messages", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  toggleAgentMessagePin: (messageId: string, isPinned: boolean) =>
    request<{ message: AgentChatMessage }>(
      `/api/agent-chat/messages/${messageId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ isPinned }),
      },
    ),
};
