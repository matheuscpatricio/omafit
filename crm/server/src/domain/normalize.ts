export const BRAZIL_REGIONS = ["Norte", "Nordeste", "Centro-Oeste", "Sudeste", "Sul"] as const;
export type BrazilRegion = (typeof BRAZIL_REGIONS)[number];

const UF_TO_REGION: Record<string, BrazilRegion> = {
  AC: "Norte", AP: "Norte", AM: "Norte", PA: "Norte", RO: "Norte", RR: "Norte", TO: "Norte",
  AL: "Nordeste", BA: "Nordeste", CE: "Nordeste", MA: "Nordeste", PB: "Nordeste",
  PE: "Nordeste", PI: "Nordeste", RN: "Nordeste", SE: "Nordeste",
  DF: "Centro-Oeste", GO: "Centro-Oeste", MT: "Centro-Oeste", MS: "Centro-Oeste",
  ES: "Sudeste", MG: "Sudeste", RJ: "Sudeste", SP: "Sudeste",
  PR: "Sul", RS: "Sul", SC: "Sul",
};

export const BRAZIL_UFS = Object.keys(UF_TO_REGION);

/** Maps a Brazilian UF (e.g. "sp", "SP") to its macro-region, or null if unknown. */
export function deriveBrazilRegion(stateUf: string | null | undefined): BrazilRegion | null {
  if (!stateUf) return null;
  return UF_TO_REGION[stateUf.trim().toUpperCase()] ?? null;
}

export function normalizeStateUf(stateUf: string | null | undefined): string | null {
  if (!stateUf) return null;
  const uf = stateUf.trim().toUpperCase();
  return uf in UF_TO_REGION ? uf : null;
}

/**
 * Normalizes a store domain: lowercase, strips protocol, credentials, leading www.,
 * path, query, fragment, port and trailing dot. Accepts e-mails too (uses the part after @).
 */
export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  let v = input.trim().toLowerCase();
  if (!v) return null;
  v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const at = v.lastIndexOf("@");
  if (at >= 0) v = v.slice(at + 1);
  v = v.split("/")[0] ?? "";
  v = v.split("?")[0] ?? "";
  v = v.split("#")[0] ?? "";
  v = v.split(":")[0] ?? "";
  v = v.replace(/^(www\.)+/, "");
  v = v.replace(/\.$/, "");
  if (!v || !/^[a-z0-9.-]+$/.test(v) || !v.includes(".")) return null;
  return v;
}

/** Digits-only CNPJ (14 digits). Returns null when empty; throws nothing — invalid lengths return null. */
export function normalizeCnpj(input: string | null | undefined): string | null {
  if (input === null || input === undefined) return null;
  const digits = String(input).replace(/\D/g, "");
  if (!digits) return null;
  return digits.length === 14 ? digits : null;
}

/**
 * Normalizes a phone to E.164. Brazilian numbers without country code (10 or 11 digits)
 * get +55. Numbers already starting with + keep their country code.
 */
export function normalizePhoneE164(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = input.trim();
  if (!raw) return null;
  const hasPlus = raw.startsWith("+");
  let digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (!hasPlus) {
    if (digits.startsWith("00")) digits = digits.slice(2);
    else if (digits.length === 10 || digits.length === 11) digits = "55" + digits;
    else if (digits.startsWith("0") && (digits.length === 11 || digits.length === 12)) digits = "55" + digits.slice(1);
  }
  if (digits.startsWith("55")) {
    const national = digits.slice(2);
    if (national.length !== 10 && national.length !== 11) return null;
  }
  if (digits.length < 8 || digits.length > 15) return null;
  return "+" + digits;
}

export function normalizeEmail(input: string | null | undefined): string | null {
  if (!input) return null;
  const v = input.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}
