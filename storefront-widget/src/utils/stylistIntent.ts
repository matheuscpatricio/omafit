export interface StylistSuggestionIntentInput {
  message?: string | null;
  styleIntent?: string | null;
  intencaoUsuario?: string | null;
  interactionCount?: number | null;
}

function stripDiacritics(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const SUGGESTION_INTENT_PATTERNS: RegExp[] = [
  // Portuguese
  /\b(combin(?:a|ar|acao|acoes|e|am|ando)|suger(?:e|ir|encia|encias)|sugest(?:ao|oes)|recomend(?:a|ar|acao|acoes)|montar\s+(?:um\s+)?look|ideias?\s+de\s+(?:look|combin\w*)|outro\s+look|o\s+que\s+(?:usar|vestir|colocar|fica\s+bom|vai\s+bem)\s+com|usar\s+por\s+(?:baixo|cima)|usar\s+com|mais\s+formal|mais\s+casual|outro\s+estilo|outr(?:a|as)\s+(?:peca|pecas|roupa|roupas|opcao|opcoes)|mostr(?:a|e)\s+(?:mais|outr\w*|calca|camisa|sueter|jaqueta|casaco|peca)|quero\s+ver\s+(?:outr\w*|calca|camisa|sueter|jaqueta|casaco|peca)|tem\s+algum(?:a)?\s+(?:calca|camisa|sueter|jaqueta|casaco|blusa|short|bermuda|saia|vestido|blazer)|qu(?:e|al)\s+(?:calca|camisa|sueter|jaqueta|casaco|blusa|short|bermuda|saia|blazer))\b/i,
  // Spanish
  /\b(combin(?:a|ar|acion|aciones|e|an)|suger(?:ir|encia|encias)|sugiere|recomend(?:a|ar|acion|aciones)|recomienda|armar\s+(?:un\s+)?look|ideas?\s+de\s+(?:look|combin\w*)|que\s+(?:usar|ponerse|llevar|va\s+bien)\s+con|usar\s+(?:debajo|encima|con)|mas\s+formal|mas\s+casual|otro\s+estilo|otr(?:a|as)\s+(?:prenda|prendas|opcion|opciones)|muestrame|quiero\s+ver\s+(?:otr\w*|pantalon|camisa|sueter|chaqueta|abrigo|prenda))\b/i,
  // English
  /\b(combin(?:e|ation|ations)|pair(?:s|ing)?\s+(?:\w+\s+)?with|go(?:es)?\s+(?:\w+\s+)?with|wear\s+(?:with|under|over)|style\s+(?:it|this|with)|suggest(?:s|ion|ions)?|recommend(?:s|ation|ations)?|outfit\s+ideas?|build\s+an?\s+outfit|more\s+formal|more\s+casual|other\s+style|another\s+(?:piece|item|option|garment)|other\s+options|show\s+me\s+(?:more|other|pants|trousers|shirts?|sweaters?|jackets?|coats?)|what\s+else\s+to\s+wear|what\s+(?:pants|trousers|shirt|sweater|jacket|coat)\s+(?:go|pair|work))\b/i,
];

/**
 * Returns true ONLY when the shopper explicitly asked for combinations/suggestions
 * or clicked a style button (more_formal / more_casual / other_style).
 */
export function wantsStylistProductSuggestions(input: StylistSuggestionIntentInput): boolean {
  const styleIntent = String(input.styleIntent || '').trim();
  if (styleIntent) return true;

  const intent = String(input.intencaoUsuario || '').trim();
  if (intent === 'sugerir_combinacoes') return true;
  if (intent === 'consultor_outfit_inicial' || intent === 'legenda_tryon_secundario') {
    return false;
  }

  const normalized = stripDiacritics(input.message || '');
  if (!normalized) return false;

  return SUGGESTION_INTENT_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Resolves the base person image URL for a chained try-on of a suggested product:
 * always prefers the last generated try-on result image so the new garment layers on top of it.
 */
export function resolvePriorTryOnBaseUrl(
  chainTryOnOutputUrl?: string | null,
  resultImageUrl?: string | null,
): string | null {
  const chained = String(chainTryOnOutputUrl || '').trim();
  if (chained) return chained;
  const current = String(resultImageUrl || '').trim();
  if (current) return current;
  return null;
}
