export type CrmRole = "admin" | "representative" | "agency";

export type BrazilRegion =
  | "Norte"
  | "Nordeste"
  | "Centro-Oeste"
  | "Sudeste"
  | "Sul";

export type EcommercePlatform = "shopify" | "nuvemshop" | "vtex" | "other";

export type AccountChannel = "direct" | "representative" | "agency";

export type InteractionChannel = "email" | "whatsapp" | "call" | "meeting" | "note";

export type DealStage =
  | "mapped"
  | "qualified"
  | "diagnosis_roi"
  | "meeting_booked"
  | "pilot"
  | "negotiation"
  | "won"
  | "lost";

export type QualifiedBy = "agent" | "human";

export interface BusinessHoursConfig {
  timezone: string;
  days: number[]; // 0=Dom, 1=Seg, ..., 6=Sab
  start: string; // "09:00"
  end: string; // "18:00"
  slotMinutes: number; // 30
}

export interface CalendarConnection {
  connected: boolean;
  calendarEmail?: string | null;
  calendar_email?: string | null;
  businessHours?: BusinessHoursConfig;
  business_hours?: BusinessHoursConfig;
  lastSyncedAt?: string | null;
}

export interface CrmUser {
  id: string;
  auth_user_id?: string | null;
  email: string;
  name: string;
  role: CrmRole;
  region?: string | null;
  active: boolean;
  calendar_connected?: boolean;
  calendar_email?: string | null;
  created_at?: string;
}

export interface CrmAccount {
  id: string;
  name: string;
  domain: string;
  cnpj?: string | null;
  platform: EcommercePlatform;
  decision_maker_name?: string | null;
  decision_maker_email?: string | null;
  decision_maker_phone?: string | null;
  city?: string | null;
  state_uf?: string | null;
  region?: string | null;
  channel: AccountChannel;
  owner_user_id?: string | null;
  protected_until?: string | null;
  opt_out: boolean;
  created_at: string;
  updated_at?: string;
}

export interface RoiSimulationInputs {
  monthly_revenue_brl: number;
  monthly_orders: number;
  avg_ticket_brl: number;
  contribution_margin_pct: number;
  return_rate_pct: number;
  size_return_share_pct: number;
  conversion_lift_pct: number;
  return_reduction_pct: number;
  omafit_monthly_cost_brl: number;
}

export interface RoiSimulationResult extends RoiSimulationInputs {
  incremental_orders: number;
  incremental_revenue_brl: number;
  incremental_margin_brl: number;
  saved_returns_brl: number;
  gross_monthly_gain_brl: number;
  net_monthly_gain_brl: number;
  roi_multiple: number;
  payback_days: number;
}

export interface CrmInteraction {
  id: string;
  account_id: string;
  deal_id: string | null;
  author_type: QualifiedBy;
  author_user_id?: string | null;
  channel: InteractionChannel;
  direction: "outbound" | "inbound" | "internal";
  subject?: string | null;
  content: string;
  created_at: string;
}

export interface CrmDeal {
  id: string;
  account_id: string;
  account: CrmAccount | null;
  owner_user_id: string | null;
  stage: DealStage;
  qualified_by: QualifiedBy | null;
  estimated_mrr_brl: number | null;
  preliminary_diagnosis: string | null;
  roi_assumptions?: Record<string, unknown> | null;
  roi_result?: Record<string, unknown> | null;
  meet_url: string | null;
  google_event_id?: string | null;
  meeting_scheduled_at: string | null;
  loss_reason: string | null;
  stage_entered_at: string;
  created_at: string;
  updated_at: string;
  interactions?: CrmInteraction[];
}

export type OutreachQueueStatus =
  | "pending_review"
  | "approved"
  | "rejected"
  | "sent"
  | "failed";

export interface OutreachQueueItem {
  id: string;
  account_id: string;
  deal_id: string | null;
  account?: CrmAccount | null;
  channel: "email" | "whatsapp";
  recipient: string;
  subject: string | null;
  message_body: string;
  template_name?: string | null;
  status: OutreachQueueStatus;
  created_by_type: QualifiedBy;
  error_message?: string | null;
  created_at: string;
  reviewed_at?: string | null;
}

export interface FunnelCounts {
  mapped: number;
  qualified_by_agent: number;
  qualified: number;
  demos: number;
  pilots: number;
  paying_customers: number;
}

export interface FunnelConversions {
  mapped_to_qualified_by_agent: number | null;
  qualified_by_agent_to_demos: number | null;
  demos_to_pilots: number | null;
  pilots_to_paying_customers: number | null;
  overall: number | null;
}

export interface TargetProgress {
  key: "d30" | "d60" | "d90";
  targets: {
    mapped: number;
    qualified: number;
    pilots?: [number, number];
    paying_customers?: [number, number];
  };
  progressPct: {
    mapped: number;
    qualified: number;
    pilots?: number;
    paying_customers?: number;
  };
}

