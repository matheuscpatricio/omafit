import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encryptToken } from "../src/crypto.js";
import { setup, TEST_KEY, type Ctx } from "./helpers.js";

let ctx: Ctx;
beforeEach(async () => { ctx = await setup(); });
afterEach(async () => { await ctx.close(); });

async function connectCalendar(userId: string) {
  await ctx.repo.upsertCalendarConnection({
    crm_user_id: userId, calendar_email: "rep@omafit.co",
    encrypted_access_token: encryptToken("access", TEST_KEY), encrypted_refresh_token: encryptToken("refresh", TEST_KEY),
    token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
  });
}

describe("health & auth", () => {
  it("health is public", async () => {
    const r = await ctx.call("GET", "/health");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, service: "omafit-crm" });
  });
  it("rejects missing/invalid tokens and non-CRM or inactive users", async () => {
    expect((await ctx.call("GET", "/api/auth/me")).status).toBe(401);
    expect((await ctx.call("GET", "/api/auth/me", { token: "nope" })).status).toBe(401);
    expect((await ctx.call("GET", "/api/auth/me", { token: "tok-shopper" })).status).toBe(403);
    expect((await ctx.call("GET", "/api/auth/me", { token: "tok-off" })).status).toBe(403);
    const me = await ctx.call("GET", "/api/auth/me", { token: "tok-admin" });
    expect(me.status).toBe(200);
    expect(me.body.user.role).toBe("admin");
    expect(me.body.calendar.connected).toBe(false);
  });
  it("links invited users by e-mail on first login", async () => {
    await ctx.repo.insertUser({ email: "shopper@example.com", name: "Convidado", role: "agency" });
    const me = await ctx.call("GET", "/api/auth/me", { token: "tok-shopper" });
    expect(me.status).toBe(200);
    expect(me.body.user.auth_user_id).toBe("auth-shopper");
  });
  it("does not fail when web dist is absent", async () => {
    const r = await ctx.call("GET", "/pipeline");
    expect(r.status).toBe(404);
  });
});

describe("accounts & portfolio protection", () => {
  it("rep creates account owned by self; other rep is blocked while protected", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-repa", body: { name: "Loja A", domain: "https://WWW.LojaA.com.br/x", stateUf: "sp", cnpj: "12.345.678/0001-95" } });
    expect(a.status).toBe(201);
    expect(a.body.account.domain).toBe("lojaa.com.br");
    expect(a.body.account.region).toBe("Sudeste");
    expect(a.body.account.owner_user_id).toBe(ctx.repA.id);
    expect(a.body.account.protected_until).toBeTruthy();
    expect(a.body.deal.stage).toBe("mapped");

    const b = await ctx.call("POST", "/api/accounts", { token: "tok-repb", body: { name: "Loja A", domain: "lojaa.com.br" } });
    expect(b.status).toBe(409);
    expect(b.body.error.code).toBe("PORTFOLIO_PROTECTED");
    expect(JSON.stringify(b.body)).not.toContain(ctx.repA.id);

    const byCnpj = await ctx.call("POST", "/api/accounts", { token: "tok-repb", body: { name: "Outra", domain: "outra.com.br", cnpj: "12345678000195" } });
    expect(byCnpj.status).toBe(409);

    const same = await ctx.call("POST", "/api/accounts", { token: "tok-repa", body: { name: "Loja A2", domain: "lojaa.com.br" } });
    expect(same.status).toBe(200);
    expect(same.body.created).toBe(false);
  });

  it("allows takeover after protection expires", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-repa", body: { name: "Loja", domain: "exp.com.br" } });
    await ctx.repo.updateAccount(a.body.account.id, { protected_until: "2020-01-01T00:00:00Z" });
    const b = await ctx.call("POST", "/api/accounts", { token: "tok-repb", body: { name: "Loja", domain: "exp.com.br" } });
    expect(b.status).toBe(200);
    expect(b.body.account.owner_user_id).toBe(ctx.repB.id);
  });

  it("isolates portfolios between representatives", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-repa", body: { name: "A", domain: "a.com.br" } });
    await ctx.call("POST", "/api/accounts", { token: "tok-repb", body: { name: "B", domain: "b.com.br" } });
    const listA = await ctx.call("GET", "/api/accounts", { token: "tok-repa" });
    expect(listA.body.accounts.map((x: any) => x.domain)).toEqual(["a.com.br"]);
    const all = await ctx.call("GET", "/api/accounts", { token: "tok-admin" });
    expect(all.body.accounts).toHaveLength(2);
    expect((await ctx.call("GET", `/api/accounts/${a.body.account.id}`, { token: "tok-repb" })).status).toBe(404);
    expect((await ctx.call("PATCH", `/api/accounts/${a.body.account.id}`, { token: "tok-repb", body: { name: "hack" } })).status).toBe(404);
    const dealsB = await ctx.call("GET", "/api/deals", { token: "tok-repb" });
    expect(dealsB.body.deals).toHaveLength(1);
    expect((await ctx.call("GET", `/api/deals/${a.body.deal.id}`, { token: "tok-repb" })).status).toBe(404);
  });

  it("registers opt-out on an account", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-repa", body: { name: "A", domain: "a.com.br" } });
    const r = await ctx.call("POST", `/api/accounts/${a.body.account.id}/opt-out`, { token: "tok-repa", body: { reason: "pediu" } });
    expect(r.status).toBe(200);
    expect(r.body.account.opt_out).toBe(true);
  });
});

