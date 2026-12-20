import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchShopperProfile,
  hasRequiredShopperProfilePayload,
  recordShopperProfileEvent,
  saveShopperProfile,
  setShopperDeviceIdFromParent,
} from './shopperProfile';

describe('shopperProfile payload guard', () => {
  const storage = new Map<string, string>();
  const fetchMock = vi.fn();

  beforeEach(() => {
    storage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, String(value));
        },
        removeItem: (key: string) => {
          storage.delete(key);
        },
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not send POST when device_id is missing', async () => {
    expect(
      hasRequiredShopperProfilePayload({
        shopDomain: 'arrascaneta-2.myshopify.com',
        publicId: 'wgt_pub_123',
      })
    ).toBe(false);

    const res = await fetchShopperProfile({
      shopDomain: 'arrascaneta-2.myshopify.com',
      publicId: 'wgt_pub_123',
    });
    expect(res).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    await recordShopperProfileEvent(
      { shopDomain: 'arrascaneta-2.myshopify.com', publicId: 'wgt_pub_123' },
      'profile_offered'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not send POST when shop_domain or public_id is missing', async () => {
    setShopperDeviceIdFromParent('dev_12345');

    expect(await fetchShopperProfile({ shopDomain: '', publicId: 'wgt_pub_123' })).toBeNull();
    expect(
      await fetchShopperProfile({ shopDomain: 'arrascaneta-2.myshopify.com', publicId: '   ' })
    ).toBeNull();
    expect(
      await saveShopperProfile(
        { shopDomain: 'arrascaneta-2.myshopify.com', publicId: '' },
        { gender: 'male', height: 175, weight: 74, bodyType: 1, fit: 1 }
      )
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends POST with normalized shop_domain, public_id, and device_id when all are present', async () => {
    setShopperDeviceIdFromParent('dev_12345');
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ profile: null }),
    });

    await fetchShopperProfile({
      shopDomain: 'https://ArraScaneta-2.myshopify.com/',
      publicId: ' wgt_pub_123 ',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init?.body || '{}'));
    expect(body).toEqual({
      action: 'fetch',
      shop_domain: 'arrascaneta-2.myshopify.com',
      public_id: 'wgt_pub_123',
      device_id: 'dev_12345',
    });
  });
});
