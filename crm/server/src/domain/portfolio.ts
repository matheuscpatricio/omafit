import type { CrmAccount } from "../types.js";

export interface PortfolioCandidate {
  id: string;
  domain: string;
  cnpj: string | null;
  owner_user_id: string | null;
  protected_until: string | null;
}

export type PortfolioCheck =
  | { allowed: true; existing: PortfolioCandidate | null; reason: "new" | "same_owner" | "unowned" | "protection_expired" }
  | { allowed: false; code: "PORTFOLIO_PROTECTED"; protectedUntil: string; matchedBy: "domain" | "cnpj" };

/**
 * Portfolio protection: a lead already owned by ANOTHER user stays locked while
 * protected_until > now. Same owner, unowned accounts and expired protection are allowed.
 * The rejection never includes the other owner's identity.
 */
export function checkPortfolioProtection(
  existing: PortfolioCandidate[],
  input: { domain: string | null; cnpj: string | null; requesterUserId: string | null },
  now: Date = new Date(),
): PortfolioCheck {
  const matches = existing.filter(
    (a) => (input.domain && a.domain === input.domain) || (input.cnpj && a.cnpj && a.cnpj === input.cnpj),
  );
  if (matches.length === 0) return { allowed: true, existing: null, reason: "new" };

  for (const m of matches) {
    if (!m.owner_user_id) continue;
    if (input.requesterUserId && m.owner_user_id === input.requesterUserId) continue;
    if (m.protected_until && new Date(m.protected_until).getTime() > now.getTime()) {
      const matchedBy = input.domain && m.domain === input.domain ? "domain" : "cnpj";
      return { allowed: false, code: "PORTFOLIO_PROTECTED", protectedUntil: m.protected_until, matchedBy };
    }
  }

  const first = matches[0] as PortfolioCandidate;
  if (input.requesterUserId && matches.some((m) => m.owner_user_id === input.requesterUserId)) {
    return { allowed: true, existing: first, reason: "same_owner" };
  }
  if (matches.every((m) => !m.owner_user_id)) return { allowed: true, existing: first, reason: "unowned" };
  return { allowed: true, existing: first, reason: "protection_expired" };
}

export function portfolioConflictBody(check: Extract<PortfolioCheck, { allowed: false }>) {
  return {
    error: {
      code: check.code,
      message: "Este lojista já está na carteira protegida de outro responsável.",
      details: { protectedUntil: check.protectedUntil, matchedBy: check.matchedBy },
    },
  };
}

export type { CrmAccount };