describe("deals", () => {
  it("records stage history on transitions and requires loss reason", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-admin", body: { name: "A", domain: "a.com.br" } });
    const id = a.body.deal.id;
    const q = await ctx.call("POST", `/api/deals/${id}/stage`, { token: "tok-admin", body: { stage: "qualified" } });
    expect(q.body.deal.stage).toBe("qualified");
    expect(q.body.deal.qualified_by).toBe("human");
    expect(q.body.history).toHaveLength(2);
    expect(q.body.history[0].exited_at).toBeTruthy();
    expect((await ctx.call("POST", `/api/deals/${id}/stage`, { token: "tok-admin", body: { stage: "lost" } })).status).toBe(400);
    const lost = await ctx.call("POST", `/api/deals/${id}/stage`, { token: "tok-admin", body: { stage: "lost", lossReason: "preço" } });
    expect(lost.body.deal.loss_reason).toBe("preço");
  });

  it("computes and stores ROI and logs interactions", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-admin", body: { name: "A", domain: "a.com.br" } });
    const id = a.body.deal.id;
    const roi = await ctx.call("POST", `/api/deals/${id}/roi`, { token: "tok-admin", body: {
      monthlyRevenueBrl: 50000, monthlyOrders: 200, avgTicketBrl: 250, contributionMarginPct: 20, returnRatePct: 15,
      sizeReturnSharePct: 70, additionalSalesLiftPct: 7, reverseLogisticsCostBrl: 45, monthlySubscriptionBrl: 550,
      preliminaryDiagnosis: "Muitas trocas por tamanho",
    } });
    expect(roi.status).toBe(200);
    expect(roi.body.roi.netMonthlyBenefitBrl).toBe(433.5);
    expect(roi.body.deal.stage).toBe("diagnosis_roi");
    const i = await ctx.call("POST", `/api/deals/${id}/interactions`, { token: "tok-admin", body: { channel: "call", content: "Ligação feita" } });
    expect(i.status).toBe(201);
    const list = await ctx.call("GET", `/api/deals/${id}/interactions`, { token: "tok-admin" });
    expect(list.body.interactions).toHaveLength(1);
    const detail = await ctx.call("GET", `/api/deals/${id}`, { token: "tok-admin" });
    expect(detail.body.account.domain).toBe("a.com.br");
  });
});

describe("outreach queue", () => {
  it("is admin-only", async () => {
    expect((await ctx.call("GET", "/api/outreach-queue", { token: "tok-repa" })).status).toBe(403);
  });

  it("approves and dispatches, logs interaction", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-admin", body: { name: "A", domain: "a.com.br", decisionMakerEmail: "dono@a.com.br" } });
    const item = await ctx.repo.insertOutreach({ account_id: a.body.account.id, deal_id: a.body.deal.id, channel: "email", recipient: "dono@a.com.br", message_body: "Olá" });
    const list = await ctx.call("GET", "/api/outreach-queue?status=pending_review", { token: "tok-admin" });
    expect(list.body.items).toHaveLength(1);
    const ok = await ctx.call("POST", `/api/outreach-queue/${item.id}/approve`, { token: "tok-admin", body: {} });
    expect(ok.status).toBe(200);
    expect(ok.body.item.status).toBe("sent");
    expect(ctx.dispatcher.sent).toHaveLength(1);
    expect(ctx.repo.interactions.some((i) => i.channel === "email")).toBe(true);
  });

  it("returns clear error when provider is not configured", async () => {
    ctx.dispatcher.configured = false;
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-admin", body: { name: "A", domain: "a.com.br", decisionMakerEmail: "dono@a.com.br" } });
    const item = await ctx.repo.insertOutreach({ account_id: a.body.account.id, channel: "email", recipient: "dono@a.com.br", message_body: "Olá" });
    const r = await ctx.call("POST", `/api/outreach-queue/${item.id}/approve`, { token: "tok-admin", body: {} });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect((await ctx.repo.getOutreach(item.id))?.status).toBe("approved");
  });

  it("blocks approval for opted-out contacts and supports reject", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-admin", body: { name: "A", domain: "a.com.br", decisionMakerEmail: "dono@a.com.br" } });
    const item = await ctx.repo.insertOutreach({ account_id: a.body.account.id, channel: "email", recipient: "dono@a.com.br", message_body: "Olá" });
    const item2 = await ctx.repo.insertOutreach({ account_id: a.body.account.id, channel: "email", recipient: "dono@a.com.br", message_body: "Olá 2" });
    await ctx.repo.insertOptOut({ email: "dono@a.com.br" });
    const r = await ctx.call("POST", `/api/outreach-queue/${item.id}/approve`, { token: "tok-admin", body: {} });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("OPTED_OUT");
    expect(ctx.dispatcher.sent).toHaveLength(0);
    const rej = await ctx.call("POST", `/api/outreach-queue/${item2.id}/reject`, { token: "tok-admin", body: { reason: "tom" } });
    expect(rej.body.item.status).toBe("rejected");
  });
});

