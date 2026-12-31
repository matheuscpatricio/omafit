import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SizeCalculator } from '../components/SizeCalculator';
import { fetchOmafitProductByHandle } from './omafitCatalogClient';

const tryOnWidgetSrc = readFileSync(
  new URL('../components/TryOnWidget.tsx', import.meta.url),
  'utf8',
);

describe('photo back navigation & calculator state preservation', () => {
  it('preserves height, weight, age and keeps CTAs enabled when initialData is passed (including with forcedGender)', () => {
    const html = renderToStaticMarkup(
      React.createElement(SizeCalculator, {
        onComplete: () => {},
        onContinueWithoutPhoto: () => {},
        defaultGender: 'male',
        forcedGender: 'male',
        language: 'pt',
        initialData: {
          gender: 'male',
          height: 175,
          weight: 75,
          bodyType: 1.0,
          fit: 1.0,
          bodyTypeIndex: 0,
          fitIndex: 1,
          ageYears: 30,
          confirmedAdult: true,
        },
      }),
    );
    expect(html).toContain('value="175"');
    expect(html).toContain('value="75"');
    expect(html).toContain('value="30"');
    expect(html).not.toContain('disabled=""');
  });

  it('passes initialData={sizeData} and re-triggers loadSizeChart on Continuar sem foto even when gender did not change', () => {
    expect(tryOnWidgetSrc).toContain('initialData={sizeData}');
    expect(tryOnWidgetSrc).toContain('setFormOnlySizingRequestSeq((n) => n + 1);');
    const depsIdx = tryOnWidgetSrc.indexOf('loadSizeChart();');
    expect(depsIdx).toBeGreaterThan(-1);
    expect(tryOnWidgetSrc.slice(depsIdx, depsIdx + 260)).toContain('formOnlySizingRequestSeq');
  });
});

describe('style chat Experimentar & relative App Proxy URL', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetchOmafitProductByHandle supports relative baseUrl (/apps/omafit) without throwing Invalid URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        product: {
          id: '9315087384826',
          handle: 'calca-alfaiataria-preta',
          title: 'Calca Alfaiataria Preta',
          product_type: '',
          url: '',
          images: ['https://cdn.shopify.com/img.png'],
          image_url: 'https://cdn.shopify.com/img.png',
          catalog: { sizes: ['36', '38', '40'], colors: ['Black'], variants: [] },
        },
        error: null,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchOmafitProductByHandle({
      baseUrl: '/apps/omafit',
      secret: 'proxy',
      shopDomain: 'arrascaneta-2.myshopify.com',
      publicId: 'wgt_pub_229480be8fa36c33fa277c15',
      handle: 'calca-alfaiataria-preta',
    });

    expect(result.error).toBeNull();
    expect(result.product?.handle).toBe('calca-alfaiataria-preta');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl.startsWith('/apps/omafit/api/widget/product-by-handle?')).toBe(true);
    expect(calledUrl).toContain('handle=calca-alfaiataria-preta');
    expect(calledUrl).toContain('shop_domain=arrascaneta-2.myshopify.com');
  });

  it('guards handleSuggestedProductTryOn with tryOnNeedsPhoto when autoSubmitTryOn runs without a photo', () => {
    const fnIdx = tryOnWidgetSrc.indexOf('const handleSuggestedProductTryOn =');
    expect(fnIdx).toBeGreaterThan(-1);
    const slice = tryOnWidgetSrc.slice(fnIdx, fnIdx + 900);
    expect(slice).toContain('options?.autoSubmitTryOn && !modelImage');
    expect(slice).toContain("t('tryOnNeedsPhoto')");
  });
});
