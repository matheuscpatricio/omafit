import { describe, expect, it } from 'vitest';
import { estimateBody } from './engine';
import { DEFAULT_HIGH_CONFIDENCE, recommendSize } from './recommend';

const chart = [
  { size: 'P', peito: 88, cintura: 72, quadril: 92 },
  { size: 'M', peito: 96, cintura: 80, quadril: 100 },
  { size: 'G', peito: 104, cintura: 88, quadril: 108 },
];

function estimateAt(chest: number, sigma: number) {
  const estimate = estimateBody({ heightCm: 175, weightKg: 75, gender: 'male', ageYears: 30 });
  estimate.measurements.chest = { cm: chest, uncertaintyCm: sigma };
  estimate.measurements.waist = { cm: chest - 16, uncertaintyCm: sigma };
  estimate.measurements.hip = { cm: chest + 4, uncertaintyCm: sigma };
  estimate.method = 'photo+imc';
  estimate.photoUsed = true;
  return estimate;
}

describe('recommendSize abstention', () => {
  it('states a single size only above the confidence threshold', () => {
    const result = recommendSize({
      estimate: estimateAt(96, 1.2),
      chart,
      fitIndex: 1,
      elasticity: 'light',
    });
    expect(result.mode).toBe('single');
    expect(result.primarySize).toBe('M');
    expect(result.highConfidence).toBe(true);
    expect(result.headline).toBe('Seu tamanho é M.');
    expect(result.threshold).toBe(DEFAULT_HIGH_CONFIDENCE);
    expect(result.fullText).toContain('M:');
    expect(result.fullText.toLowerCase()).toContain('peito');
  });

  it('says between sizes when the measurement sits on the boundary', () => {
    const result = recommendSize({
      estimate: estimateAt(92, 1),
      chart,
      fitIndex: 1,
      elasticity: 'light',
    });
    expect(result.mode).toBe('between');
    expect(result.highConfidence).toBe(false);
    expect(result.headline).toMatch(/^Entre .+ e .+\.$/);
    expect(result.fullText).not.toMatch(/Seu tamanho é/);
    expect(result.hint).toMatch(/na medida/i);
  });

  it('abstains when the chart does not cover the body', () => {
    const result = recommendSize({
      estimate: estimateAt(140, 2),
      chart,
      fitIndex: 1,
    });
    expect(result.mode).toBe('none');
    expect(result.primarySize).toBeNull();
    expect(result.headline).toMatch(/Nenhum tamanho desta tabela cobre/);
    expect(result.fullText).not.toContain(' M.');
  });

  it('does not invent a size when there is no chart', () => {
    const result = recommendSize({
      estimate: estimateAt(96, 2),
      chart: [],
    });
    expect(result.mode).toBe('no_chart');
    expect(result.primarySize).toBeNull();
    expect(result.headline).toMatch(/Não temos uma tabela/);
    expect(result.fullText).not.toMatch(/\bM\b/);
  });

  it('abstains when uncertainty crosses several sizes', () => {
    const result = recommendSize({
      estimate: estimateAt(96, 14),
      chart,
      fitIndex: 1,
    });
    expect(result.mode).not.toBe('single');
    expect(result.highConfidence).toBe(false);
  });

  it('shifts toward a smaller size when the fit preference is tight', () => {
    const body = estimateAt(93, 1.2);
    const regular = recommendSize({ estimate: body, chart, fitIndex: 1, elasticity: 'structured' });
    const tight = recommendSize({ estimate: body, chart, fitIndex: 0, elasticity: 'structured' });
    const loose = recommendSize({ estimate: body, chart, fitIndex: 2, elasticity: 'structured' });
    const prob = (result: typeof regular, size: string) => result.probabilities.find((item) => item.size === size)?.probability ?? 0;
    expect(prob(tight, 'P')).toBeGreaterThan(prob(loose, 'P'));
    expect(prob(loose, 'G')).toBeGreaterThan(prob(tight, 'G'));
    expect(regular.probabilities.length).toBe(3);
  });

  it('hedges the region text when the uncertainty crosses an ease boundary', () => {
    const result = recommendSize({
      estimate: estimateAt(90, 4),
      chart,
      fitIndex: 1,
      elasticity: 'light',
    });
    expect(result.breakdown).toMatch(/pode ficar/i);
    expect(result.breakdown).toMatch(/P:/);
  });

  it('asks for a photo when only height and weight are uncertain', () => {
    const estimate = estimateBody({ heightCm: 170, weightKg: 95, gender: 'male', ageYears: 40 });
    const result = recommendSize({ estimate, chart, fitIndex: 1 });
    if (result.mode !== 'single') {
      expect(result.askForPhoto).toBe(true);
      expect(result.fullText).toMatch(/foto de corpo inteiro/i);
    }
  });
});

describe('localized region fit connectors', () => {
  it('uses English connectors without leaking Portuguese "mas"', () => {
    const tightChart = [
      { size: 'P', peito: 80, cintura: 72, quadril: 88 },
      { size: 'M', peito: 84, cintura: 76, quadril: 92 },
      { size: 'G', peito: 90, cintura: 80, quadril: 96 },
    ];
    const estimate = estimateBody({ heightCm: 183, weightKg: 77, gender: 'male', ageYears: 24 });
    const rec = recommendSize({ estimate, chart: tightChart, elasticity: 'structured', locale: 'en' });
    expect(rec.breakdown).not.toMatch(/\bmas\b/i);
    expect(rec.breakdown).toMatch(/\bbut\b|\band\b/);
  });

  it('uses Spanish connectors without leaking Portuguese "mas"', () => {
    const tightChart = [
      { size: 'P', peito: 80, cintura: 72, quadril: 88 },
      { size: 'M', peito: 84, cintura: 76, quadril: 92 },
      { size: 'G', peito: 90, cintura: 80, quadril: 96 },
    ];
    const estimate = estimateBody({ heightCm: 183, weightKg: 77, gender: 'male', ageYears: 24 });
    const rec = recommendSize({ estimate, chart: tightChart, elasticity: 'structured', locale: 'es' });
    expect(rec.breakdown).not.toMatch(/\bmas\b/i);
    expect(rec.breakdown).toMatch(/\bpero\b|\by\b/);
  });

  it('uses Portuguese "mas" only on polarity contrast', () => {
    const tightChart = [
      { size: 'P', peito: 80, cintura: 72, quadril: 88 },
      { size: 'M', peito: 84, cintura: 76, quadril: 92 },
      { size: 'G', peito: 90, cintura: 80, quadril: 96 },
    ];
    const estimate = estimateBody({ heightCm: 183, weightKg: 77, gender: 'male', ageYears: 24 });
    const rec = recommendSize({ estimate, chart: tightChart, elasticity: 'structured', locale: 'pt' });
    expect(rec.breakdown).toMatch(/G:.*mas/);
    // M is tight everywhere (chest, waist, hip) so it should NOT use "mas"
    const mClause = rec.breakdown.split('M:')[1] || '';
    expect(mClause).not.toMatch(/\bmas\b/);
  });
});
