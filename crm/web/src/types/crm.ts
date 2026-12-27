export type CrmRole = "admin" | "representative" | "agency";

export type BrazilRegion =
  | "Norte"
  | "Nordeste"
  | "Centro-Oeste"
  | "Sudeste"
  | "Sul";

export type EcommercePlatform =
  | "shopify"
  | "nuvemshop"
  | "vtex"
  | "tray"
  | "woocommerce"
  | "other";

export type DealStage =
  | "mapped"
  | "qualified"
  | "meeting_booked"
  | "demo_done"
  | "pilot"
  | "customer"
  | "lost";

export type OutreachChannel =
  | "email"
  | "whatsapp"
  | "linkedin"
  | "instagram"
  | "phone";

export type QualifiedBy = "agent" | "human";

export interface BusinessHoursConfig {
  days: number[]; // 0=Dom, 1=Seg, ..., 6=Sab
  start_time: string; // "09:00"
  end_time: string; // "18:00"
  timezone: string; // "America/Sao_Paulo"
  slot_duration_min: number; // 30
}

export interface CalendarConnection {
  connected: boolean;
  calendar_email: string | null;
  business_hours: BusinessHoursConfig;
  last_synced_at: string | null;
}

export interface CrmUser {
  id: string;
  email: string;
  full_name: string;
  role: CrmRole;
  active: boolean;
  calendar_connected?: boolean;
  calendar_email?: string | null;
  created_at?: string;
}

export interface CrmAccount {
  id: string;
  company_name: string;
  domain: string;
  cnpj?: string | null;
  platform: EcommercePlatform;
  city?: string | null;
  state_uf?: string | null;
  region?: BrazilRegion | null;
  contact_name?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  owner_id: string;
  owner_name?: string | null;
  opted_out: boolean;
  opted_out_at?: string | null;
  created_at: string;
}

export interface RoiSimulationInputs {
  monthly_revenue_brl: number;
  monthly_orders: number;
  avg_ticket_brl: number;
  contribution_margin_pct: number;
  return_rate_pct: number;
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
  deal_id: string;
  account_id: string;
  channel: OutreachChannel;
  direction: "outbound" | "inbound" | "internal";
  author_type: QualifiedBy;
  author_name: string;
  summary: string;
  body?: string | null;
  created_at: string;
}

export interface CrmDeal {
  id: string;
  account_id: string;
  account: CrmAccount;
  owner_id: string;
  owner_name?: string | null;
  stage: DealStage;
  channel: OutreachChannel;
  qualified_by: QualifiedBy;
  diagnosis_summary?: string | null;
  roi_simulation?: Partial<RoiSimulationInputs> | null;
  meet_url?: string | null;
  google_event_id?: string | null;
  meeting_scheduled_at?: string | null;
  loss_reason?: string | null;
  estimated_mrr_brl?: number | null;
  stage_entered_at: string;
  created_at: string;
  updated_at: string;
  interactions?: CrmInteraction[];
}

export type OutreachQueueStatus =
  | "pending_review"
  | "approved"
  | "sent"
  | "rejected"
  | "blocked_opt_out";

export interface OutreachQueueItem {
  id: string;
  deal_id: string;
  account_id: string;
  company_name: string;
  contact_name?: string | null;
  contact_target: string;
  channel: "email" | "whatsapp";
  subject?: string | null;
  body: string;
  status: OutreachQueueStatus;
  owner_name?: string | null;
  created_at: string;
  reviewed_at?: string | null;
}

export interface FunnelCounts {
  mapped: number;
  qualified_by_agent: number;
  demos: number;
  pilots: number;
  paying_customers: number;
}

export interface FunnelRates {
  mapped_to_qualified_pct: number;
  qualified_to_demo_pct: number;
  demo_to_pilot_pct: number;
  pilot_to_customer_pct: number;
  overall_conversion_pct: number;
}

export interface RegionAnalyticsRow extends FunnelCounts, FunnelRates {
  region: BrazilRegion | "Não informada";
  top_states?: string[];
  bottleneck_stage: string;
  avg_days_in_bottleneck: number;
}

export interface RepAnalyticsRow extends FunnelCounts, FunnelRates {
  owner_id: string;
  owner_name: string;
  role: CrmRole;
  avg_days_to_demo: number;
  stalled_deals_count: number;
  top_loss_reason: string | null;
}

export interface BottleneckInsight {
  scope: "overall" | "region" | "representative";
  scope_label: string;
  stage_from: string;
  stage_to: string;
  drop_pct: number;
  avg_days_stalled: number;
  stalled_count: number;
  recommendation: string;
}

export interface LossReasonStat {
  reason: string;
  count: number;
  pct: number;
}

export interface AnalyticsResponse {
  period: "7d" | "30d" | "90d" | "all";
  channel: OutreachChannel | "all";
  targets?: {
    pilots_min: number;
    pilots_max: number;
    customers_min: number;
    customers_max: number;
  };
  goals?: {
    pilots_min: number;
    pilots_max: number;
    customers_min: number;
    customers_max: number;
  };
  overview: FunnelCounts &
    FunnelRates & {
      avg_days_by_stage: Record<string, number>;
    };
  by_region: RegionAnalyticsRow[];
  by_representative: RepAnalyticsRow[];
  bottlenecks: BottleneckInsight[];
  loss_reasons: LossReasonStat[];
}

export interface CreateAccountPayload {
  company_name: string;
  domain: string;
  cnpj?: string;
  platform: EcommercePlatform;
  city?: string;
  state_uf?: string;
  region?: BrazilRegion;
  contact_name?: string;
  contact_email?: string;
  contact_phone?: string;
  channel: OutreachChannel;
  estimated_mrr_brl?: number;
}
