import { getAccessToken } from "../lib/supabase";
import type {
  AnalyticsResponse,
  BusinessHoursConfig,
  CalendarConnection,
  CreateAccountPayload,
  CrmAccount,
  CrmDeal,
  CrmInteraction,
  CrmRole,
  CrmUser,
  DealStage,
  OutreachChannel,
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
    const errObj = (parsed ?? {}) as {
      error?: string;
      message?: string;
      code?: string;
    };
    throw new CrmApiError(
      errObj.message || errObj.error || `Erro HTTP ${res.status}`,
      res.status,
      errObj.code,
      parsed,
    );
  }

  return parsed as T;
}

export const crmApi = {
  getMe: () =>
    request<{ user: CrmUser; calendar?: CalendarConnection }>("/api/auth/me"),

  listAccounts: (params?: { search?: string; region?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.region) qs.set("region", params.region);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ accounts: CrmAccount[] }>(`/api/accounts${suffix}`);
  },

  createAccountAndDeal: (payload: CreateAccountPayload) =>
    request<{ account: CrmAccount; deal: CrmDeal }>("/api/accounts", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateAccount: (accountId: string, payload: Partial<CrmAccount>) =>
    request<{ account: CrmAccount }>(`/api/accounts/${accountId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  registerOptOut: (accountId: string, reason?: string) =>
    request<{ opted_out: boolean }>(`/api/accounts/${accountId}/opt-out`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  listDeals: (params?: {
    channel?: string;
    region?: string;
    owner_id?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.channel && params.channel !== "all")
      qs.set("channel", params.channel);
    if (params?.region && params.region !== "all")
      qs.set("region", params.region);
    if (params?.owner_id && params.owner_id !== "all")
      qs.set("owner_id", params.owner_id);
    if (params?.search) qs.set("search", params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ deals: CrmDeal[] }>(`/api/deals${suffix}`);
  },

  getDeal: (dealId: string) =>
    request<{ deal: CrmDeal; interactions: CrmInteraction[] }>(
      `/api/deals/${dealId}`,
    ),

  updateDeal: (
    dealId: string,
    payload: {
      stage?: DealStage;
      diagnosis_summary?: string;
      roi_simulation?: Partial<RoiSimulationInputs>;
      loss_reason?: string | null;
      estimated_mrr_brl?: number | null;
    },
  ) =>
    request<{ deal: CrmDeal }>(`/api/deals/${dealId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  saveDealRoi: (dealId: string, payload: Partial<RoiSimulationInputs>) =>
    request<{ deal: CrmDeal }>(`/api/deals/${dealId}/roi`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  addInteraction: (
    dealId: string,
    payload: {
      channel: OutreachChannel;
      direction: "outbound" | "inbound" | "internal";
      summary: string;
      body?: string;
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
    overrides?: { subject?: string; body?: string },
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
    channel?: OutreachChannel | "all";
    region?: string;
    owner_id?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.period) qs.set("period", params.period);
    if (params?.channel && params.channel !== "all")
      qs.set("channel", params.channel);
    if (params?.region && params.region !== "all")
      qs.set("region", params.region);
    if (params?.owner_id && params.owner_id !== "all")
      qs.set("owner_id", params.owner_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<AnalyticsResponse>(`/api/analytics${suffix}`);
  },

  listTeam: () => request<{ members: CrmUser[] }>("/api/team"),

  inviteTeamMember: (payload: {
    email: string;
    full_name: string;
    role: CrmRole;
  }) =>
    request<{ member: CrmUser }>("/api/team", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateTeamMember: (
    memberId: string,
    payload: { active?: boolean; role?: CrmRole },
  ) =>
    request<{ member: CrmUser }>(`/api/team/${memberId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  getCalendarConnectUrl: () =>
    request<{ url: string }>("/api/calendar/google/connect"),

  getCalendarSlots: (params?: { owner_id?: string; days?: number }) => {
    const qs = new URLSearchParams();
    if (params?.owner_id) qs.set("owner_id", params.owner_id);
    if (params?.days) qs.set("days", String(params.days));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ slots: Array<{ start: string; end: string }> }>(
      `/api/calendar/slots${suffix}`,
    );
  },

  updateCalendarWorkingHours: (hours: BusinessHoursConfig) =>
    request<CalendarConnection>("/api/calendar/working-hours", {
      method: "PATCH",
      body: JSON.stringify(hours),
    }),

  disconnectCalendar: () =>
    request<{ disconnected: boolean }>("/api/calendar/google", {
      method: "DELETE",
    }),
};
