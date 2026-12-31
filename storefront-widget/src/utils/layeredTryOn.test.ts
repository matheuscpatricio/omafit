const WIDGET_REL = '../components/TryOnWidget.tsx';
import { describe, expect, it } from 'vitest';
import {
  buildInnerPieceOnlyCaption,
  classifyLayerSlot,
  shouldUseLayeredTryOn,
} from './layeredTryOn';

describe('inner piece shown on the original photo', () => {
  const coat = { title: 'Sobretudo Maroni Preto', handle: 'sobretudo-maroni-preto' };
  const sweater = { title: 'Suéter Preto', handle: 'ralph-lauren' };

  it('classifies coat as outerwear and sweater/shirt as top', () => {
    expect(classifyLayerSlot(coat)).toBe('outerwear');
    expect(classifyLayerSlot(sweater)).toBe('top');
    expect(classifyLayerSlot({ title: 'Camisa Maroni Branca' })).toBe('top');
    expect(classifyLayerSlot({ title: 'Calca Alfaiataria Preta' })).toBe('bottom');
    expect(classifyLayerSlot({ garment_slot: 'outerwear', title: 'Peça' })).toBe('outerwear');
  });

  it('shows only the suggested top when it goes under the current outerwear', () => {
    expect(shouldUseLayeredTryOn({
      currentOuter: coat,
      suggested: sweater,
      hasPreviousResult: true,
      hasOriginalPhoto: true,
    })).toBe(true);
  });

  it('keeps chaining on the previous result for other combinations', () => {
    const base = { hasPreviousResult: true, hasOriginalPhoto: true };
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: coat, suggested: { title: 'Calca Alfaiataria Preta' } })).toBe(false);
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: coat, suggested: { title: 'Jaqueta Jeans' } })).toBe(false);
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: { title: 'Camisa Maroni Preta' }, suggested: sweater })).toBe(false);
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: coat, suggested: sweater, hasOriginalPhoto: false })).toBe(false);
    expect(shouldUseLayeredTryOn({ ...base, currentOuter: coat, suggested: sweater, hasPreviousResult: false })).toBe(false);
  });

  it('explains in the chat that the inner piece is shown without the outer piece', () => {
    expect(buildInnerPieceOnlyCaption('pt', sweater, coat)).toBe('Mostrando Suéter Preto sem Sobretudo Maroni Preto.');
    expect(buildInnerPieceOnlyCaption('es', sweater, coat)).toBe('Mostrando Suéter Preto sin Sobretudo Maroni Preto.');
    expect(buildInnerPieceOnlyCaption('en', sweater, coat)).toBe('Showing Suéter Preto without Sobretudo Maroni Preto.');
    for (const lang of ['pt', 'es', 'en'] as const) {
      const line = buildInnerPieceOnlyCaption(lang, {}, {});
      expect(line).not.toMatch(/fal|gpu|http|api|endpoint|provider|timeout|layered|camada/i);
    }
  });
});

describe('widget wiring for the inner-piece case', () => {
  it('tries the suggested inner piece on the original photo and keeps other suggestions chained', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const widgetPath = fileURLToPath(new URL(WIDGET_REL, import.meta.url));
    const src = readFileSync(widgetPath, 'utf8');
    expect(src).toContain('shouldUseLayeredTryOn({');
    expect(src).toContain('forceOriginalPersonPhoto: innerPieceOnly');
    expect(src).toContain('priorTryOnOutputAsPerson: innerPieceOnly ? false : Boolean(priorBaseUrl)');
    expect(src).toContain('!tryOnOpts?.forceOriginalPersonPhoto');
    expect(src).toContain('buildInnerPieceOnlyCaption(');
  });
});
