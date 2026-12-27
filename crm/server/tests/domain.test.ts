import { describe, expect, it } from "vitest";
import { deriveBrazilRegion, normalizeCnpj, normalizeDomain, normalizePhoneE164, BRAZIL_UFS } from "../src/domain/normalize.js";
import { simulateRoi } from "../src/domain/roi.js";
import { checkPortfolioProtection } from "../src/domain/portfolio.js";
import { isOptedOut } from "../src/domain/optout.js";
import { decryptToken, encryptToken, signState, verifyState } from "../src/crypto.js";
import { computeAvailableSlots } from "../src/calendar/slots.js";
import { DEFAULT_BUSINESS_HOURS } from "../src/types.js";

describe("normalization", () => {
  it("normalizes domains", () => {
    expect(normalizeDomain("HTTPS://WWW.Loja.com.br/produtos?x=1")).toBe("loja.com.br");
    expect(normalizeDomain("www.loja.com.br")).toBe("loja.com.br");
    expect(normalizeDomain("loja.com.br.")).toBe("loja.com.br");
    expect(normalizeDomain("http://www.www.loja.com.br:443/")).toBe("loja.com.br");
    expect(normalizeDomain("contato@Loja.com.br")).toBe("loja.com.br");
    expect(normalizeDomain("not a domain")).toBeNull();
  });
  it("normalizes CNPJ to digits", () => {
    expect(normalizeCnpj("12.345.678/0001-95")).toBe("12345678000195");
    expect(normalizeCnpj("123")).toBeNull();
    expect(normalizeCnpj("")).toBeNull();
  });
  it("normalizes phones to E.164", () => {
    expect(normalizePhoneE164("(11) 98765-4321")).toBe("+5511987654321");
    expect(normalizePhoneE164("1132654321")).toBe("+551132654321");
    expect(normalizePhoneE164("+55 11 98765-4321")).toBe("+5511987654321");
    expect(normalizePhoneE164("5511987654321")).toBe("+5511987654321");
    expect(normalizePhoneE164("+1 415 555 2671")).toBe("+14155552671");
    expect(normalizePhoneE164("123")).toBeNull();
  });
  it("maps all 27 UFs to regions", () => {
    expect(BRAZIL_UFS).toHaveLength(27);
    const expected: Record<string, string[]> = {
      Norte: ["AC", "AP", "AM", "PA", "RO", "RR", "TO"],
      Nordeste: ["AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"],
      "Centro-Oeste": ["DF", "GO", "MT", "MS"],
      Sudeste: ["ES", "MG", "RJ", "SP"],
      Sul: ["PR", "RS", "SC"],
    };
    for (const [region, ufs] of Object.entries(expected)) for (const uf of ufs) expect(deriveBrazilRegion(uf)).toBe(region);
    expect(deriveBrazilRegion("sp")).toBe("Sudeste");
    expect(deriveBrazilRegion("XX")).toBeNull();
  });
});

describe("ROI simulator (deck example)", () => {
  it("matches the R$ 50k example", () => {
    const r = simulateRoi({
      monthlyRevenueBrl: 50000, monthlyOrders: 200, avgTicketBrl: 250, contributionMarginPct: 20, returnRatePct: 15,
      sizeReturnSharePct: 70, additionalSalesLiftPct: 7, reverseLogisticsCostBrl: 45, monthlySubscriptionBrl: 550,
    });
    expect(r.additionalSalesMarginBrl).toBe(700);
    expect(r.avoidedReturns).toBe(6.3);
    expect(r.returnSavingsBrl).toBe(283.5);
    expect(r.grossMonthlyBenefitBrl).toBe(983.5);
    expect(r.netMonthlyBenefitBrl).toBe(433.5);
    expect(r.roiPct).toBe(78.82);
  });
  it("derives revenue from ticket and accepts fractions", () => {
    const r = simulateRoi({ monthlyOrders: 200, avgTicketBrl: 250, contributionMarginPct: 0.2, returnRatePct: 0.15, sizeReturnSharePct: 0.7, monthlySubscriptionBrl: 550 });
    expect(r.monthlyRevenueBrl).toBe(50000);
    expect(r.netMonthlyBenefitBrl).toBe(433.5);
  });
});

