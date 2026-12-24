export type StorePlatform = "shopify" | "nuvemshop";

export type CampaignStatus = "draft" | "scheduled" | "running" | "completed" | "cancelled";

export type CampaignGenerationMode = "personalized_tryon" | "template_only" | "existing_tryon";

export type RecipientStatus =
  | "pending"
  | "generating"
  | "ready_to_send"
  | "processing"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "cancelled";

export interface StoreRef {
  store_platform: StorePlatform;
  store_key: string;
  shop_domain?: string | null;
}

export interface WhatsappSegmentFilter {
  product_handles?: string[];
  collection_handles?: string[];
  tryon_since_days?: number;
  recommended_size?: string;
  has_marketing_consent?: boolean;
  has_photo_consent?: boolean;
}

export interface WhatsappConnectionRow {
  id: string;
  store_platform: StorePlatform;
  store_key: string;
  shop_domain: string | null;
  waba_id: string | null;
  phone_number_id: string;
  display_phone: string | null;
  access_token: string;
}

export interface WhatsappTemplateRow {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components: unknown;
}

export interface WhatsappCampaignStats {
  pending: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
}

export const MARKETING_RATE_USD_BR = 0.0625;

/** Preço cobrado ao lojista por mensagem marketing entregue (linha única). */
export const WHATSAPP_MESSAGE_PRICE_USD = 0.07;
