import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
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

describe("analytics contract aliases", () => {
  it("accepts period=30d and owner_id, and returns overview/by_region/by_representative/targets", async () => {
    const recent = await ctx.call("POST", "/api/accounts", { token: "tok-repa", body: { name: "Recente", domain: "recente.com.br", stateUf: "SP" } });
    const old = await ctx.call("POST", "/api/accounts", { token: "tok-repb", body: { name: "Antiga", domain: "antiga.com.br", stateUf: "PR" } });
    const oldDeal = ctx.repo.deals.find((d) => d.id === old.body.deal.id)!;
    oldDeal.created_at = new Date(Date.now() - 45 * 86_400_000).toISOString();
    expect(recent.status).toBe(201);

    const all = await ctx.call("GET", "/api/analytics?period=all", { token: "tok-admin" });
    expect(all.status).toBe(200);
    expect(all.body.overall.counts.mapped).toBe(2);

    const r = await ctx.call("GET", "/api/analytics?period=30d", { token: "tok-admin" });
    expect(r.status).toBe(200);
    expect(r.body.period).toBe("30d");
    expect(r.body.overview).toEqual(r.body.overall);
    expect(r.body.by_region).toEqual(r.body.byRegion);
    expect(r.body.by_representative).toEqual(r.body.byRepresentative);
    expect(r.body.bottlenecks).toBeTruthy();
    expect(r.body.overview.counts.mapped).toBe(1);
    const fromMs = new Date(r.body.filters.from).getTime();
    expect(Math.abs(fromMs - (Date.now() - 30 * 86_400_000))).toBeLessThan(60_000);
    expect(r.body.targets).toEqual({
      d30: { mapped: 400, qualified: 120, demos: 60, pilots: 30, paying: 3 },
      d60: { mapped: 950, qualified: 285, demos: 140, pilots: 70, paying: 15 },
      d90: { mapped: 1500, qualified: 450, demos: 225, pilots: 110, paying: 40 },
    });

    const byOwner = await ctx.call("GET", `/api/analytics?period=all&owner_id=${ctx.repB.id}`, { token: "tok-admin" });
    expect(byOwner.body.overview.counts.mapped).toBe(1);
    expect(byOwner.body.by_representative[0].ownerUserId).toBe(ctx.repB.id);
    const camel = await ctx.call("GET", `/api/analytics?ownerUserId=${ctx.repB.id}`, { token: "tok-admin" });
    expect(camel.body.overview.counts.mapped).toBe(1);

    // Explicit `from` wins over `period`.
    const explicit = await ctx.call("GET", `/api/analytics?period=7d&from=${encodeURIComponent(new Date(Date.now() - 90 * 86_400_000).toISOString())}`, { token: "tok-admin" });
    expect(explicit.body.overview.counts.mapped).toBe(2);

    expect((await ctx.call("GET", "/api/analytics?period=15d", { token: "tok-admin" })).status).toBe(400);
    expect((await ctx.call("GET", "/api/analytics?period=30d", { token: "tok-repa" })).status).toBe(403);
  });
});

