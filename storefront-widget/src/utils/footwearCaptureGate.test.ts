import { describe, expect, it } from 'vitest';
import {
  isShopperAccountReadyForFootwearResult,
  parseOptionalBooleanFlag,
  resolveFootwearCaptureFlags,
  shouldGateFootwearResultForCapture,
} from './footwearCaptureGate';
import { getShopperCaptureMode, shouldPromptWhatsappAfterSocialLogin } from './shopperAccount';

describe('footwearCaptureGate', () => {
  it('parses optional boolean flags from props, URL params, and postMessage payloads', () => {
    expect(parseOptionalBooleanFlag(true)).toBe(true);
    expect(parseOptionalBooleanFlag(false)).toBe(false);
    expect(parseOptionalBooleanFlag('true')).toBe(true);
    expect(parseOptionalBooleanFlag('false')).toBe(false);
    expect(parseOptionalBooleanFlag('1')).toBe(true);
    expect(parseOptionalBooleanFlag('0')).toBe(false);
    expect(parseOptionalBooleanFlag('')).toBeUndefined();
    expect(parseOptionalBooleanFlag(undefined)).toBeUndefined();
    expect(parseOptionalBooleanFlag(null)).toBeUndefined();
  });

  it('resolves all 4 toggle scenarios with prop precedence over fetched state', () => {
    expect(
      resolveFootwearCaptureFlags({
        propEmail: true,
        propWhatsapp: true,
        stateEmail: false,
        stateWhatsapp: false,
      }),
    ).toEqual({
      effectiveCaptureEmailEnabled: true,
      effectiveCaptureWhatsappEnabled: true,
      shopperCaptureDisabled: false,
    });

    expect(
      resolveFootwearCaptureFlags({
        propEmail: true,
        propWhatsapp: false,
        stateEmail: false,
        stateWhatsapp: true,
      }),
    ).toEqual({
      effectiveCaptureEmailEnabled: true,
      effectiveCaptureWhatsappEnabled: false,
      shopperCaptureDisabled: false,
    });

    expect(
      resolveFootwearCaptureFlags({
        propEmail: false,
        propWhatsapp: true,
        stateEmail: true,
        stateWhatsapp: false,
      }),
    ).toEqual({
      effectiveCaptureEmailEnabled: false,
      effectiveCaptureWhatsappEnabled: true,
      shopperCaptureDisabled: false,
    });

    expect(
      resolveFootwearCaptureFlags({
        propEmail: false,
        propWhatsapp: false,
        stateEmail: true,
        stateWhatsapp: true,
      }),
    ).toEqual({
      effectiveCaptureEmailEnabled: false,
      effectiveCaptureWhatsappEnabled: false,
      shopperCaptureDisabled: true,
    });
  });

  it('gates measure-result for the 4 toggle scenarios (photo and manual cm flows)', () => {
    const base = {
      shopDomain: 'loja-teste.myshopify.com',
      publicId: 'pub_footwear_123',
      shopperAccountResolved: false,
      shopperAccountSkipped: false,
      verifiedShopperPhoneMasked: null,
    };

    // 1. Both enabled -> must gate before measure-result
    expect(
      shouldGateFootwearResultForCapture({
        ...base,
        captureEmailEnabled: true,
        captureWhatsappEnabled: true,
      }),
    ).toBe(true);
    expect(getShopperCaptureMode({ captureEmailEnabled: true, captureWhatsappEnabled: true })).toBe('both');

    // 2. Email only -> gates until saved or skipped
    expect(
      shouldGateFootwearResultForCapture({
        ...base,
        captureEmailEnabled: true,
        captureWhatsappEnabled: false,
      }),
    ).toBe(true);
    expect(
      shouldGateFootwearResultForCapture({
        ...base,
        captureEmailEnabled: true,
        captureWhatsappEnabled: false,
        shopperAccountSkipped: true,
      }),
    ).toBe(false);
    expect(getShopperCaptureMode({ captureEmailEnabled: true, captureWhatsappEnabled: false })).toBe('email_only');

    // 3. WhatsApp only -> mandatory, cannot be bypassed by skip
    expect(
      shouldGateFootwearResultForCapture({
        ...base,
        captureEmailEnabled: false,
        captureWhatsappEnabled: true,
      }),
    ).toBe(true);
    expect(
      shouldGateFootwearResultForCapture({
        ...base,
        captureEmailEnabled: false,
        captureWhatsappEnabled: true,
        shopperAccountSkipped: true,
      }),
    ).toBe(true);
    expect(
      shouldGateFootwearResultForCapture({
        ...base,
        captureEmailEnabled: false,
        captureWhatsappEnabled: true,
        shopperAccountResolved: true,
      }),
    ).toBe(false);
    expect(getShopperCaptureMode({ captureEmailEnabled: false, captureWhatsappEnabled: true })).toBe('whatsapp_only');

    // 4. Both disabled -> skip prompt and go straight to measure-result
    expect(
      shouldGateFootwearResultForCapture({
        ...base,
        captureEmailEnabled: false,
        captureWhatsappEnabled: false,
      }),
    ).toBe(false);
    expect(getShopperCaptureMode({ captureEmailEnabled: false, captureWhatsappEnabled: false })).toBe('none');
  });

  it('requires WhatsApp after Google/Apple login when captureWhatsappEnabled is true', () => {
    const shopperWithoutPhone = {
      id: 'shp_1',
      email_masked: 'm***@gmail.com',
      phone_masked: null,
      first_name: 'Matheus',
      email_verified: true,
      agentic_share_enabled: false,
    };
    const shopperWithPhone = {
      ...shopperWithoutPhone,
      phone_masked: '+55****9999',
    };

    expect(
      isShopperAccountReadyForFootwearResult({
        verifiedShopper: shopperWithoutPhone,
        captureWhatsappEnabled: true,
      }),
    ).toBe(false);
    expect(shouldPromptWhatsappAfterSocialLogin({ captureWhatsappEnabled: true, existingPhoneMasked: shopperWithoutPhone.phone_masked })).toBe(true);

    expect(
      isShopperAccountReadyForFootwearResult({
        verifiedShopper: shopperWithPhone,
        captureWhatsappEnabled: true,
      }),
    ).toBe(true);
    expect(shouldPromptWhatsappAfterSocialLogin({ captureWhatsappEnabled: true, existingPhoneMasked: shopperWithPhone.phone_masked })).toBe(false);

    expect(
      isShopperAccountReadyForFootwearResult({
        verifiedShopper: shopperWithoutPhone,
        captureWhatsappEnabled: false,
      }),
    ).toBe(true);
  });
});
