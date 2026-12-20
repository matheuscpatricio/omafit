/** Planos com Try On Marketing (WhatsApp) e consultor stylist. */
export const GROWTH_PLUS_PLANS = new Set([
  "growth",
  "pro",
  "professional",
  "enterprise",
]);

export function hasGrowthPlusPlan(plan: string | null | undefined): boolean {
  return GROWTH_PLUS_PLANS.has(String(plan || "").trim().toLowerCase());
}

export const PLAN_REQUIRED_WHATSAPP_HINT =
  "Try On Marketing requires an active Growth plan or higher.";
