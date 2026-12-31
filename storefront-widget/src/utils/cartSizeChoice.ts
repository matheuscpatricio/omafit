/**
 * Decisão de tamanho ao adicionar ao carrinho pelo provador.
 *
 * Regra: só adiciona direto quando existe uma recomendação de tamanho única
 * (mode === 'single') que corresponde a uma variante disponível do produto.
 * Caso contrário, o cliente precisa escolher o tamanho antes. Nunca usa o
 * tamanho que já está marcado na página como se fosse escolha do cliente.
 */

export interface CartSizeVariant {
  id?: string | number | null;
  available?: boolean;
  title?: string;
  selectedOptions?: Record<string, unknown> | null;
  option1?: unknown;
  option2?: unknown;
  option3?: unknown;
  values?: unknown;
  [key: string]: unknown;
}

export interface CartSizeCatalog {
  sizes?: string[];
  colors?: string[];
  variants?: CartSizeVariant[];
}

export interface SizeChoice {
  label: string;
  variantId: string | null;
}

export type CartSizeDecision =
  | { action: 'add'; size: string | null; variantId: string | null; source: 'recommendation' | 'shopper' | 'no_size_option' }
  | { action: 'choose'; choices: SizeChoice[]; suggested: string[] };

export const normalizeCartSizeToken = (value: unknown): string =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]/g, '');

const SIZE_OPTION_NAME = /size|tamanho|talla|taille|tamano|grose|grosse/;

const stripAccents = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const isSizeOptionName = (name: string) => SIZE_OPTION_NAME.test(stripAccents(String(name)));

const clean = (value: unknown) => String(value ?? '').trim();

function variantOptionEntries(variant: CartSizeVariant): Array<[string, string]> {
  const vo = variant?.selectedOptions;
  if (vo && typeof vo === 'object' && !Array.isArray(vo)) {
    return Object.entries(vo as Record<string, unknown>)
      .map(([k, v]) => [clean(k), clean(v)] as [string, string])
      .filter(([, v]) => Boolean(v));
  }
  return [];
}

function variantValues(variant: CartSizeVariant): string[] {
  const fromOptions = variantOptionEntries(variant).map(([, v]) => v);
  if (fromOptions.length) return fromOptions;
  const positional = [variant?.option1, variant?.option2, variant?.option3].map(clean).filter(Boolean);
  if (positional.length) return positional;
  if (Array.isArray(variant?.values)) return (variant.values as unknown[]).map(clean).filter(Boolean);
  return [];
}

function variantHasOptionData(variant: CartSizeVariant): boolean {
  return variantValues(variant).length > 0;
}

/** Tamanho da variante, quando dá para saber. */
export function getVariantSizeLabel(variant: CartSizeVariant, catalogSizes: string[]): string {
  const entries = variantOptionEntries(variant);
  const named = entries.find(([k]) => isSizeOptionName(k));
  if (named) return named[1];
  const sizeTokens = new Set(catalogSizes.map(normalizeCartSizeToken).filter(Boolean));
  const values = variantValues(variant);
  const byList = values.find((v) => sizeTokens.has(normalizeCartSizeToken(v)));
  if (byList) return byList;
  if (entries.length) return '';
  const title = clean(variant?.title);
  if (title && title.toLowerCase() !== 'default title') {
    const part = title.split('/').map((p) => p.trim()).find((p) => sizeTokens.has(normalizeCartSizeToken(p)));
    if (part) return part;
  }
  return '';
}

function selectedNonSizeOptions(selected: Record<string, string> | null | undefined): Array<[string, string]> {
  return Object.entries(selected || {})
    .map(([k, v]) => [clean(k), clean(v)] as [string, string])
    .filter(([k, v]) => Boolean(v) && !isSizeOptionName(k));
}

function variantMatchesNonSizeOptions(variant: CartSizeVariant, wanted: Array<[string, string]>, catalogSizes: string[]): boolean {
  if (!wanted.length) return true;
  const entries = variantOptionEntries(variant);
  if (entries.length) {
    return wanted.every(([key, value]) => {
      const hit = entries.find(([k]) => k.toLowerCase() === key.toLowerCase());
      if (!hit) return true;
      return normalizeCartSizeToken(hit[1]) === normalizeCartSizeToken(value);
    });
  }
  const values = variantValues(variant);
  if (!values.length) return true;
  const sizeTokens = new Set(catalogSizes.map(normalizeCartSizeToken).filter(Boolean));
  const nonSizeValues = values.filter((v) => !sizeTokens.has(normalizeCartSizeToken(v)));
  if (!nonSizeValues.length) return true;
  return wanted.every(([, value]) => nonSizeValues.some((v) => normalizeCartSizeToken(v) === normalizeCartSizeToken(value)));
}

function catalogHasSizeOption(catalog: CartSizeCatalog, selected: Record<string, string> | null | undefined): boolean {
  const sizes = (catalog?.sizes || []).map(clean).filter(Boolean);
  if (sizes.length > 0) return true;
  if (Object.keys(selected || {}).some((k) => isSizeOptionName(k))) return true;
  return (catalog?.variants || []).some((v) => variantOptionEntries(v).some(([k]) => isSizeOptionName(k)));
}