describe("calendar contract aliases", () => {
  it("PATCH /api/calendar/working-hours accepts workingHours, businessHours and flat bodies", async () => {
    await connectCalendar(ctx.repA.id);
    const nested = await ctx.call("PATCH", "/api/calendar/working-hours", {
      token: "tok-repa", body: { workingHours: { timezone: "America/Sao_Paulo", days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00", slotMinutes: 30 } },
    });
    expect(nested.status).toBe(200);
    expect(nested.body.businessHours.start).toBe("09:00");
    expect(nested.body.workingHours).toEqual(nested.body.businessHours);

    const bh = await ctx.call("PATCH", "/api/calendar/working-hours", { token: "tok-repa", body: { businessHours: { start: "10:00" } } });
    expect(bh.status).toBe(200);
    expect(bh.body.businessHours.start).toBe("10:00");
    expect(bh.body.businessHours.end).toBe("18:00");

    const flat = await ctx.call("PATCH", "/api/calendar/working-hours", { token: "tok-repa", body: { end: "17:00", slotMinutes: 60 } });
    expect(flat.status).toBe(200);
    expect(flat.body.businessHours.end).toBe("17:00");
    expect(flat.body.businessHours.slotMinutes).toBe(60);

    const legacy = await ctx.call("PATCH", "/api/calendar/business-hours", { token: "tok-repa", body: { start: "08:00" } });
    expect(legacy.body.businessHours.start).toBe("08:00");
  });

  it("GET /api/calendar/slots mirrors /api/calendar/google/slots and accepts owner_id", async () => {
    await connectCalendar(ctx.repA.id);
    const range = "from=2027-01-04T00:00:00-03:00&to=2027-01-04T23:00:00-03:00";
    const alias = await ctx.call("GET", `/api/calendar/slots?${range}`, { token: "tok-repa" });
    const original = await ctx.call("GET", `/api/calendar/google/slots?${range}`, { token: "tok-repa" });
    expect(alias.status).toBe(200);
    expect(alias.body.slots.length).toBe(original.body.slots.length);
    expect(alias.body.slots.length).toBeGreaterThan(0);

    const adminSnake = await ctx.call("GET", `/api/calendar/slots?owner_id=${ctx.repA.id}`, { token: "tok-admin" });
    expect(adminSnake.status).toBe(200);
    expect(adminSnake.body.ownerUserId).toBe(ctx.repA.id);
    const adminCamel = await ctx.call("GET", `/api/calendar/slots?ownerUserId=${ctx.repA.id}`, { token: "tok-admin" });
    expect(adminCamel.status).toBe(200);
    expect((await ctx.call("GET", `/api/calendar/slots?owner_id=${ctx.repA.id}`, { token: "tok-repb" })).status).toBe(403);
  });
});

describe("PATCH /api/deals/:id stage updates", () => {
  it("moves stage through the history-writing transition logic and keeps POST /stage", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-admin", body: { name: "A", domain: "a.com.br" } });
    const id = a.body.deal.id;

    const q = await ctx.call("PATCH", `/api/deals/${id}`, { token: "tok-admin", body: { stage: "qualified", qualified_by: "agent" } });
    expect(q.status).toBe(200);
    expect(q.body.deal.stage).toBe("qualified");
    expect(q.body.deal.qualified_by).toBe("agent");
    expect(q.body.history).toHaveLength(2);
    expect(q.body.history[0].exited_at).toBeTruthy();
    expect(q.body.history[1].to_stage).toBe("qualified");

    const demo = await ctx.call("PATCH", `/api/deals/${id}`, { token: "tok-admin", body: { stage: "meeting_booked", estimatedMrrBrl: 550 } });
    expect(demo.body.deal.stage).toBe("meeting_booked");
    expect(demo.body.deal.estimated_mrr_brl).toBe(550);
    expect(demo.body.history).toHaveLength(3);

    expect((await ctx.call("PATCH", `/api/deals/${id}`, { token: "tok-admin", body: { stage: "lost" } })).status).toBe(400);
    const lost = await ctx.call("PATCH", `/api/deals/${id}`, { token: "tok-admin", body: { stage: "lost", loss_reason: "preço" } });
    expect(lost.status).toBe(200);
    expect(lost.body.deal.loss_reason).toBe("preço");
    expect(lost.body.history).toHaveLength(4);

    const b = await ctx.call("POST", "/api/accounts", { token: "tok-admin", body: { name: "B", domain: "b.com.br" } });
    const post = await ctx.call("POST", `/api/deals/${b.body.deal.id}/stage`, { token: "tok-admin", body: { stage: "qualified" } });
    expect(post.body.deal.stage).toBe("qualified");
    expect(post.body.history).toHaveLength(2);

    // Non-stage PATCH keeps previous behavior.
    const plain = await ctx.call("PATCH", `/api/deals/${b.body.deal.id}`, { token: "tok-admin", body: { preliminaryDiagnosis: "ok", loss_reason: "x" } });
    expect(plain.status).toBe(200);
    expect(plain.body.deal.preliminary_diagnosis).toBe("ok");
    expect(plain.body.deal.loss_reason).toBe("x");
  });
});

describe("config", () => {
  it("falls back to OMAFIT_PII_ENCRYPTION_KEY for token encryption", () => {
    const prevCrm = process.env.CRM_TOKEN_ENCRYPTION_KEY;
    const prevPii = process.env.OMAFIT_PII_ENCRYPTION_KEY;
    try {
      delete process.env.CRM_TOKEN_ENCRYPTION_KEY;
      process.env.OMAFIT_PII_ENCRYPTION_KEY = "pii-key";
      expect(loadConfig().tokenEncryptionKey).toBe("pii-key");
      process.env.CRM_TOKEN_ENCRYPTION_KEY = "crm-key";
      expect(loadConfig().tokenEncryptionKey).toBe("crm-key");
    } finally {
      if (prevCrm === undefined) delete process.env.CRM_TOKEN_ENCRYPTION_KEY; else process.env.CRM_TOKEN_ENCRYPTION_KEY = prevCrm;
      if (prevPii === undefined) delete process.env.OMAFIT_PII_ENCRYPTION_KEY; else process.env.OMAFIT_PII_ENCRYPTION_KEY = prevPii;
    }
  });
});
