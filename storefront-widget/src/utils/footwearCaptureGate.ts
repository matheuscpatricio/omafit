import type { ShopperSessionSummary } from './shopperAccount';

export function parseOptionalBooleanFlag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  return undefined;
}

export function resolveFootwearCaptureFlags(input: {
  propEmail?: boolean;
  propWhatsapp?: boolean;
  stateEmail: boolean;
  stateWhatsapp: boolean;
}): {
  effectiveCaptureEmailEnabled: boolean;
  effectiveCaptureWhatsappEnabled: boolean;
  shopperCaptureDisabled: boolean;
} {
  const effectiveCaptureEmailEnabled =
    typeof input.propEmail === 'boolean' ? input.propEmail : input.stateEmail;
  const effectiveCaptureWhatsappEnabled =
    typeof input.propWhatsapp === 'boolean' ? input.propWhatsapp : input.stateWhatsapp;
  return {
    effectiveCaptureEmailEnabled,
    effectiveCaptureWhatsappEnabled,
    shopperCaptureDisabled: !effectiveCaptureEmailEnabled && !effectiveCaptureWhatsappEnabled,
  };
}

export function isShopperAccountReadyForFootwearResult(input: {
  verifiedShopper: ShopperSessionSummary | null;
  captureWhatsappEnabled: boolean;
}): boolean {
  if (!input.verifiedShopper) return false;
  if (input.captureWhatsappEnabled) {
    return Boolean(input.verifiedShopper.phone_masked && String(input.verifiedShopper.phone_masked).trim());
  }
  return true;
}

export function shouldGateFootwearResultForCapture(input: {
  captureEmailEnabled: boolean;
  captureWhatsappEnabled: boolean;
  shopDomain?: string | null;
  publicId?: string | null;
  shopperAccountResolved: boolean;
  shopperAccountSkipped: boolean;
  verifiedShopperPhoneMasked?: string | null;
}): boolean {
  if (!input.captureEmailEnabled && !input.captureWhatsappEnabled) return false;
  if (!String(input.shopDomain || '').trim() || !String(input.publicId || '').trim()) return false;
  if (input.captureWhatsappEnabled) {
    if (input.shopperAccountResolved) return false;
    if (input.verifiedShopperPhoneMasked && String(input.verifiedShopperPhoneMasked).trim()) {
      return false;
    }
    return true;
  }
  if (input.shopperAccountResolved || input.shopperAccountSkipped) return false;
  return true;
}
