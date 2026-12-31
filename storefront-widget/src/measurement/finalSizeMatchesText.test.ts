import { describe, expect, it } from 'vitest';
import { estimateBody } from './engine';
import { recommendSize } from './recommend';
import { decideCartSize } from '../utils/cartSizeChoice';

const chart = [
  { size: 'P', peito: 88, cintura: 72, quadril: 92 },
  { size: 'M', peito: 96, cintura: 80, quadril: 100 },
  { size: 'G', peito: 104, cintura: 88, quadril: 108 },
];
const catalog = {
  sizes: ['P', 'M', 'G'],
  colors: ['Preto'],
  variants: [
    { id: 1, available: true, selectedOptions: { Cor: 'Preto', Tamanho: 'P' } },
    { id: 2, available: true, selectedOptions: { Cor: 'Preto', Tamanho: 'M' } },
    { id: 3, available: true, selectedOptions: { Cor: 'Preto', Tamanho: 'G' } },
  ],
};

function estimateAt(chest: number, sigma: number) {
  const estimate = estimateBody({ heightCm: 175, weightKg: 75, gender: 'male', ageYears: 30 });
  estimate.measurements.chest = { cm: chest, uncertaintyCm: sigma };
  estimate.measurements.waist = { cm: chest - 16, uncertaintyCm: sigma };
  estimate.measurements.hip = { cm: chest + 4, uncertaintyCm: sigma };
  estimate.method = 'photo+imc';
  estimate.photoUsed = true;
  return estimate;
}

/** Tamanho com que a frase final do texto conclui, lido do próprio texto. */
function concludingSizeInText(hint: string | null): string | null {
  if (!hint) return null;
  const m =
    hint.match(/(?:escolha|elige|choose)\s+([^\s.]+)\.$/i) ||
    hint.match(/,\s+([^\s,]+)\s+(?:equilibra|balances)\b/i);
  return m ? m[1] : null;
}

function cartDecision(rec: ReturnType<typeof recommendSize>) {
  return decideCartSize({
    catalog,
    selectedVariantOptions: { Cor: 'Preto', Tamanho: 'P' },
    recommendationMode: rec.mode,
    recommendedSize: rec.primarySize,
    alternateSize: rec.alternateSize,
    finalSize: rec.finalSize,
  });
}

describe('tamanho no carrinho = tamanho final do texto da recomendação', () => {
  for (const locale of ['pt', 'es', 'en'] as const) {
    it(`matches in every mode, fit preference and language (${locale})`, () => {
      let betweenWithFinal = 0;
      let betweenDiffersFromPrimary = 0;
      let singles = 0;
      for (const fitIndex of [0, 1, 2]) {
        for (let chest = 84; chest <= 108; chest += 0.5) {
          for (const sigma of [1, 2, 3]) {
            const rec = recommendSize({ estimate: estimateAt(chest, sigma), chart, fitIndex, elasticity: 'light', locale });
            const d = cartDecision(rec);
            if (rec.mode === 'between') {
              const textSize = concludingSizeInText(rec.hint);
              expect(textSize).not.toBeNull();
              expect(rec.finalSize).toBe(textSize);
              expect(rec.fullText.endsWith(rec.hint as string) || rec.fullText.includes(`${rec.hint} `)).toBe(true);
              expect(d).toMatchObject({ action: 'add', size: textSize, source: 'recommendation' });
              betweenWithFinal += 1;
              if (rec.primarySize !== rec.finalSize) betweenDiffersFromPrimary += 1;
            } else if (rec.mode === 'single') {
              expect(rec.finalSize).toBe(rec.primarySize);
              expect(rec.headline).toContain(rec.finalSize as string);
              expect(d).toMatchObject({ action: 'add', size: rec.primarySize, source: 'recommendation' });
              singles += 1;
            } else {
              expect(rec.finalSize).toBeNull();
              expect(d.action).toBe('choose');
            }
          }
        }
      }
      expect(betweenWithFinal).toBeGreaterThan(0);
      expect(betweenDiffersFromPrimary).toBeGreaterThan(0);
      expect(singles).toBeGreaterThan(0);
    });
  }

  it('between P/M that concludes with M adds M, not the primary P', () => {
    const rec = recommendSize({ estimate: estimateAt(88, 1), chart, fitIndex: 2, elasticity: 'light' });
    expect(rec.mode).toBe('between');
    expect([rec.primarySize, rec.alternateSize]).toEqual(['P', 'M']);
    expect(rec.hint).toBe('Se prefere mais soltinho, escolha M.');
    expect(rec.finalSize).toBe('M');
    expect(cartDecision(rec)).toMatchObject({ action: 'add', size: 'M' });
  });
});
