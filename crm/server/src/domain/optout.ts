import { normalizeDomain, normalizeEmail, normalizePhoneE164 } from "./normalize.js";
import type { CrmAccount, CrmOptOut } from "../types.js";

export interface OptOutQuery {
  account?: Pick<CrmAccount, "domain" | "decision_maker_email" | "decision_maker_phone" | "opt_out"> | null;
  domain?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface OptOutResult {
  optedOut: boolean;
  matchedBy: "account" | "domain" | "email" | "phone" | null;
}

/** Checks crm_accounts.opt_out AND crm_opt_outs by normalized domain, email or phone E.164. */
export function isOptedOut(query: OptOutQuery, optOuts: CrmOptOut[]): OptOutResult {
  if (query.account?.opt_out) return { optedOut: true, matchedBy: "account" };

  const domains = new Set<string>();
  const emails = new Set<string>();
  const phones = new Set<string>();

  const addDomain = (d?: string | null) => { const n = normalizeDomain(d); if (n) domains.add(n); };
  const addEmail = (e?: string | null) => {
    const n = normalizeEmail(e);
    if (n) { emails.add(n); addDomain(n.split("@")[1]); }
  };
  const addPhone = (p?: string | null) => { const n = normalizePhoneE164(p); if (n) phones.add(n); };

  addDomain(query.domain);
  addDomain(query.account?.domain);
  addEmail(query.email);
  addEmail(query.account?.decision_maker_email);
  addPhone(query.phone);
  addPhone(query.account?.decision_maker_phone);
  // A recipient may be a raw phone string on WhatsApp outreach.
  if (query.email && !query.email.includes("@")) addPhone(query.email);

  for (const o of optOuts) {
    const d = normalizeDomain(o.domain);
    if (d && domains.has(d)) return { optedOut: true, matchedBy: "domain" };
    const e = normalizeEmail(o.email);
    if (e && emails.has(e)) return { optedOut: true, matchedBy: "email" };
    const p = normalizePhoneE164(o.phone_e164);
    if (p && phones.has(p)) return { optedOut: true, matchedBy: "phone" };
  }
  return { optedOut: false, matchedBy: null };
}
