export interface StylistCandidateProduct {
  handle: string;
  title?: string;
  price_amount?: number | null;
  currency_code?: string;
  score_reason_tags?: string[];
  garment_slot?: string;
}

export interface SanitizedSuggestedProduct {
  handle: string;
  rationale?: string;
}

const COLOR_FAMILIES: Array<{ family: string; terms: string[] }> = [
  { family: "black", terms: ["preto", "preta", "negro", "negra", "black"] },
  { family: "white", terms: ["off white", "branco", "branca", "blanco", "blanca", "white"] },
  { family: "blue", terms: ["azul marinho", "azul marino", "azul", "marinho", "marino", "navy", "blue"] },
  { family: "gray", terms: ["cinza", "gris", "gray", "grey", "chumbo"] },
  { family: "beige", terms: ["bege", "beige", "areia", "arena", "sand", "creme", "crema", "cream", "caqui", "khaki"] },
  { family: "brown", terms: ["marrom", "marron", "castanho", "castanha", "brown", "caramelo", "caramel", "terracota"] },
  { family: "green", terms: ["verde", "oliva", "olive", "green", "musgo"] },
  { family: "red", terms: ["vermelho", "vermelha", "rojo", "roja", "red", "vinho", "bordo", "burgundy"] },
  { family: "pink", terms: ["rosa", "pink"] },
  { family: "yellow", terms: ["amarelo", "amarela", "amarillo", "amarilla", "yellow", "mostarda"] },
];

const ALL_COLOR_TERMS = new Set(COLOR_FAMILIES.flatMap((c) => c.terms));

export function foldStylistText(value: string): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function containsWholePhrase(foldedHaystack: string, foldedNeedle: string): boolean {
  if (!foldedHaystack || !foldedNeedle) return false;
  return ` ${foldedHaystack} `.includes(` ${foldedNeedle} `);
}

function extractColorFamilies(foldedText: string): Set<string> {
  const out = new Set<string>();
  for (const { family, terms } of COLOR_FAMILIES) {
    if (terms.some((t) => containsWholePhrase(foldedText, t))) {
      out.add(family);
    }
  }
  return out;
}

export function neutralStylistRationale(language?: string): string {
  if (language === "es") return "Buena combinación con tu look actual.";
  if (language === "en") return "Pairs well with your outfit.";
  return "Combina bem com o seu look atual.";
}

export function defaultSuggestedFromCandidates(
  candidates: StylistCandidateProduct[],
  language: string
): Array<{ handle: string; rationale: string }> {
  const rationale = neutralStylistRationale(language);
  return candidates
    .slice(0, 3)
    .map((c) => ({ handle: String(c.handle || "").trim(), rationale }))
    .filter((x) => x.handle);
}

