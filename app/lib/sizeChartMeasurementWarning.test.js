import { describe, expect, it } from 'vitest';
import {
  SMALL_CIRCUMFERENCE_THRESHOLDS_CM,
  findSuspiciouslySmallCircumferences,
} from './sizeChartMeasurementWarning';

describe('findSuspiciouslySmallCircumferences', () => {
  it('flags chest values that look like flat width (MARONI-like chart)', () => {
    const findings = findSuspiciouslySmallCircumferences([
      {
        enabled: true,
        measurementRefs: ['peito', 'cintura', 'quadril'],
        sizes: [
          { size: 'P', peito: '68', cintura: '64', quadril: '70' },
          { size: 'M', peito: '70', cintura: '66', quadril: '72' },
          { size: 'G', peito: '71', cintura: '68', quadril: '74' },
        ],
      },
    ]);
    expect(findings.map((f) => [f.kind, f.size, f.value])).toEqual([
      ['chest', 'P', 68],
      ['chest', 'M', 70],
      ['chest', 'G', 71],
      ['hip', 'P', 70],
      ['hip', 'M', 72],
      ['hip', 'G', 74],
    ]);
  });

  it('does not flag normal adult circumferences', () => {
    expect(
      findSuspiciouslySmallCircumferences([
        {
          enabled: true,
          measurementRefs: ['peito', 'cintura', 'quadril'],
          sizes: [{ size: 'P', peito: '96', cintura: '80', quadril: '100' }],
        },
      ]),
    ).toEqual([]);
  });

  it('flags waist below 55 cm and accepts comma decimals', () => {
    const findings = findSuspiciouslySmallCircumferences([
      { enabled: true, measurementRefs: ['cintura'], sizes: [{ size: 'PP', cintura: '54,5' }] },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0].kind).toBe('waist');
  });

  it('ignores length, empty values, disabled charts and footwear', () => {
    expect(
      findSuspiciouslySmallCircumferences([
        { enabled: true, measurementRefs: ['comprimento'], sizes: [{ size: 'P', comprimento: '40' }] },
        { enabled: true, measurementRefs: ['peito'], sizes: [{ size: 'P', peito: '' }] },
        { enabled: false, measurementRefs: ['peito'], sizes: [{ size: 'P', peito: '50' }] },
        { enabled: true, measurementRefs: ['tamanho_pe'], sizes: [{ size: '38', tamanho_pe: '24' }] },
      ]),
    ).toEqual([]);
  });

  it('uses the shared thresholds', () => {
    expect(SMALL_CIRCUMFERENCE_THRESHOLDS_CM).toEqual({ chest: 75, waist: 55, hip: 75 });
  });
});
