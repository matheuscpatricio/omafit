import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildShopperAccountConsents,
  clearOpaqueShopperToken,
  isOpaqueShopperToken,
  normalizeShopperEmailInput,
  readOpaqueShopperToken,
  requestShopperAccountOtp,
  SHOPPER_SESSION_STORAGE_KEY,
  writeOpaqueShopperToken,
} from './shopperAccount';

describe('shopperAccount utils (PR-C)', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      parent: null,
    });
  });

  it('accepts opaque omf_ses_ tokens and rejects raw Supabase JWTs', () => {
    const opaque = 'omf_ses_abcdefghijklmnopqrstuvwxyz0123456789';
    const rawJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig';

    expect(isOpaqueShopperToken(opaque)).toBe(true);
    expect(isOpaqueShopperToken(rawJwt)).toBe(false);
    expect(isOpaqueShopperToken('short')).toBe(false);

    expect(writeOpaqueShopperToken(rawJwt)).toBe(false);
    expect(readOpaqueShopperToken()).toBeNull();

    expect(writeOpaqueShopperToken(opaque)).toBe(true);
    expect(readOpaqueShopperToken()).toBe(opaque);
    expect(window.localStorage.getItem(SHOPPER_SESSION_STORAGE_KEY)).toBe(opaque);

    clearOpaqueShopperToken();
    expect(readOpaqueShopperToken()).toBeNull();
  });

  it('normalizes and validates email addresses', () => {
    expect(normalizeShopperEmailInput('  Matheus@Omafit.CO ')).toBe('matheus@omafit.co');
    expect(normalizeShopperEmailInput('invalid-email')).toBeNull();
    expect(normalizeShopperEmailInput('')).toBeNull();
  });

  it('keeps agentic_measurements_share unchecked/absent unless explicitly opted in', () => {
    const withoutAgentic = buildShopperAccountConsents({
      agenticShareChecked: false,
      platform: 'shopify',
    });
    expect(withoutAgentic.map((c) => c.scope)).toEqual(['account_profile_storage']);

    const withAgentic = buildShopperAccountConsents({
      agenticShareChecked: true,
      platform: 'nuvemshop',
    });
    expect(withAgentic.map((c) => c.scope)).toEqual([
      'account_profile_storage',
      'agentic_measurements_share',
    ]);
  });

  it('returns structured error without throwing on 429 rate limit or network failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: 'rate_limit_exceeded', retry_after_seconds: 900 }),
      }),
    );

    const rl = await requestShopperAccountOtp({
      shopDomain: 'arrascaneta-2.myshopify.com',
      publicId: 'wgt_pub_123',
      deviceId: 'dev_1',
      email: 'shopper@example.com',
    });
    expect(rl.ok).toBe(false);
    expect(rl.status).toBe(429);
    expect(rl.errorCode).toBe('rate_limit_exceeded');
  });
});
