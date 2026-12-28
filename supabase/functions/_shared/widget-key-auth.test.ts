import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeShopDomainForWidget, validateWidgetKey } from './widget-key-auth';

describe('widget-key-auth & shopper-account domain normalization', () => {
  it('preserves canonical nuvemshop/<id> and wix/<id> domains while normalizing standard hostnames', () => {
    expect(normalizeShopDomainForWidget('nuvemshop/6994912')).toBe('nuvemshop/6994912');
    expect(normalizeShopDomainForWidget('https://NUVEMSHOP/6994912/produtos/sueter')).toBe('nuvemshop/6994912');
    expect(normalizeShopDomainForWidget('wix/site-abc-123')).toBe('wix/site-abc-123');
    expect(normalizeShopDomainForWidget('https://WIX/site-abc-123/home')).toBe('wix/site-abc-123');
    expect(normalizeShopDomainForWidget('https://arrascaneta.lojavirtualnuvem.com.br/produtos/x')).toBe(
      'arrascaneta.lojavirtualnuvem.com.br',
    );
    expect(normalizeShopDomainForWidget('MyStore.myshopify.com/products/abc')).toBe(
      'mystore.myshopify.com',
    );
  });

  it('validates nuvemshop/<id> against a widget_keys row whose alias lives in domain', async () => {
    const fakeSupabase = {
      from: (table: string) => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () =>
              table === 'widget_keys'
                ? {
                    data: {
                      id: 'wk-1',
                      status: 'active',
                      shop_domain: 'arrascaneta.lojavirtualnuvem.com.br',
                      domain: 'nuvemshop/6994912',
                    },
                    error: null,
                  }
                : { data: null, error: null },
          }),
        }),
      }),
    };

    const res = await validateWidgetKey(
      fakeSupabase as never,
      'wgt_pub_81e53747f5f50619bc6be5c6',
      'nuvemshop/6994912',
    );
    expect(res).toEqual({ ok: true });
  });

  it('ensures shopper-account delegates normalizeShopDomain to normalizeShopDomainForWidget', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/functions/shopper-account/index.ts'),
      'utf8',
    );
    expect(src).toContain('normalizeShopDomainForWidget');
    const fnIdx = src.indexOf('function normalizeShopDomain(');
    expect(fnIdx).toBeGreaterThan(-1);
    expect(src.slice(fnIdx, fnIdx + 220)).toContain('normalizeShopDomainForWidget');
  });
});
