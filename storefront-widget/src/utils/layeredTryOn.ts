export type LayerSlot = 'top' | 'bottom' | 'outerwear' | 'one-piece' | 'non-garment' | 'unknown';

export interface LayerGarmentInput {
  title?: string | null;
  handle?: string | null;
  product_type?: string | null;
  garment_slot?: string | null;
  tags?: string[] | string | null;
}

const NON_GARMENT_HINTS =
  /\b(?:sapatos?|cal[cç]ados?|t[eê]nis|sneakers?|footwear|sand[aá]lias?|botas?|boots?|[oó]culos|rel[oó]gios?|cinto|bolsas?|chap[eé]u|bon[eé]|meias?|socks?)\b/i;
const ONE_PIECE_HINTS =
  /\b(?:vestidos?|dress(?:es)?|macac[aã]o|jumpsuits?|rompers?|jardineiras?)\b/i;
const OUTERWEAR_HINTS =
  /\b(?:blazers?|casacos?|jaquetas?|jackets?|coats?|sobretudos?|overcoats?|trench(?:\s+coat)?|parkas?|cardig[aã]s?|cardigans?|coletes?|vests?|puffers?|bombers?|palet[oó]s?|shackets?|corta[\s-]?ventos?|windbreakers?|ternos?|smokings?)\b/i;
const BOTTOM_HINTS =
  /\b(?:cal[cç]as?|pants|trousers?|jeans|denim|saias?|skirts?|faldas?|bermudas?|shorts?|leggings?|chinos?|joggers?)\b/i;
const TOP_HINTS =
  /\b(?:camisas?|camisetas?|t-?shirts?|tees?|blusas?|polos?|regatas?|tank\s*tops?|croppeds?|su[eé]ter(?:es)?|sueter(?:es)?|sweaters?|tric[oô]s?|knits?|moletons?|hoodies?|bodys?|tops?|shirts?|pullover|turtleneck)\b/i;

const KNOWN_SLOTS = new Set<LayerSlot>(['top', 'bottom', 'outerwear', 'one-piece', 'non-garment']);

function blobOf(input: LayerGarmentInput): string {
  const tags = Array.isArray(input.tags) ? input.tags.join(' ') : String(input.tags || '');
  return [input.title, input.product_type, tags, input.handle]
    .filter(Boolean)
    .join(' ')
    .replace(/[-_]+/g, ' ')
    .toLowerCase();
}

/** Same precedence as the catalog classifier: outerwear wins over top (e.g. "casaco"). */
export function classifyLayerSlot(input: LayerGarmentInput | null | undefined): LayerSlot {
  if (!input) return 'unknown';
  const given = String(input.garment_slot || '').trim().toLowerCase() as LayerSlot;
  if (KNOWN_SLOTS.has(given)) return given;
  const blob = blobOf(input);
  if (!blob) return 'unknown';
  if (NON_GARMENT_HINTS.test(blob)) return 'non-garment';
  if (ONE_PIECE_HINTS.test(blob)) return 'one-piece';
  if (OUTERWEAR_HINTS.test(blob)) return 'outerwear';
  if (BOTTOM_HINTS.test(blob)) return 'bottom';
  if (TOP_HINTS.test(blob)) return 'top';
  return 'unknown';
}

export interface LayeredDecisionInput {
  /** Garment currently worn as the outer layer of the generated look. */
  currentOuter: LayerGarmentInput | null | undefined;
  /** Suggested piece the shopper tapped "Experimentar" on. */
  suggested: LayerGarmentInput | null | undefined;
  /** Whether there is an already generated try-on result to build on. */
  hasPreviousResult: boolean;
  /** Whether the original person photo is still available. */
  hasOriginalPhoto: boolean;
}

/**
 * Layered only when the suggested piece is a top (sweater, shirt, tee...) and the
 * current look's outer layer is outerwear (sobretudo, jacket, blazer...).
 * Everything else keeps the current single try-on on the previous result.
 */
export function shouldUseLayeredTryOn(input: LayeredDecisionInput): boolean {
  if (!input.hasPreviousResult || !input.hasOriginalPhoto) return false;
  if (classifyLayerSlot(input.currentOuter) !== 'outerwear') return false;
  return classifyLayerSlot(input.suggested) === 'top';
}

export type LayeredOutcome =
  | { ok: true; imageUrl: string; order: string[] }
  | { ok: false; failedStep: 1 | 2; order: string[] };

/**
 * Step 1: original person photo + inner piece.
 * Step 2: step 1 result + outer piece.
 * Any failure stops the sequence and reports which step failed.
 */
export async function runLayeredTryOn(steps: {
  runInner: () => Promise<string | null>;
  runOuter: (innerResultUrl: string) => Promise<string | null>;
}): Promise<LayeredOutcome> {
  const order: string[] = [];
  let innerUrl: string | null = null;
  try {
    order.push('inner');
    innerUrl = await steps.runInner();
  } catch {
    innerUrl = null;
  }
  if (!innerUrl || !String(innerUrl).trim()) {
    return { ok: false, failedStep: 1, order };
  }

  let outerUrl: string | null = null;
  try {
    order.push('outer');
    outerUrl = await steps.runOuter(String(innerUrl).trim());
  } catch {
    outerUrl = null;
  }
  if (!outerUrl || !String(outerUrl).trim()) {
    return { ok: false, failedStep: 2, order };
  }
  return { ok: true, imageUrl: String(outerUrl).trim(), order };
}