describe("portfolio protection", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  const base = { id: "a", domain: "loja.com.br", cnpj: "12345678000195", owner_user_id: "repA" };
  it("blocks another owner while protected", () => {
    const r = checkPortfolioProtection([{ ...base, protected_until: "2027-01-10T00:00:00Z" }], { domain: "loja.com.br", cnpj: null, requesterUserId: "repB" }, now);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.code).toBe("PORTFOLIO_PROTECTED");
    const byCnpj = checkPortfolioProtection([{ ...base, protected_until: "2027-01-10T00:00:00Z" }], { domain: "outra.com.br", cnpj: "12345678000195", requesterUserId: "repB" }, now);
    expect(byCnpj.allowed).toBe(false);
  });
  it("allows expired protection", () => {
    const r = checkPortfolioProtection([{ ...base, protected_until: "2026-12-01T00:00:00Z" }], { domain: "loja.com.br", cnpj: null, requesterUserId: "repB" }, now);
    expect(r).toMatchObject({ allowed: true, reason: "protection_expired" });
  });
  it("allows same owner", () => {
    const r = checkPortfolioProtection([{ ...base, protected_until: "2027-01-10T00:00:00Z" }], { domain: "loja.com.br", cnpj: null, requesterUserId: "repA" }, now);
    expect(r).toMatchObject({ allowed: true, reason: "same_owner" });
  });
});

describe("opt-out guard", () => {
  const list = [
    { id: "1", domain: "blocked.com.br", email: null, phone_e164: null, reason: null, source: "manual", created_at: "" },
    { id: "2", domain: null, email: "saiu@loja.com", phone_e164: null, reason: null, source: "manual", created_at: "" },
    { id: "3", domain: null, email: null, phone_e164: "+5511999998888", reason: null, source: "manual", created_at: "" },
  ];
  it("matches account flag, domain, email and phone", () => {
    expect(isOptedOut({ account: { domain: "x.com", decision_maker_email: null, decision_maker_phone: null, opt_out: true } }, list).matchedBy).toBe("account");
    expect(isOptedOut({ domain: "https://www.blocked.com.br/" }, list).matchedBy).toBe("domain");
    expect(isOptedOut({ email: "novo@blocked.com.br" }, list).matchedBy).toBe("domain");
    expect(isOptedOut({ email: "SAIU@loja.com" }, list).matchedBy).toBe("email");
    expect(isOptedOut({ phone: "(11) 99999-8888" }, list).matchedBy).toBe("phone");
    expect(isOptedOut({ domain: "ok.com.br", email: "ok@ok.com.br" }, list).optedOut).toBe(false);
  });
});

describe("AES-256-GCM token crypto", () => {
  const key = "a-very-secret-passphrase-for-tests";
  it("roundtrips and uses random IVs", () => {
    const a = encryptToken("refresh-token-value", key);
    const b = encryptToken("refresh-token-value", key);
    expect(a).not.toBe(b);
    expect(a).not.toContain("refresh-token-value");
    expect(decryptToken(a, key)).toBe("refresh-token-value");
  });
  it("fails with wrong key or tampering", () => {
    const a = encryptToken("secret", key);
    expect(() => decryptToken(a, "another-passphrase-value")).toThrow();
    const parts = a.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptToken(parts.join("."), key)).toThrow();
  });
  it("signs and verifies OAuth state", () => {
    const s = signState({ uid: "u1" }, key, 60, 1_000_000);
    expect(verifyState<{ uid: string }>(s, key, 1_010_000)?.uid).toBe("u1");
    expect(verifyState(s, key, 1_100_000)).toBeNull();
    expect(verifyState(s + "x", key, 1_010_000)).toBeNull();
  });
});

describe("calendar slots", () => {
  it("generates business-hour slots in America/Sao_Paulo excluding busy times", () => {
    // Monday 2026-12-28
    const from = new Date("2026-12-28T00:00:00-03:00");
    const to = new Date("2026-12-28T23:59:00-03:00");
    const slots = computeAvailableSlots(DEFAULT_BUSINESS_HOURS, [{ start: "2026-12-28T10:00:00-03:00", end: "2026-12-28T11:00:00-03:00" }], from, to, from);
    expect(slots).toHaveLength(16); // 9-18 = 18 half hours minus 2 busy
    expect(slots[0]?.start).toBe("2026-12-28T12:00:00.000Z");
    expect(slots.some((s) => s.start === "2026-12-28T13:00:00.000Z")).toBe(false);
  });
  it("skips weekends", () => {
    const from = new Date("2026-12-26T00:00:00-03:00"); // Saturday
    const to = new Date("2026-12-27T23:59:00-03:00");
    expect(computeAvailableSlots(DEFAULT_BUSINESS_HOURS, [], from, to, from)).toHaveLength(0);
  });
});
