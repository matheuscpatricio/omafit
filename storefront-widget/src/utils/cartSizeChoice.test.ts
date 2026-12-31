import { describe, expect, it } from 'vitest';
import { decideCartSize, listAvailableSizeChoices } from './cartSizeChoice';

const shopifyCatalog = {
  sizes: ['PP', 'P', 'M', 'G', 'GG'],
  colors: ['Preto'],
  variants: [
    { id: 1, available: true, selectedOptions: { Cor: 'Preto', Tamanho: 'PP' } },
    { id: 2, available: true, selectedOptions: { Cor: 'Preto', Tamanho: 'P' } },
    { id: 3, available: true, selectedOptions: { Cor: 'Preto', Tamanho: 'M' } },
    { id: 4, available: false, selectedOptions: { Cor: 'Preto', Tamanho: 'G' } },
    { id: 5, available: true, selectedOptions: { Cor: 'Preto', Tamanho: 'GG' } },
  ],
};

describe('decideCartSize', () => {
  it('adds the recommended size variant when there is a single recommendation', () => {
    const d = decideCartSize({
      catalog: shopifyCatalog,
      selectedVariantOptions: { Cor: 'Preto', Tamanho: 'PP' },
      selectedVariantId: '1',
      recommendationMode: 'single',
      recommendedSize: 'M',
    });
    expect(d).toEqual({ action: 'add', size: 'M', variantId: '3', source: 'recommendation' });
  });

  it('asks the shopper when there is no recommendation, instead of using the page default (PP)', () => {
    const d = decideCartSize({
      catalog: shopifyCatalog,
      selectedVariantOptions: { Cor: 'Preto', Tamanho: 'PP' },
      selectedVariantId: '1',
      recommendationMode: 'none',
      recommendedSize: null,
    });
    expect(d.action).toBe('choose');
    if (d.action === 'choose') {
      expect(d.choices.map((c) => c.label)).toEqual(['PP', 'P', 'M', 'GG']);
    }
  });

  it('asks the shopper when the recommendation is "between", highlighting the closest sizes', () => {
    const d = decideCartSize({
      catalog: shopifyCatalog,
      selectedVariantOptions: { Cor: 'Preto', Tamanho: 'PP' },
      recommendationMode: 'between',
      recommendedSize: 'P',
      alternateSize: 'M',
    });
    expect(d.action).toBe('choose');
    if (d.action === 'choose') expect(d.suggested).toEqual(['P', 'M']);
  });

  it('asks the shopper when the recommended size has no available variant', () => {
    const d = decideCartSize({
      catalog: shopifyCatalog,
      selectedVariantOptions: { Cor: 'Preto', Tamanho: 'PP' },
      selectedVariantId: '1',
      recommendationMode: 'single',
      recommendedSize: 'G',
    });
    expect(d.action).toBe('choose');
  });

  it('asks the shopper when the recommended size is not in the product', () => {
    const d = decideCartSize({
      catalog: shopifyCatalog,
      selectedVariantOptions: { Tamanho: 'PP' },
      recommendationMode: 'single',
      recommendedSize: 'XG',
    });
    expect(d.action).toBe('choose');
  });

  it('adds the size chosen by the shopper', () => {
    const d = decideCartSize({
      catalog: shopifyCatalog,
      selectedVariantOptions: { Cor: 'Preto', Tamanho: 'PP' },
      selectedVariantId: '1',
      recommendationMode: 'none',
      shopperSelectedSize: 'gg',
    });
    expect(d).toEqual({ action: 'add', size: 'GG', variantId: '5', source: 'shopper' });
  });

  it('does not accept a shopper choice that is sold out', () => {
    const d = decideCartSize({
      catalog: shopifyCatalog,
      selectedVariantOptions: { Cor: 'Preto', Tamanho: 'PP' },
      recommendationMode: 'none',
      shopperSelectedSize: 'G',
    });
    expect(d.action).toBe('choose');
  });

  it('adds directly when the product has no size option', () => {
    const d = decideCartSize({
      catalog: { sizes: [], colors: [], variants: [{ id: 9, available: true, title: 'Default Title' }] },
      selectedVariantOptions: {},
      selectedVariantId: '9',
      recommendationMode: 'none',
    });
    expect(d).toEqual({ action: 'add', size: null, variantId: '9', source: 'no_size_option' });
  });

  it('lists sizes without variant ids when the catalog has no variant options (Nuvemshop)', () => {
    const catalog = { sizes: ['P', 'M', 'G'], colors: [], variants: [{ id: '77', available: true }] };
    expect(listAvailableSizeChoices(catalog, { Tamanho: 'P' })).toEqual([
      { label: 'P', variantId: null },
      { label: 'M', variantId: null },
      { label: 'G', variantId: null },
    ]);
    const d = decideCartSize({
      catalog,
      selectedVariantOptions: { Tamanho: 'P' },
      selectedVariantId: '77',
      recommendationMode: 'single',
      recommendedSize: 'M',
    });
    expect(d).toEqual({ action: 'add', size: 'M', variantId: null, source: 'recommendation' });
  });

  it('does not confuse P with PP', () => {
    const d = decideCartSize({
      catalog: shopifyCatalog,
      selectedVariantOptions: { Tamanho: 'PP' },
      recommendationMode: 'single',
      recommendedSize: 'P',
    });
    expect(d).toEqual({ action: 'add', size: 'P', variantId: '2', source: 'recommendation' });
  });
});
