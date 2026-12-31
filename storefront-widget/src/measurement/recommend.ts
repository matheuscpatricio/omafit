import { fitPreferenceFactor, fitPreferenceId } from './bodyProfile';
import { probabilityInInterval } from './stats';
import type { BodyEstimate, MeasurementLocale, MeasuredValue } from './types';

export const DEFAULT_HIGH_CONFIDENCE = 0.85;
const MIN_COVER_PROBABILITY = 0.35;

export type ElasticityId = 'structured' | 'light' | 'flexible' | 'high';
export type RegionKey = 'chest' | 'waist' | 'hip' | 'shoulder' | 'length';
export type FitEase = 'apertado' | 'justo' | 'bom' | 'levemente_folgado' | 'folgado';

/**
 * Folga (cm) = valor da tabela − medida corporal.
 * A preferência desloca a folga em que o caimento é "bom":
 *   justa (0,97) → a peça pode ser ~3% menor que o corpo
 *   na medida (1) → folga alvo 0
 *   solta (1,03) → a peça fica ~3% maior que o corpo
 * delta = folga − folga alvo.
 *
 * Faixas de delta para elasticidade "light" (cm). Ombro usa 75% dessas faixas.
 *   delta < -4          apertado
 *   -4 <= delta < -1,5  justo
 *   -1,5 <= delta <= 2  bom
 *   2 < delta <= 5      levemente folgado
 *   delta > 5           folgado
 * Multiplicadores: structured 0,7 · light 1 · flexible 1,45 · high 1,9.
 */
export const EASE_BANDS_CM = {
  apertadoBelow: -4,
  justoBelow: -1.5,
  bomUntil: 2,
  slightUntil: 5,
} as const;

export const ELASTICITY_SCALE: Record<ElasticityId, number> = {
  structured: 0.7,
  light: 1,
  flexible: 1.45,
  high: 1.9,
};

const RANGE_TOLERANCE_CM: Record<ElasticityId, number> = {
  structured: 1.5,
  light: 2.5,
  flexible: 4,
  high: 6,
};

const REGION_TOLERANCE: Record<RegionKey, number> = {
  chest: 1,
  waist: 0.9,
  hip: 1,
  shoulder: 0.65,
  length: 1.1,
};

export interface ChartRowInput {
  size?: string;
  size_name?: string;
  peito?: unknown;
  chest?: unknown;
  busto?: unknown;
  bust?: unknown;
  cintura?: unknown;
  waist?: unknown;
  quadril?: unknown;
  hip?: unknown;
  hips?: unknown;
  ombro?: unknown;
  shoulder?: unknown;
  comprimento?: unknown;
  length?: unknown;
}

export interface SizeProbability {
  size: string;
  probability: number;
}

export interface RegionFit {
  region: RegionKey;
  labelKey: 'peito' | 'busto' | 'cintura' | 'quadril' | 'ombro' | 'comprimento';
  ease: FitEase;
  hedge: boolean;
}

export type RecommendationMode = 'single' | 'between' | 'none' | 'no_chart';

export interface SizeRecommendation {
  mode: RecommendationMode;
  primarySize: string | null;
  alternateSize: string | null;
  /**
   * Tamanho final que o texto mostrado ao cliente indica: em 'single', o próprio
   * tamanho; em 'between', o tamanho com que a frase final conclui (ex.: "M equilibra
   * melhor as regiões"). É este o tamanho que vai para o carrinho. null quando o
   * texto não indica um tamanho final.
   */
  finalSize: string | null;
  highConfidence: boolean;
  askForPhoto: boolean;
  headline: string;
  breakdown: string;
  hint: string | null;
  fullText: string;
  probabilities: SizeProbability[];
  regionsBySize: Record<string, RegionFit[]>;
  threshold: number;
}

export interface RecommendSizeInput {
  estimate: BodyEstimate;
  chart: ChartRowInput[] | null | undefined;
  fitIndex?: number | null;
  elasticity?: string | null;
  weights?: Record<string, number> | null;
  length?: MeasuredValue | null;
  locale?: MeasurementLocale;
  /** Peito da tabela é busto (mulher) em vez de peito. */
  bustLabel?: boolean;
  highConfidenceThreshold?: number;
  /** Houve tentativa de foto que não passou na qualidade. */
  photoAttemptFailed?: boolean;
}

interface NormalizedRow {
  size: string;
  values: Partial<Record<RegionKey, number>>;
  labelForChest: 'peito' | 'busto';
}

function parseNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value == null) return 0;
  const parsed = Number.parseFloat(String(value).trim().replace(',', '.').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeElasticity(value: string | null | undefined): ElasticityId {
  if (value === 'structured') return 'structured';
  if (value === 'flexible') return 'flexible';
  if (value === 'high' || value === 'high_elasticity') return 'high';
  return 'light';
}

function normalizeChart(chart: ChartRowInput[] | null | undefined, bustLabel: boolean): NormalizedRow[] {
  return (chart ?? []).map((row) => {
    const busto = parseNumber(row.busto ?? row.bust);
    const peito = parseNumber(row.peito ?? row.chest);
    const chest = busto > 0 ? busto : peito;
    const values: Partial<Record<RegionKey, number>> = {};
    if (chest > 0) values.chest = chest;
    const waist = parseNumber(row.cintura ?? row.waist);
    const hip = parseNumber(row.quadril ?? row.hip ?? row.hips);
    const shoulder = parseNumber(row.ombro ?? row.shoulder);
    const length = parseNumber(row.comprimento ?? row.length);
    if (waist > 0) values.waist = waist;
    if (hip > 0) values.hip = hip;
    if (shoulder > 0) values.shoulder = shoulder;
    if (length > 0) values.length = length;
    return {
      size: String(row.size ?? row.size_name ?? '').trim(),
      values,
      labelForChest: busto > 0 || bustLabel ? 'busto' : 'peito',
    };
  }).filter((row) => row.size && Object.keys(row.values).length > 0);
}

function regionWeight(weights: Record<string, number> | null | undefined, region: RegionKey): number {
  const fallback: Record<RegionKey, number> = { chest: 1, waist: 1, hip: 1, shoulder: 0.6, length: 0.5 };
  if (!weights || Object.keys(weights).length === 0) return fallback[region];
  const aliases: Record<RegionKey, string[]> = {
    chest: ['Peito', 'Busto', 'peito', 'busto', 'chest', 'bust'],
    waist: ['Cintura', 'cintura', 'waist'],
    hip: ['Quadril', 'quadril', 'hip', 'hips'],
    shoulder: ['Ombro', 'ombro', 'shoulder'],
    length: ['Comprimento', 'comprimento', 'length', 'Length'],
  };
  for (const key of aliases[region]) {
    if (weights[key] != null) return Number(weights[key]) || 0;
  }
  return fallback[region];
}

function easeCategory(deltaCm: number, elasticity: ElasticityId, region: RegionKey): FitEase {
  const scale = ELASTICITY_SCALE[elasticity] * (region === 'shoulder' ? 0.75 : 1);
  if (deltaCm < EASE_BANDS_CM.apertadoBelow * scale) return 'apertado';
  if (deltaCm < EASE_BANDS_CM.justoBelow * scale) return 'justo';
  if (deltaCm <= EASE_BANDS_CM.bomUntil * scale) return 'bom';
  if (deltaCm <= EASE_BANDS_CM.slightUntil * scale) return 'levemente_folgado';
  return 'folgado';
}

function deltaCm(chartValue: number, body: MeasuredValue, fitFactor: number): number {
  return chartValue - body.cm * fitFactor;
}

function sizeRanges(values: number[], tolerance: number): Array<{ low: number; high: number }> {
  return values.map((value, index) => {
    const prev = values[index - 1];
    const next = values[index + 1];
    const low = prev == null ? value - tolerance : (prev + value) / 2 - tolerance;
    const high = next == null ? value + tolerance : (value + next) / 2 + tolerance;
    return { low, high: Math.max(high, low + 0.1) };
  });
}

const EASE_WORD: Record<MeasurementLocale, Record<FitEase, string>> = {
  pt: { apertado: 'apertado', justo: 'justo', bom: 'bom', levemente_folgado: 'levemente folgado', folgado: 'folgado' },
  es: { apertado: 'apretado', justo: 'justo', bom: 'bien', levemente_folgado: 'un poco holgado', folgado: 'holgado' },
  en: { apertado: 'tight', justo: 'close', bom: 'good', levemente_folgado: 'slightly loose', folgado: 'loose' },
};

function regionPhrase(label: RegionFit['labelKey'], locale: MeasurementLocale): string {
  const pt: Record<RegionFit['labelKey'], string> = {
    peito: 'no peito', busto: 'no busto', cintura: 'na cintura', quadril: 'no quadril', ombro: 'no ombro', comprimento: 'no comprimento',
  };
  const es: Record<RegionFit['labelKey'], string> = {
    peito: 'en el pecho', busto: 'en el busto', cintura: 'en la cintura', quadril: 'en la cadera', ombro: 'en el hombro', comprimento: 'en el largo',
  };
  const en: Record<RegionFit['labelKey'], string> = {
    peito: 'in the chest', busto: 'in the bust', cintura: 'at the waist', quadril: 'in the hip', ombro: 'in the shoulder', comprimento: 'in the length',
  };
  return (locale === 'es' ? es : locale === 'en' ? en : pt)[label];
}

function joinPhrases(phrases: string[], locale: MeasurementLocale): string {
  if (phrases.length <= 1) return phrases[0] ?? '';
  const and = locale === 'es' ? 'y' : locale === 'en' ? 'and' : 'e';
  return `${phrases.slice(0, -1).join(', ')} ${and} ${phrases[phrases.length - 1]}`;
}

function easePolarity(ease: FitEase): 'tight' | 'good' | 'loose' {
  if (ease === 'bom') return 'good';
  if (ease === 'apertado' || ease === 'justo') return 'tight';
  return 'loose';
}

function connectorBetween(
  prevPolarity: 'tight' | 'good' | 'loose',
  currPolarity: 'tight' | 'good' | 'loose',
  isLast: boolean,
  locale: MeasurementLocale
): string {
  if (prevPolarity !== currPolarity) {
    if (locale === 'en') return ', but ';
    if (locale === 'es') return ', pero ';
    return ', mas ';
  }
  if (isLast) {
    if (locale === 'en') return ' and ';
    if (locale === 'es') return ' y ';
    return ' e ';
  }
  return ', ';
}

export function describeRegionFits(regions: RegionFit[], locale: MeasurementLocale): string {
  if (!regions.length) return '';
  const groups: Array<{ ease: FitEase; hedge: boolean; phrases: string[] }> = [];
  regions.forEach((region) => {
    const phrase = regionPhrase(region.labelKey, locale);
    const last = groups[groups.length - 1];
    if (last && last.ease === region.ease && last.hedge === region.hedge) last.phrases.push(phrase);
    else groups.push({ ease: region.ease, hedge: region.hedge, phrases: [phrase] });
  });
  const clauses = groups.map((group) => {
    const where = joinPhrases(group.phrases, locale);
    const word = EASE_WORD[locale][group.ease];
    if (locale === 'es') {
      if (group.ease === 'bom' && !group.hedge) return `bien ${where}`;
      if (group.hedge) return `puede quedar ${word} ${where}`;
      return `queda ${word} ${where}`;
    }
    if (locale === 'en') {
      if (group.ease === 'bom' && !group.hedge) return `good ${where}`;
      if (group.hedge) return `may feel ${word} ${where}`;
      return `feels ${word} ${where}`;
    }
    if (group.ease === 'bom' && !group.hedge) return `bom ${where}`;
    if (group.hedge) return `pode ficar ${word} ${where}`;
    return `fica ${word} ${where}`;
  });
  return clauses.reduce((acc, clause, index) => {
    if (index === 0) return clause;
    const prevPolarity = easePolarity(groups[index - 1].ease);
    const currPolarity = easePolarity(groups[index].ease);
    const sep = connectorBetween(prevPolarity, currPolarity, index === groups.length - 1, locale);
    return acc + sep + clause;
  }, '');
}

function headlineFor(mode: RecommendationMode, primary: string | null, alternate: string | null, locale: MeasurementLocale): string {
  if (mode === 'single' && primary) {
    if (locale === 'es') return `Tu talla es ${primary}.`;
    if (locale === 'en') return `Your size is ${primary}.`;
    return `Seu tamanho é ${primary}.`;
  }
  if (mode === 'between' && primary && alternate) {
    if (locale === 'es') return `Entre ${primary} y ${alternate}.`;
    if (locale === 'en') return `Between ${primary} and ${alternate}.`;
    return `Entre ${primary} e ${alternate}.`;
  }
  if (mode === 'no_chart') {
    if (locale === 'es') return 'No tenemos una tabla de medidas para recomendar una talla.';
    if (locale === 'en') return 'We do not have a size chart, so we cannot recommend a size.';
    return 'Não temos uma tabela de medidas para recomendar um tamanho.';
  }
  if (locale === 'es') return 'Ninguna talla de esta tabla cubre tus medidas.';
  if (locale === 'en') return 'No size in this chart covers your measurements.';
  return 'Nenhum tamanho desta tabela cobre suas medidas.';
}

/**
 * Tamanho com que a frase final do modo 'between' conclui, conforme a preferência
 * de caimento: solto -> o maior; justo -> o menor; na medida -> o que tem mais
 * regiões "bom" (empate fica com o menor). Fonte única para o texto e para o carrinho.
 */
function betweenFinalSize(
  shown: string[],
  fitIndex: number | null | undefined,
  regionsBySize: Record<string, RegionFit[]>,
): string | null {
  if (shown.length < 2) return null;
  const [first, second] = shown;
  const preference = fitPreferenceId(fitIndex);
  if (preference === 'loose') return second;
  if (preference === 'tight') return first;
  const bomCount = (size: string) => (regionsBySize[size] ?? []).filter((region) => region.ease === 'bom').length;
  return bomCount(second) > bomCount(first) ? second : first;
}

function hintFor(
  mode: RecommendationMode,
  shown: string[],
  fitIndex: number | null | undefined,
  regionsBySize: Record<string, RegionFit[]>,
  locale: MeasurementLocale
): string | null {
  if (mode !== 'between' || shown.length < 2) return null;
  const preference = fitPreferenceId(fitIndex);
  const finalSize = betweenFinalSize(shown, fitIndex, regionsBySize);
  if (!finalSize) return null;
  if (preference === 'loose') {
    if (locale === 'es') return `Si prefieres más holgado, elige ${finalSize}.`;
    if (locale === 'en') return `If you prefer a looser fit, choose ${finalSize}.`;
    return `Se prefere mais soltinho, escolha ${finalSize}.`;
  }
  if (preference === 'tight') {
    if (locale === 'es') return `Si prefieres más ajustado, elige ${finalSize}.`;
    if (locale === 'en') return `If you prefer a closer fit, choose ${finalSize}.`;
    return `Se prefere mais justo, escolha ${finalSize}.`;
  }
  if (locale === 'es') return `Para el ajuste normal, ${finalSize} equilibra mejor las zonas.`;
  if (locale === 'en') return `For a regular fit, ${finalSize} balances the areas better.`;
  return `Para o ajuste na medida, ${finalSize} equilibra melhor as regiões.`;
}

function askPhotoSentence(locale: MeasurementLocale): string {
  if (locale === 'es') return 'Una foto de cuerpo entero, de frente y con ropa ceñida, hace la recomendación más segura.';
  if (locale === 'en') return 'A full-body photo, facing the camera, in close-fitting clothes, makes the recommendation more reliable.';
  return 'Uma foto de corpo inteiro, de frente e com roupa justa, deixa a recomendação mais segura.';
}

function bodyValue(estimate: BodyEstimate, region: RegionKey, length: MeasuredValue | null | undefined): MeasuredValue | null {
  if (region === 'length') return length && length.cm > 0 ? length : null;
  return estimate.measurements[region];
}

export function recommendSize(input: RecommendSizeInput): SizeRecommendation {
  const locale = input.locale ?? 'pt';
  const threshold = input.highConfidenceThreshold ?? DEFAULT_HIGH_CONFIDENCE;
  const elasticity = normalizeElasticity(input.elasticity);
  const fitFactor = fitPreferenceFactor(input.fitIndex);
  const rows = normalizeChart(input.chart, input.bustLabel ?? input.estimate.gender === 'female');
  const empty = (mode: RecommendationMode): SizeRecommendation => {
    const headline = headlineFor(mode, null, null, locale);
    const askForPhoto = input.estimate.method === 'imc_only';
    const parts = [
      input.photoAttemptFailed ? input.estimate.quality.retakeMessage : null,
      headline,
      askForPhoto && mode !== 'no_chart' ? askPhotoSentence(locale) : null,
    ].filter(Boolean);
    return {
      mode,
      primarySize: null,
      alternateSize: null,
      finalSize: null,
      highConfidence: false,
      askForPhoto,
      headline,
      breakdown: '',
      hint: null,
      fullText: parts.join(' '),
      probabilities: [],
      regionsBySize: {},
      threshold,
    };
  };

  if (!rows.length) return empty('no_chart');

  const regions = (['chest', 'waist', 'hip', 'shoulder', 'length'] as RegionKey[]).filter((region) =>
    rows.some((row) => (row.values[region] ?? 0) > 0) && bodyValue(input.estimate, region, input.length)
  );
  if (!regions.length) return empty('none');

  const probabilities: SizeProbability[] = rows.map((row) => {
    let logSum = 0;
    let weightSum = 0;
    regions.forEach((region) => {
      const chartValue = row.values[region];
      const body = bodyValue(input.estimate, region, input.length);
      if (!chartValue || !body) return;
      const series = rows.map((candidate) => candidate.values[region] ?? 0).filter((value) => value > 0);
      const ordered = [...series].sort((a, b) => a - b);
      const tolerance = RANGE_TOLERANCE_CM[elasticity] * REGION_TOLERANCE[region];
      const range = sizeRanges(ordered, tolerance)[ordered.indexOf(chartValue)];
      if (!range) return;
      const probability = probabilityInInterval(body.cm * fitFactor, body.uncertaintyCm, range.low, range.high);
      const weight = regionWeight(input.weights, region);
      if (weight <= 0) return;
      logSum += weight * Math.log(Math.max(probability, 1e-4));
      weightSum += weight;
    });
    return {
      size: row.size,
      probability: weightSum > 0 ? Math.exp(logSum / weightSum) : 0,
    };
  }).sort((a, b) => b.probability - a.probability);

  const regionsBySize: Record<string, RegionFit[]> = {};
  rows.forEach((row) => {
    regionsBySize[row.size] = regions.flatMap((region) => {
      const chartValue = row.values[region];
      const body = bodyValue(input.estimate, region, input.length);
      if (!chartValue || !body) return [];
      const center = deltaCm(chartValue, body, fitFactor);
      const shift = body.uncertaintyCm * fitFactor;
      const mid = easeCategory(center, elasticity, region);
      const low = easeCategory(center - shift, elasticity, region);
      const high = easeCategory(center + shift, elasticity, region);
      return [{
        region,
        labelKey: region === 'chest' ? row.labelForChest : region === 'waist' ? 'cintura' : region === 'hip' ? 'quadril' : region === 'shoulder' ? 'ombro' : 'comprimento',
        ease: mid,
        hedge: low !== mid || high !== mid,
      }];
    });
  });

  const best = probabilities[0];
  const second = probabilities[1];
  let mode: RecommendationMode = 'none';
  if (best && best.probability >= MIN_COVER_PROBABILITY) {
    const gap = second ? best.probability - second.probability : 1;
    mode = best.probability >= threshold && gap >= 0.2 ? 'single' : 'between';
  }
  if (mode === 'between' && !second) mode = best && best.probability >= threshold ? 'single' : 'none';

  const order = rows.map((row) => row.size);
  const shown = mode === 'single'
    ? [best.size]
    : mode === 'between'
      ? [best.size, second.size].sort((a, b) => order.indexOf(a) - order.indexOf(b))
      : probabilities.slice(0, 2).map((item) => item.size);
  const primarySize = mode === 'none' ? null : shown[0] ?? null;
  const alternateSize = mode === 'between' ? shown[1] ?? null : null;
  const headline = headlineFor(mode, mode === 'between' ? shown[0] : primarySize, alternateSize, locale);
  const breakdown = shown
    .map((size) => {
      const text = describeRegionFits(regionsBySize[size] ?? [], locale);
      return text ? `${size}: ${text}.` : '';
    })
    .filter(Boolean)
    .join(' ');
  const hint = hintFor(mode, shown, input.fitIndex, regionsBySize, locale);
  const finalSize =
    mode === 'single'
      ? best.size
      : mode === 'between' && hint
        ? betweenFinalSize(shown, input.fitIndex, regionsBySize)
        : null;
  const askForPhoto = input.estimate.method === 'imc_only' && mode !== 'single';
  const fullText = [
    input.photoAttemptFailed ? input.estimate.quality.retakeMessage : null,
    headline,
    breakdown,
    hint,
    askForPhoto ? askPhotoSentence(locale) : null,
  ].filter(Boolean).join(' ');

  return {
    mode,
    primarySize: mode === 'single' ? best.size : primarySize,
    alternateSize,
    finalSize,
    highConfidence: mode === 'single',
    askForPhoto,
    headline,
    breakdown,
    hint,
    fullText,
    probabilities,
    regionsBySize,
    threshold,
  };
}