describe("admin-only areas", () => {
  it("analytics and team are admin-only", async () => {
    expect((await ctx.call("GET", "/api/analytics", { token: "tok-repa" })).status).toBe(403);
    expect((await ctx.call("GET", "/api/team", { token: "tok-repb" })).status).toBe(403);
    expect((await ctx.call("GET", "/api/analytics", { token: "tok-admin" })).status).toBe(200);
    const inv = await ctx.call("POST", "/api/team", { token: "tok-admin", body: { email: "novo@omafit.co", name: "Novo", role: "representative" } });
    expect(inv.status).toBe(201);
    const off = await ctx.call("PATCH", `/api/team/${inv.body.user.id}`, { token: "tok-admin", body: { active: false } });
    expect(off.body.user.active).toBe(false);
    const team = await ctx.call("GET", "/api/team", { token: "tok-admin" });
    expect(team.body.users.length).toBe(5);
  });
});

describe("calendar", () => {
  it("returns Google OAuth URL with signed state and required scopes", async () => {
    const r = await ctx.call("GET", "/api/calendar/google/connect", { token: "tok-repa" });
    expect(r.status).toBe(200);
    const u = new URL(r.body.url);
    expect(u.searchParams.get("scope")).toContain("calendar.freebusy");
    expect(u.searchParams.get("scope")).toContain("calendar.events");
    expect(u.searchParams.get("redirect_uri")).toBe("https://crm.omafit.co/api/calendar/google/callback");
    const cb = await ctx.call("GET", `/api/calendar/google/callback?code=abc&state=${encodeURIComponent(u.searchParams.get("state")!)}`);
    expect(cb.status).toBe(302);
    expect(cb.headers.get("location")).toBe("/perfil?calendar=connected");
    const conn = await ctx.repo.getCalendarConnection(ctx.repA.id);
    expect(conn?.encrypted_refresh_token).not.toContain("refresh");
    const me = await ctx.call("GET", "/api/auth/me", { token: "tok-repa" });
    expect(me.body.calendar.connected).toBe(true);
    const bad = await ctx.call("GET", "/api/calendar/google/callback?code=abc&state=forged");
    expect(bad.headers.get("location")).toContain("calendar=error");
  });

  it("lists slots, updates business hours and disconnects", async () => {
    expect((await ctx.call("GET", "/api/calendar/google/slots", { token: "tok-repa" })).body.error.code).toBe("CALENDAR_NOT_CONNECTED");
    await connectCalendar(ctx.repA.id);
    const bh = await ctx.call("PATCH", "/api/calendar/business-hours", { token: "tok-repa", body: { start: "10:00", slotMinutes: 60 } });
    expect(bh.body.businessHours.start).toBe("10:00");
    const slots = await ctx.call("GET", "/api/calendar/google/slots?from=2027-01-04T00:00:00-03:00&to=2027-01-04T23:00:00-03:00", { token: "tok-repa" });
    expect(slots.status).toBe(200);
    expect(slots.body.slots.length).toBe(8);
    expect((await ctx.call("GET", `/api/calendar/google/slots?ownerUserId=${ctx.repA.id}`, { token: "tok-repb" })).status).toBe(403);
    const del = await ctx.call("DELETE", "/api/calendar/google", { token: "tok-repa" });
    expect(del.body.connected).toBe(false);
  });

  it("handoff with start books a meeting with Meet link", async () => {
    await connectCalendar(ctx.repA.id);
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-repa", body: { name: "A", domain: "a.com.br", decisionMakerEmail: "dono@a.com.br" } });
    const r = await ctx.call("POST", `/api/deals/${a.body.deal.id}/handoff`, { token: "tok-repa", body: { start: "2027-01-04T13:00:00Z" } });
    expect(r.status).toBe(200);
    expect(r.body.deal.stage).toBe("meeting_booked");
    expect(r.body.deal.meet_url).toContain("meet.google.com");
  });
});
