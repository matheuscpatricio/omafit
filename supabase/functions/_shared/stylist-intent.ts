export type StylistLanguage = "pt" | "es" | "en";

export interface StylistSuggestionIntentInput {
  message?: string | null;
  styleIntent?: string | null;
  intencaoUsuario?: string | null;
  interactionCount?: number | null;
}

export interface ConciseOpeningSizeLineInput {
  language: StylistLanguage;
  mode?: string | null;
  primarySize?: string | null;
  recommendationText?: string | null;
  fitBreakdown?: string | null;
}

function stripDiacritics(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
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
 * Returns true ONLY when the shopper explicitly asked for product combinations / suggestions
 * or triggered a style button (more_formal / more_casual / other_style).
 * Plain questions (e.g. "O G não fica bom?", "Esse tecido esquenta?") return false.
 * Opening turn (consultor_outfit_inicial) also returns false so cards are never pushed unsolicited.
 */
export function wantsStylistProductSuggestions(input: StylistSuggestionIntentInput): boolean {
  const styleIntent = String(input.styleIntent || "").trim();
  if (styleIntent) return true;

  const intent = String(input.intencaoUsuario || "").trim();
  if (intent === "sugerir_combinacoes") return true;
  if (intent === "consultor_outfit_inicial" || intent === "legenda_tryon_secundario") {
    return false;
  }

  const normalized = stripDiacritics(input.message || "");
  if (!normalized) return false;

  return SUGGESTION_INTENT_PATTERNS.some((pattern) => pattern.test(normalized));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractPrimarySizeFromText(
  primarySize: string | null | undefined,
  text: string,
): string {
  const direct = String(primarySize || "").trim().toUpperCase();
  if (direct && !direct.includes(" ")) return direct;

  // Try "... P equilibra melhor ..." or "Entre P e M"
  const preferredPt = text.match(/,\s*([A-Z0-9]{1,4})\s+equilibra\s+melhor/i);
  if (preferredPt?.[1]) return preferredPt[1].toUpperCase();

  const betweenMatch = text.match(/\b(?:entre|between)\s+([A-Z0-9]{1,4})\s+(?:e|y|and)\s+([A-Z0-9]{1,4})/i);
  if (betweenMatch?.[1]) return betweenMatch[1].toUpperCase();

  return direct;
}

function extractConciseFitNote(
  size: string,
  sourceText: string,
  language: StylistLanguage,
): string {
  if (!sourceText) return "";

  // Focus on the clause for the chosen size if present (e.g. "P: fica apertado no peito, ...")
  let segment = sourceText;
  if (size) {
    const sizeClause = sourceText.match(
      new RegExp(`\\b${escapeRegExp(size)}\\s*:\\s*([^.]+)`, "i"),
    );
    if (sizeClause?.[1]) {
      segment = sizeClause[1];
    }
  }

  const norm = stripDiacritics(segment);

  const regions: Array<{
    re: RegExp;
    pt: string;
    es: string;
    en: string;
  }> = [
    { re: /\b(peito|busto|torax|pecho|chest|bust)\b/, pt: "no peito", es: "en el pecho", en: "at the chest" },
    { re: /\b(cintura|waist)\b/, pt: "na cintura", es: "en la cintura", en: "at the waist" },
    { re: /\b(quadril|cadera|hips?)\b/, pt: "no quadril", es: "en la cadera", en: "at the hips" },
    { re: /\b(ombros?|hombros?|shoulders?)\b/, pt: "nos ombros", es: "en los hombros", en: "at the shoulders" },
  ];

  // Only capture definite tight/loose signals (never "pode ficar ..." hedging)
  const clauses = norm.split(/,|\bmas\b|\bpero\b|\bbut\b|\be\b|\by\b|\band\b/);
  for (const rawClause of clauses) {
    const clause = rawClause.trim();
    if (!clause) continue;
    if (/\b(pode\s+ficar|puede\s+quedar|may\s+feel|might\s+be|talvez)\b/.test(clause)) {
      continue;
    }

    const isTight = /\b(apertad[oa]|just[oa]|ajustad[oa]|tight|snug)\b/.test(clause);
    const isLoose = /\b(folgad[oa]|larg[oa]|solt[oa]|holgad[oa]|loose|roomy)\b/.test(clause);
    if (!isTight && !isLoose) continue;

    const matchedRegion = regions.find((r) => r.re.test(clause));
    if (!matchedRegion) continue;

    if (language === "es") {
      return isTight
        ? `más ajustada ${matchedRegion.es}`
        : `más suelta ${matchedRegion.es}`;
    }
    if (language === "en") {
      return isTight
        ? `slightly snugger ${matchedRegion.en}`
        : `slightly roomier ${matchedRegion.en}`;
    }
    return isTight
      ? `mais ajustado ${matchedRegion.pt}`
      : `mais solto ${matchedRegion.pt}`;
  }

  return "";
}

/**
 * Builds ONE short, direct opening size line (e.g. "Seu tamanho: P, mais ajustado no peito.").
 * Strips verbose per-region hedging and photo nags so the rest of the opening message focuses on
 * the garment (fit, fabric, occasion) and combinations.
 */
export function buildConciseOpeningSizeLine(input: ConciseOpeningSizeLineInput): string {
  const language: StylistLanguage =
    input.language === "es" || input.language === "en" ? input.language : "pt";
  const sourceText = String(input.recommendationText || input.fitBreakdown || "").trim();
  const size = extractPrimarySizeFromText(input.primarySize, sourceText);

  if (!size) return "";

  const note = extractConciseFitNote(size, sourceText, language);

  if (language === "es") {
    return note ? `Tu talla: ${size}, ${note}.` : `Tu talla: ${size}.`;
  }
  if (language === "en") {
    return note ? `Your size: ${size}, ${note}.` : `Your size: ${size}.`;
  }
  return note ? `Seu tamanho: ${size}, ${note}.` : `Seu tamanho: ${size}.`;
}
