/**
 * Aviso para o lojista quando as medidas de circunferência parecem pequenas demais
 * para uma tabela adulta. Costuma acontecer quando a peça foi medida esticada na
 * horizontal (largura), em vez da volta completa (circunferência).
 * Apenas avisa: nunca impede salvar.
 */

export const SMALL_CIRCUMFERENCE_THRESHOLDS_CM = Object.freeze({
  chest: 75,
  waist: 55,
  hip: 75,
});

const MEASURE_ALIASES = {
  peito: 'chest',
  busto: 'chest',
  chest: 'chest',
  bust: 'chest',
  cintura: 'waist',
  waist: 'waist',
  quadril: 'hip',
  hip: 'hip',
};

export function circumferenceKindForRef(ref) {
  const key = String(ref || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
  return MEASURE_ALIASES[key] || null;
}

function parseCm(value) {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim().replace(',', '.');
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * @param {Array<{ measurementRefs?: string[], sizes?: Array<Record<string, unknown>> }>} charts
 * @returns {Array<{ kind: 'chest'|'waist'|'hip', ref: string, value: number, size: string, threshold: number }>}
 */
export function findSuspiciouslySmallCircumferences(charts) {
  const findings = [];
  const seen = new Set();
  for (const chart of Array.isArray(charts) ? charts : []) {
    if (!chart || chart.enabled === false) continue;
    const refs = Array.isArray(chart.measurementRefs) ? chart.measurementRefs : [];
    const rows = Array.isArray(chart.sizes) ? chart.sizes : [];
    for (const ref of refs) {
      const kind = circumferenceKindForRef(ref);
      if (!kind) continue;
      const threshold = SMALL_CIRCUMFERENCE_THRESHOLDS_CM[kind];
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const value = parseCm(row[ref]);
        if (value === null || value >= threshold) continue;
        const size = String(row.size || '').trim();
        const dedupe = kind + '|' + size + '|' + value;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        findings.push({ kind, ref, value, size, threshold });
      }
    }
  }
  return findings;
}
