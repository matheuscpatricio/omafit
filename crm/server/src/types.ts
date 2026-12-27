export type CrmRole = "admin" | "representative" | "agency";
export type Platform = "shopify" | "nuvemshop" | "vtex" | "other";
export type AccountChannel = "direct" | "representative" | "agency";
export type DealStage =
  | "mapped" | "qualified" | "diagnosis_roi" | "meeting_booked"
  | "pilot" | "negotiation" | "won" | "lost";
export type QualifiedBy = "agent" | "human";
export type ActorType = "agent" | "human" | "system";

export const DEAL_STAGES: DealStage[] = [
  "mapped", "qualified", "diagnosis_roi", "meeting_booked", "pilot", "negotiation", "won", "lost",
];

export interface CrmUser {
  id: string;
  auth_user_id: string | null;
  email: string;
  name: string;
  role: CrmRole;
  region: string | null;
  active: boolean;
  invited_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CrmAccount {
  id: string;
  name: string;
  domain: string;
  cnpj: string | null;
  platform: Platform;
  decision_maker_name: string | null;
  decision_maker_email: string | null;
  decision_maker_phone: string | null;
  city: string | null;
  state_uf: string | null;
  region: string | null;
  channel: AccountChannel;
  owner_user_id: string | null;
  protected_until: string | null;
  opt_out: boolean;
  created_at: string;
  updated_at: string;
}

export interface CrmDeal {
  id: string;
  account_id: string;
  owner_user_id: string | null;
  stage: DealStage;
  qualified_by: QualifiedBy | null;
  estimated_mrr_brl: number | null;
  preliminary_diagnosis: string | null;
  roi_assumptions: Record<string, unknown> | null;
  roi_result: Record<string, unknown> | null;
  cal_booking_id: string | null;
  google_event_id: string | null;
  meet_url: string | null;
  meeting_scheduled_at: string | null;
  loss_reason: string | null;
  stage_entered_at: string;
  created_at: string;
  updated_at: string;
}

export interface CrmStageHistory {
  id: string;
  deal_id: string;
  from_stage: string | null;
  to_stage: string;
  changed_by_type: ActorType;
  changed_by_user_id: string | null;
  entered_at: string;
  exited_at: string | null;
}

export interface CrmInteraction {
  id: string;
  account_id: string;
  deal_id: string | null;
  author_type: "agent" | "human";
  author_user_id: string | null;
  channel: "email" | "whatsapp" | "call" | "meeting" | "note";
  direction: "inbound" | "outbound" | "internal";
  subject: string | null;
  content: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type OutreachStatus = "pending_review" | "approved" | "rejected" | "sent" | "failed";

export interface CrmOutreach {
  id: string;
  account_id: string;
  deal_id: string | null;
  channel: "email" | "whatsapp";
  recipient: string;
  subject: string | null;
  message_body: string;
  template_name: string | null;
  status: OutreachStatus;
  created_by_type: "agent" | "human";
  reviewed_by: string | null;
  reviewed_at: string | null;
  sent_at: string | null;
  provider_message_id: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface CrmOptOut {
  id: string;
  domain: string | null;
  email: string | null;
  phone_e164: string | null;
  reason: string | null;
  source: string;
  created_at: string;
}

export interface BusinessHours {
  timezone: string;
  days: number[];
  start: string;
  end: string;
  slotMinutes: number;
}

export const DEFAULT_BUSINESS_HOURS: BusinessHours = {
  timezone: "America/Sao_Paulo",
  days: [1, 2, 3, 4, 5],
  start: "09:00",
  end: "18:00",
  slotMinutes: 30,
};

export interface CrmCalendarConnection {
  id: string;
  crm_user_id: string;
  provider: "google";
  calendar_email: string;
  calendar_id: string;
  encrypted_access_token: string;
  encrypted_refresh_token: string;
  token_expires_at: string | null;
  business_hours: BusinessHours;
  created_at: string;
  updated_at: string;
}

export interface Actor {
  type: ActorType;
  userId: string | null;
}

export type MappingItemStatus =
  | "queued"
  | "processing"
  | "mapped"
  | "duplicate_protected"
  | "opted_out"
  | "error";

export const MAPPING_ITEM_STATUSES: MappingItemStatus[] = [
  "queued",
  "processing",
  "mapped",
  "duplicate_protected",
  "opted_out",
  "error",
];

export interface CrmMappingBatch {
  id: string;
  name: string;
  owner_user_id: string;
  created_by_user_id: string;
  region: string | null;
  notes: string | null;
  auto_queue_outreach: boolean;
  created_at: string;
  updated_at: string;
}

export interface CrmMappingItem {
  id: string;
  batch_id: string;
  owner_user_id: string;
  raw_input: string;
  store_name: string | null;
  domain: string | null;
  website_url: string | null;
  instagram_handle: string | null;
  notes: string | null;
  status: MappingItemStatus;
  account_id: string | null;
  deal_id: string | null;
  outreach_id: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  completed_at: string | null;
  result_summary: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export type AgentChatKey = "ronald" | "dexter" | "all";
export const AGENT_CHAT_KEYS: AgentChatKey[] = ["ronald", "dexter", "all"];

export type AgentMessageSenderType = "partner" | "agent";
export type AgentMessageStatus = "pending" | "acknowledged" | "replied";
export const AGENT_MESSAGE_STATUSES: AgentMessageStatus[] = ["pending", "acknowledged", "replied"];

export interface CrmAgentMessage {
  id: string;
  agent_key: AgentChatKey;
  sender_type: AgentMessageSenderType;
  sender_user_id: string | null;
  sender_name: string;
  body: string;
  status: AgentMessageStatus;
  is_pinned: boolean;
  reply_to_id: string | null;
  created_at: string;
  updated_at: string;
}
