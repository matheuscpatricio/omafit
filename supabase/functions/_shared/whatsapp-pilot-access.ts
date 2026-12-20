/** Loja piloto Shopify (Arrascaneta) — default enquanto feature está em teste. */
export const DEFAULT_WHATSAPP_PILOT_STORE_KEYS = [
  "arrascaneta-2.myshopify.com",
  "nuvemshop/6994912",
];

export function normalizeWhatsappStoreKey(key: string | null | undefined): string {
  const cleaned = String(key || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "");
  // Tenants Nuvemshop são `nuvemshop/{storeId}` — preservar o id para não
  // colapsar todas as lojas Nuvemshop na mesma chave de piloto.
  const nuvemshop = cleaned.match(/^nuvemshop\/([^/?#\s]+)/);
  if (nuvemshop) return `nuvemshop/${nuvemshop[1]}`;
  return cleaned.replace(/[/?#].*$/, "");
}

/** Pilot ativo por default. Defina `OMAFIT_WHATSAPP_PILOT_STORE_KEYS=*` para desligar e usar só Growth+. */
export function isWhatsappPilotRestrictionActive(): boolean {
  const raw = Deno.env.get("OMAFIT_WHATSAPP_PILOT_STORE_KEYS");
  if (raw === "*") return false;
  return true;
}

export function getWhatsappPilotStoreKeys(): Set<string> {
  const raw = Deno.env.get("OMAFIT_WHATSAPP_PILOT_STORE_KEYS");
  if (raw === "*") return new Set();
  if (raw && raw.trim()) {
    return new Set(
      raw
        .split(",")
        .map((part) => normalizeWhatsappStoreKey(part))
        .filter(Boolean),
    );
  }
  return new Set(DEFAULT_WHATSAPP_PILOT_STORE_KEYS.map(normalizeWhatsappStoreKey));
}

export function isDefaultWhatsappPilotStore(storeKey: string | null | undefined): boolean {
  const normalized = normalizeWhatsappStoreKey(storeKey);
  if (!normalized) return false;
  return DEFAULT_WHATSAPP_PILOT_STORE_KEYS.some(
    (key) => normalizeWhatsappStoreKey(key) === normalized,
  );
}

export function isStoreWhatsappPilotAllowed(storeKey: string | null | undefined): boolean {
  const normalized = normalizeWhatsappStoreKey(storeKey);
  if (!normalized) return false;
  if (!isWhatsappPilotRestrictionActive()) return true;
  return getWhatsappPilotStoreKeys().has(normalized);
}

export const WHATSAPP_PILOT_ONLY_HINT =
  "Try On Marketing está em piloto e disponível apenas em lojas selecionadas.";

export function whatsappAccessDeniedHint(): string {
  return isWhatsappPilotRestrictionActive() ? WHATSAPP_PILOT_ONLY_HINT : "";
}
