import { describe, expect, it, vi } from 'vitest';
import {
  classifyLayerSlot,
  runLayeredTryOn,
  shouldUseLayeredTryOn,
} from './layeredTryOn';
import { widgetTranslations } from '../locales/widget-translations';

describe('layered try-on decision', () => {
  const coat = { title: 'Sobretudo Maroni Preto', handle: 'sobretudo-maroni-preto' };
  const sweater = { title: 'Suéter Preto', handle: 'ralph-lauren' };

  it('classifies coat as outerwear and sweater/shirt as top', () => {
    expect(classifyLayerSlot(coat)).toBe('outerwear');
    expect(classifyLayerSlot(sweater)).toBe('top');
    expect(classifyLayerSlot({ title: 'Camisa Maroni Branca' })).toBe('top');
    expect(classifyLayerSlot({ title: 'Calca Alfaiataria Preta' })).toBe('bottom');
    expect(classifyLayerSlot({ garment_slot: 'outerwear', title: 'Peça' })).toBe('outerwear');
  });

  it('uses layered try-on only when a top is suggested under outerwear', () => {
    expect(shouldUseLayeredTryOn({
      currentOuter: coat,
      suggested: sweater,
      hasPreviousResult: true,
      hasOriginalPhoto: true,
    })).toBe(true);
  });

  it('keeps the single try-on for other combinations', () => {
    const base = { hasPreviousResult: true, hasOriginalPhoto: true };
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: coat, suggested: { title: 'Calca Alfaiataria Preta' } })).toBe(false);
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: coat, suggested: { title: 'Jaqueta Jeans' } })).toBe(false);
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: { title: 'Camisa Maroni Preta' }, suggested: sweater })).toBe(false);
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: coat, suggested: sweater, hasOriginalPhoto: false })).toBe(false);
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: coat, suggested: sweater, hasPreviousResult: false })).toBe(false);
  });
});

describe('layered try-on call order and fallback', () => {
  it('runs inner piece on the original photo first, then the outer piece on that result', async () => {
    const calls: string[] = [];
    const runInner = vi.fn(async () => {
      calls.push('original-photo+inner');
      return 'https://cdn.example.com/inner.png';
    });
    const runOuter = vi.fn(async (inner: string) => {
      calls.push(`${inner}+outer`);
      return 'https://cdn.example.com/layered.png';
    });
    const outcome = await runLayeredTryOn({ runInner, runOuter });
    expect(outcome).toEqual({
      ok: true,
      imageUrl: 'https://cdn.example.com/layered.png',
      order: ['inner', 'outer'],
    });
    expect(calls).toEqual([
      'original-photo+inner',
      'https://cdn.example.com/inner.png+outer',
    ]);
  });

  it('stops and reports step 1 when the inner try-on fails', async () => {
    const runOuter = vi.fn(async () => 'https://cdn.example.com/layered.png');
    const outcome = await runLayeredTryOn({
      runInner: async () => null,
      runOuter,
    });
    expect(outcome).toEqual({ ok: false, failedStep: 1, order: ['inner'] });
    expect(runOuter).not.toHaveBeenCalled();
  });

  it('reports step 2 when the outer try-on fails or throws', async () => {
    const failed = await runLayeredTryOn({
      runInner: async () => 'https://cdn.example.com/inner.png',
      runOuter: async () => null,
    });
    expect(failed).toEqual({ ok: false, failedStep: 2, order: ['inner', 'outer'] });

    const thrown = await runLayeredTryOn({
      runInner: async () => 'https://cdn.example.com/inner.png',
      runOuter: async () => {
        throw new Error('HTTP 500');
      },
    });
    expect(thrown.ok).toBe(false);
  });

  it('shows non-technical loading and error copy in pt, es and en', () => {
    const dict = widgetTranslations as unknown as Record<string, Record<string, string>>;
    const langs = Object.keys(dict);
    expect(langs.length).toBeGreaterThanOrEqual(3);
    for (const lang of langs) {
      const loading = dict[lang].layeredTryOnLoading;
      const error = dict[lang].layeredTryOnError;
      expect(loading).toBeTruthy();
      expect(error).toBeTruthy();
      expect(`${loading} ${error}`).not.toMatch(/fal|gpu|http|api|endpoint|provider|timeout|500/i);
    }
    expect(dict.pt.layeredTryOnLoading).toBe('Montando o look em camadas…');
  });
});