export function resolveCandidateHandleFromGptToken(
  token: string,
  candidates: StylistCandidateProduct[]
): string | null {
  const raw = String(token || "").trim();
  if (!raw) return null;
  const slug = raw
    .replace(/^https?:\/\/[^/]+\/products\//i, "")
    .split("?")[0]
    .trim()
    .toLowerCase();
  const keys = [raw.toLowerCase(), slug].filter(Boolean);
  for (const k of keys) {
    const row = (candidates || []).find(
      (c) => String(c?.handle || "").trim().toLowerCase() === k
    );
    if (row?.handle) return String(row.handle).trim();
  }

  const foldedToken = foldStylistText(raw);
  if (!foldedToken) return null;

  const exactTitle = (candidates || []).find(
    (c) => foldStylistText(c?.title || "") === foldedToken
  );
  if (exactTitle?.handle) return String(exactTitle.handle).trim();

  if (foldedToken.length < 4) return null;

  const substringMatches = (candidates || []).filter((c) => {
    const title = foldStylistText(c?.title || "");
    return Boolean(title && (title.includes(foldedToken) || foldedToken.includes(title)));
  });
  if (substringMatches.length === 1 && substringMatches[0]?.handle) {
    return String(substringMatches[0].handle).trim();
  }
  return null;
}

export function inferSuggestedFromExplicacao(
  explicacao: string,
  candidates: StylistCandidateProduct[],
  excludeHandles?: string[]
): SanitizedSuggestedProduct[] {
  const text = foldStylistText(explicacao);
  if (!text) return [];
  const out: SanitizedSuggestedProduct[] = [];
  const used = new Set<string>();
  const excluded = new Set(
    (Array.isArray(excludeHandles) ? excludeHandles : [])
      .map((h) => String(h || "").trim().toLowerCase())
      .filter(Boolean)
  );
  for (const c of candidates || []) {
    const title = foldStylistText(c?.title || "");
    const handle = String(c?.handle || "").trim();
    if (!title || title.length < 4 || !handle) continue;
    if (!containsWholePhrase(text, title)) continue;
    const hk = handle.toLowerCase();
    if (used.has(hk) || excluded.has(hk)) continue;
    used.add(hk);
    out.push({ handle });
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Checks that a suggested-product rationale does not name another candidate
 * product from the catalog or pair the target garment's head noun with a
 * color that contradicts the target product's own title.
 */
export function rationaleMatchesCandidate(
  rationale: string,
  target: StylistCandidateProduct,
  candidates: StylistCandidateProduct[]
): boolean {
  const normRationale = foldStylistText(rationale);
  if (!normRationale) return true;

  const normTargetTitle = foldStylistText(target?.title || "");
  let remainder = ` ${normRationale} `;
  if (normTargetTitle) {
    remainder = remainder.split(` ${normTargetTitle} `).join(" ");
  }
  const cleanRemainder = remainder.trim().replace(/\s+/g, " ");
  if (!cleanRemainder) return true;

  const targetHandleKey = String(target?.handle || "").trim().toLowerCase();
  for (const other of candidates || []) {
    const otherHandleKey = String(other?.handle || "").trim().toLowerCase();
    if (!otherHandleKey || otherHandleKey === targetHandleKey) continue;
    const normOtherTitle = foldStylistText(other?.title || "");
    if (!normOtherTitle || normOtherTitle.length < 4) continue;
    if (normOtherTitle === normTargetTitle) continue;
    if (containsWholePhrase(cleanRemainder, normOtherTitle)) {
      return false;
    }
  }

  const targetColors = extractColorFamilies(normTargetTitle);
  const targetTokens = normTargetTitle ? normTargetTitle.split(" ") : [];
  const headNoun = targetTokens[0] || "";
  if (targetColors.size > 0 && headNoun.length >= 4 && !ALL_COLOR_TERMS.has(headNoun)) {
    const targetNonColorWords = new Set(
      targetTokens.slice(1).filter((t) => t.length >= 3 && !ALL_COLOR_TERMS.has(t))
    );
    const words = cleanRemainder.split(" ");
    for (let i = 0; i < words.length; i++) {
      if (words[i] !== headNoun) continue;
      // Check "<headNoun> <color>" and "<headNoun> <targetWord> <color>" (e.g. "sueter preto" or "sueter maroni preto")
      const candidateColorStarts: number[] = [];
      if (i + 1 < words.length) candidateColorStarts.push(i + 1);
      if (i + 2 < words.length && targetNonColorWords.has(words[i + 1])) {
        candidateColorStarts.push(i + 2);
      }
      for (const idx of candidateColorStarts) {
        const single = words[idx];
        const pair = idx + 1 < words.length ? `${words[idx]} ${words[idx + 1]}` : "";
        for (const { family, terms } of COLOR_FAMILIES) {
          if (targetColors.has(family)) continue;
          if (terms.includes(single) || (pair && terms.includes(pair))) {
            return false;
          }
        }
      }
    }
  }

  return true;
}

export function sanitizeSuggestedProducts(
  raw: unknown,
  candidates: StylistCandidateProduct[],
  excludeHandles?: string[],
  language?: string
): SanitizedSuggestedProduct[] {
  if (!Array.isArray(raw)) return [];
  const out: SanitizedSuggestedProduct[] = [];
  const used = new Set<string>();
  const excluded = new Set(
    (Array.isArray(excludeHandles) ? excludeHandles : [])
      .map((h) => String(h || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const byHandle = new Map<string, StylistCandidateProduct>();
  for (const c of candidates || []) {
    const hk = String(c?.handle || "").trim().toLowerCase();
    if (hk && !byHandle.has(hk)) byHandle.set(hk, c);
  }

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as { handle?: string; rationale?: string; title?: string; name?: string };
    const token = String(row.handle || row.title || row.name || "").trim();
    const resolved = resolveCandidateHandleFromGptToken(token, candidates);
    if (!resolved) continue;
    const hk = resolved.toLowerCase();
    if (used.has(hk) || excluded.has(hk)) continue;
    used.add(hk);
    const target = byHandle.get(hk);
    const rawRationale = String(row.rationale || "").trim();
    let safeRationale = rawRationale;
    if (rawRationale && target && !rationaleMatchesCandidate(rawRationale, target, candidates)) {
      safeRationale = neutralStylistRationale(language);
    }
    out.push({
      handle: resolved,
      ...(safeRationale ? { rationale: safeRationale.slice(0, 140) } : {}),
    });
    if (out.length >= 3) break;
  }
  return out;
}

const KNOWN_GARMENT_SLOTS = new Set(["top", "bottom", "outerwear", "one-piece"]);

export function getCandidateGarmentSlot(candidate: StylistCandidateProduct | null | undefined): string {
  const slot = candidate?.garment_slot;
  return typeof slot === "string" && (KNOWN_GARMENT_SLOTS.has(slot) || slot === "unknown")
    ? slot
    : "";
}

export function diversifySuggestedProductSlots(
  suggested: SanitizedSuggestedProduct[],
  candidates: StylistCandidateProduct[],
  excludeHandles?: string[],
  language?: string
): SanitizedSuggestedProduct[] {
  if (!candidates.some((c) => getCandidateGarmentSlot(c))) return suggested;

  const key = (handle: unknown) => String(handle || "").trim().toLowerCase();
  const byHandle = new Map<string, StylistCandidateProduct>();
  for (const candidate of candidates) {
    const handle = key(candidate?.handle);
    if (handle && !byHandle.has(handle)) byHandle.set(handle, candidate);
  }
  const slotOf = (handle: string) => getCandidateGarmentSlot(byHandle.get(key(handle)));
  const excluded = new Set(
    (Array.isArray(excludeHandles) ? excludeHandles : []).map((h) => key(h)).filter(Boolean)
  );
  const used = new Set(suggested.map((item) => key(item.handle)));
  const result = [...suggested];

  for (let i = 0; i < result.length; i++) {
    const current = slotOf(result[i].handle);
    if (!current) continue;
    const repeated = result.slice(0, i).some((item) => slotOf(item.handle) === current);
    if (!repeated) continue;

    const present = new Set(result.map((item) => slotOf(item.handle)));
    const replacement = candidates.find((candidate) => {
      const handle = key(candidate?.handle);
      const slot = getCandidateGarmentSlot(candidate);
      return Boolean(
        handle &&
        !used.has(handle) &&
        !excluded.has(handle) &&
        KNOWN_GARMENT_SLOTS.has(slot) &&
        !present.has(slot)
      );
    });
    if (replacement) {
      used.add(key(replacement.handle));
      result[i] = {
        handle: String(replacement.handle).trim(),
        rationale: neutralStylistRationale(language),
      };
    }
  }
  return result;
}
