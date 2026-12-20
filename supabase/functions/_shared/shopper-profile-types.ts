export interface ShopperMeasurements {
  gender?: string;
  height?: number;
  weight?: number;
  bodyType?: number;
  fit?: number;
  age?: number | null;
  chest?: number | null;
  waist?: number | null;
  hip?: number | null;
  footLengthCm?: number | null;
  [key: string]: unknown;
}

export interface ShopperTryonHistoryEntry {
  product_handle?: string | null;
  recommended_size?: string | null;
  result_image_url?: string | null;
  tryon_session_id?: string | null;
  created_at?: string;
}

export type ShopperProfileEventName =
  | "profile_offered"
  | "profile_accepted"
  | "profile_saved"
  | "profile_skipped_calculator"
  | "profile_deleted"
  | "marketing_whatsapp_opted_in"
  | "marketing_whatsapp_revoked"
  | "marketing_photo_opted_in"
  | "marketing_photo_revoked";

export interface ShopperProfilePutBody {
  shop_domain: string;
  device_id: string;
  public_id: string;
  email?: string | null;
  phone_e164?: string | null;
  measurements?: ShopperMeasurements;
  consent_granted?: boolean;
  consent_revoked?: boolean;
  model_image_url?: string | null;
  marketing_whatsapp_opt_in?: boolean;
  marketing_photo_opt_in?: boolean;
}

export interface ShopperProfileEventBody {
  shop_domain: string;
  device_id: string;
  public_id: string;
  event: ShopperProfileEventName;
}

export interface ShopperProfileHistoryBody {
  shop_domain: string;
  device_id: string;
  public_id: string;
  entry: ShopperTryonHistoryEntry;
}

export interface ShopperProfileMarketingBody {
  shop_domain: string;
  device_id: string;
  public_id: string;
  phone_e164?: string | null;
  marketing_whatsapp_opt_in?: boolean;
  marketing_photo_opt_in?: boolean;
  model_image_url?: string | null;
}

export interface ShopperProfileResponse {
  id: string;
  shop_domain: string;
  device_id: string;
  email?: string | null;
  phone_e164_masked?: string | null;
  measurements: ShopperMeasurements;
  consent_granted_at?: string | null;
  consent_revoked_at?: string | null;
  marketing_whatsapp_consent_at?: string | null;
  marketing_whatsapp_revoked_at?: string | null;
  marketing_photo_consent_at?: string | null;
  marketing_photo_revoked_at?: string | null;
  history: ShopperTryonHistoryEntry[];
  updated_at?: string;
}
