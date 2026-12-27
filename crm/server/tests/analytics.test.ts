import { describe, expect, it } from "vitest";
import { computeAnalytics } from "../src/domain/analytics.js";
import { MemoryRepository } from "../src/repo/memory.js";

describe("analytics aggregation", () => {
  it("computes overall, region, representative funnels and bottlenecks", async () => {
    const repo = new MemoryRepository();
    const repA = await repo.insertUser({ email: "a@x", name: "Rep A", role: "representative" });
    const repB = await repo.insertUser({ email: "b@x", name: "Rep B", role: "representative" });
    const sys = { type: "agent" as const, userId: null };
    const mk = async (domain: string, uf: string, owner: string, path: string[], qualifiedBy: "agent" | "human" | null, loss?: string) => {
      const acc = await repo.insertAccount({ name: domain, domain, state_uf: uf, owner_user_id: owner });
      const deal = await repo.insertDeal({ account_id: acc.id, owner_user_id: owner, qualified_by: qualifiedBy }, sys);
      for (const s of path) await repo.updateDeal(deal.id, { stage: s as never, ...(s === "lost" ? { loss_reason: loss ?? null } : {}) }, sys);
      return deal;
    };
    await mk("1.com", "SP", repA.id, ["qualified", "meeting_booked", "pilot", "won"], "agent");
    await mk("2.com", "SP", repA.id, ["qualified", "meeting_booked"], "agent");
    await mk("3.com", "RJ", repA.id, ["qualified", "lost"], "human", "preço");
    await mk("4.com", "PR", repB.id, ["qualified", "meeting_booked", "pilot"], "agent");
    await mk("5.com", "SC", repB.id, [], null);
    const stale = await mk("6.com", "RS", repB.id, ["qualified"], "agent");
    await repo.updateDeal(stale.id, { stage_entered_at: "2026-12-01T00:00:00Z" });

    const r = computeAnalytics(
      { accounts: repo.accounts, deals: repo.deals, history: repo.history, users: repo.users },
      {},
      new Date("2026-12-26T00:00:00Z"),
    );
    expect(r.overall.counts).toMatchObject({ mapped: 6, qualified: 5, qualified_by_agent: 4, demos: 3, pilots: 2, paying_customers: 1 });
    expect(r.overall.conversionPct.mapped_to_qualified_by_agent).toBe(66.7);
    expect(r.overall.conversionPct.pilots_to_paying_customers).toBe(50);
    expect(r.overall.targets.find((t) => t.key === "d90")?.targets.mapped).toBe(1500);

    const sudeste = r.byRegion.find((x) => x.region === "Sudeste")!;
    expect(sudeste.counts.mapped).toBe(3);
    expect(sudeste.byUf.map((u) => u.state_uf)).toEqual(["RJ", "SP"]);
    expect(r.byRegion.find((x) => x.region === "Sul")!.counts.mapped).toBe(3);

    expect(r.byRepresentative).toHaveLength(2);
    const a = r.byRepresentative.find((x) => x.ownerUserId === repA.id)!;
    expect(a.counts.paying_customers).toBe(1);
    expect(a.topLossReasons[0]?.reason).toBe("preço");

    expect(r.bottlenecks.staleDeals.count).toBeGreaterThanOrEqual(1);
    expect(r.bottlenecks.biggestDrop).toBeTruthy();
    expect(r.bottlenecks.suggestions.length).toBeGreaterThan(0);

    const filtered = computeAnalytics({ accounts: repo.accounts, deals: repo.deals, history: repo.history, users: repo.users }, { ownerUserId: repB.id });
    expect(filtered.overall.counts.mapped).toBe(3);
    const region = computeAnalytics({ accounts: repo.accounts, deals: repo.deals, history: repo.history, users: repo.users }, { region: "Sul" });
    expect(region.overall.counts.mapped).toBe(3);
  });
});