/** Tamanhos que o cliente pode escolher, na ordem do catálogo, só com variantes disponíveis. */
export function listAvailableSizeChoices(
  catalog: CartSizeCatalog,
  selectedOptions: Record<string, string> | null | undefined,
): SizeChoice[] {
  const sizes = (catalog?.sizes || []).map(clean).filter(Boolean);
  const variants = Array.isArray(catalog?.variants) ? catalog.variants : [];
  const withData = variants.filter(variantHasOptionData);
  const wanted = selectedNonSizeOptions(selectedOptions);
  const choices: SizeChoice[] = [];
  const seen = new Set<string>();

  const labels = sizes.length
    ? sizes
    : Array.from(new Set(withData.map((v) => getVariantSizeLabel(v, sizes)).filter(Boolean)));

  for (const label of labels) {
    const token = normalizeCartSizeToken(label);
    if (!token || seen.has(token)) continue;
    if (withData.length) {
      const candidates = withData.filter(
        (v) =>
          normalizeCartSizeToken(getVariantSizeLabel(v, sizes)) === token &&
          variantMatchesNonSizeOptions(v, wanted, sizes),
      );
      if (!candidates.length) continue;
      const available = candidates.find((v) => v.available !== false);
      if (!available) continue;
      seen.add(token);
      choices.push({ label, variantId: available.id != null ? String(available.id) : null });
    } else {
      seen.add(token);
      choices.push({ label, variantId: null });
    }
  }
  return choices;
}

function findChoice(choices: SizeChoice[], size: string): SizeChoice | null {
  const token = normalizeCartSizeToken(size);
  if (!token) return null;
  return choices.find((c) => normalizeCartSizeToken(c.label) === token) || null;
}

export function decideCartSize(params: {
  catalog: CartSizeCatalog;
  selectedVariantOptions: Record<string, string> | null | undefined;
  selectedVariantId?: string | null;
  recommendationMode?: string | null;
  recommendedSize?: string | null;
  alternateSize?: string | null;
  shopperSelectedSize?: string | null;
}): CartSizeDecision {
  const catalog = params.catalog || {};
  const variants = Array.isArray(catalog.variants) ? catalog.variants : [];

  if (!catalogHasSizeOption(catalog, params.selectedVariantOptions)) {
    const only = variants.find((v) => v.available !== false) || variants[0];
    const id = clean(params.selectedVariantId) || (only?.id != null ? String(only.id) : '');
    return { action: 'add', size: null, variantId: id || null, source: 'no_size_option' };
  }

  const choices = listAvailableSizeChoices(catalog, params.selectedVariantOptions);

  const shopper = clean(params.shopperSelectedSize);
  if (shopper) {
    const hit = findChoice(choices, shopper);
    if (hit) return { action: 'add', size: hit.label, variantId: hit.variantId, source: 'shopper' };
  }

  const recommended = clean(params.recommendedSize);
  if (params.recommendationMode === 'single' && recommended) {
    const hit = findChoice(choices, recommended);
    if (hit) return { action: 'add', size: hit.label, variantId: hit.variantId, source: 'recommendation' };
  }

  const suggested: string[] = [];
  if (params.recommendationMode === 'between') {
    for (const s of [params.recommendedSize, params.alternateSize]) {
      const hit = findChoice(choices, clean(s));
      if (hit && !suggested.includes(hit.label)) suggested.push(hit.label);
    }
  }

  return { action: 'choose', choices, suggested };
}

export const CART_SIZE_CHOICE_COPY = {
  pt: {
    title: 'Escolha o tamanho para adicionar ao carrinho',
    hint: 'Não conseguimos indicar um tamanho com segurança para esta peça.',
    suggested: 'Tamanhos mais próximos',
    cancel: 'Cancelar',
    unavailable: 'Este produto não tem tamanhos disponíveis no momento.',
  },
  es: {
    title: 'Elige la talla para agregar al carrito',
    hint: 'No pudimos indicar una talla con seguridad para esta prenda.',
    suggested: 'Tallas más cercanas',
    cancel: 'Cancelar',
    unavailable: 'Este producto no tiene tallas disponibles en este momento.',
  },
  en: {
    title: 'Choose a size to add to cart',
    hint: "We couldn't recommend a size with confidence for this item.",
    suggested: 'Closest sizes',
    cancel: 'Cancel',
    unavailable: 'This product has no sizes available right now.',
  },
} as const;

export function cartSizeChoiceCopy(language: string | null | undefined) {
  const lang = String(language || 'pt').toLowerCase();
  if (lang.startsWith('es')) return CART_SIZE_CHOICE_COPY.es;
  if (lang.startsWith('en')) return CART_SIZE_CHOICE_COPY.en;
  return CART_SIZE_CHOICE_COPY.pt;
}