export interface DropMetric {
  from: string;
  to: string;
  fromLabel: string;
  toLabel: string;
  dropPct: number;
  lost: number;
}

export interface LossReasonStat {
  reason: string;
  count: number;
  pct: number | null;
}

export interface AnalyticsResponse {
  filters: {
    from?: string | null;
    to?: string | null;
    channel?: string | null;
    region?: string | null;
    ownerUserId?: string | null;
  };
  generatedAt: string;
  overall: {
    counts: FunnelCounts;
    conversionPct: FunnelConversions;
    targets: TargetProgress[];
  };
  byRegion: Array<{
    region: string;
    counts: FunnelCounts;
    conversionPct: FunnelConversions;
    byUf: Array<{
      state_uf: string;
      counts: FunnelCounts;
      conversionPct: FunnelConversions;
    }>;
  }>;
  byRepresentative: Array<{
    ownerUserId: string | null;
    name: string;
    role: string | null;
    region: string | null;
    counts: FunnelCounts;
    conversionPct: FunnelConversions;
    avgDaysPerStage: Record<string, number>;
    topLossReasons: LossReasonStat[];
    biggestDrop: DropMetric | null;
  }>;
  bottlenecks: {
    biggestDrop: DropMetric | null;
    byRegion: Array<{ region: string; biggestDrop: DropMetric | null }>;
    byRepresentative: Array<{
      ownerUserId: string | null;
      name: string;
      biggestDrop: DropMetric | null;
    }>;
    staleDeals: {
      thresholdDays: number;
      count: number;
      deals: Array<{
        dealId: string;
        accountName: string | null;
        stage: string;
        ownerUserId: string | null;
        daysInStage: number;
      }>;
    };
    slowestStage: { stage: string; avgDays: number } | null;
    topLossReasons: LossReasonStat[];
    suggestions: string[];
  };
}

export interface CreateAccountPayload {
  name: string;
  domain: string;
  cnpj?: string;
  platform: EcommercePlatform;
  city?: string;
  stateUf?: string;
  decisionMakerName?: string;
  decisionMakerEmail?: string;
  decisionMakerPhone?: string;
  channel: AccountChannel;
  estimatedMrrBrl?: number;
}

export type MappingItemStatus =
  | "queued"
  | "pending"
  | "processing"
  | "mapping"
  | "claimed"
  | "mapped"
  | "completed"
  | "duplicate_protected"
  | "opted_out"
  | "failed"
  | "error";

export interface MappingBatchItem {
  id: string;
  batch_id: string;
  raw_input?: string | null;
  store_name?: string | null;
  name?: string | null;
  url?: string | null;
  domain?: string | null;
  normalized_domain?: string | null;
  instagram?: string | null;
  instagram_handle?: string | null;
  status: MappingItemStatus;
  result_summary?: string | null;
  error_message?: string | null;
  skip_reason?: string | null;
  account_id?: string | null;
  deal_id?: string | null;
  claimed_at?: string | null;
  completed_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface MappingBatchCounts {
  total: number;
  queued: number;
  processing: number;
  mapped: number;
  duplicate_protected: number;
  opted_out: number;
  failed: number;
}

export interface MappingBatch {
  id: string;
  name?: string | null;
  region?: string | null;
  owner_user_id?: string | null;
  owner_id?: string | null;
  owner_name?: string | null;
  created_by_user_id?: string | null;
  status?: string | null;
  total_items?: number;
  queued_count?: number;
  processing_count?: number;
  mapped_count?: number;
  duplicate_protected_count?: number;
  opted_out_count?: number;
  failed_count?: number;
  counts?: Partial<MappingBatchCounts>;
  items?: MappingBatchItem[];
  created_at: string;
  updated_at?: string;
}

export interface CreateMappingBatchItemPayload {
  rawInput: string;
  name?: string;
  url?: string;
  domain?: string;
  instagram?: string;
}

export interface CreateMappingBatchPayload {
  name?: string;
  region?: string;
  ownerId?: string;
  ownerUserId?: string;
  rawText?: string;
  items: CreateMappingBatchItemPayload[];
}

export type AgentChatKey = "all" | "ronald" | "dexter";

export type AgentMessageSenderType = "partner" | "agent";

export type AgentMessageStatus = "pending" | "acknowledged" | "replied";

export interface AgentChatMessage {
  id: string;
  agent_key: AgentChatKey;
  sender_type: AgentMessageSenderType;
  sender_user_id?: string | null;
  sender_name?: string | null;
  body: string;
  status: AgentMessageStatus;
  is_pinned: boolean;
  reply_to_id?: string | null;
  created_at: string;
  updated_at?: string;
}
