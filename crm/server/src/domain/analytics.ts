import type { CrmAccount, CrmDeal, CrmStageHistory, CrmUser, DealStage } from "../types.js";

export interface AnalyticsFilters {
  from?: string | null;
  to?: string | null;
  channel?: string | null;
  region?: string | null;
  ownerUserId?: string | null;
}

export interface FunnelCounts {
  mapped: number;
  qualified_by_agent: number;
  qualified: number;
  demos: number;
  pilots: number;
  paying_customers: number;
}

export interface FunnelConversions {
  mapped_to_qualified_by_agent: number | null;
  qualified_by_agent_to_demos: number | null;
  demos_to_pilots: number | null;
  pilots_to_paying_customers: number | null;
  overall: number | null;
}

export interface FunnelView {
  counts: FunnelCounts;
  conversionPct: FunnelConversions;
}

export interface TargetProgress {
  key: "d30" | "d60" | "d90";
  targets: { mapped: number; qualified: number; pilots?: [number, number]; paying_customers?: [number, number] };
  progressPct: { mapped: number; qualified: number; pilots?: number; paying_customers?: number };
}

/**
 * GTM 90-day targets (commercial deck): mapped stores 400 / 950 / 1,500 and qualified
 * leads 120 / 285 / 450 at D30 / D60 / D90; base goal 35-40 paying stores.
 * Pilots 70-80 at D90 as agreed in the CRM spec.
 */
export const GTM_TARGETS: TargetProgress["key"][] = ["d30", "d60", "d90"];
const TARGETS: Record<TargetProgress["key"], TargetProgress["targets"]> = {
  d30: { mapped: 400, qualified: 120 },
  d60: { mapped: 950, qualified: 285 },
  d90: { mapped: 1500, qualified: 450, pilots: [70, 80], paying_customers: [35, 40] },
};

/** Explicit D30/D60/D90 funnel targets (Slide 9), exposed as top-level `targets` in GET /api/analytics. */
export const SLIDE9_TARGETS = {
  d30: { mapped: 400, qualified: 120, demos: 60, pilots: 30, paying: 3 },
  d60: { mapped: 950, qualified: 285, demos: 140, pilots: 70, paying: 15 },
  d90: { mapped: 1500, qualified: 450, demos: 225, pilots: 110, paying: 40 },
} as const;

const RANK: Record<DealStage, number> = {
  mapped: 0, qualified: 1, diagnosis_roi: 2, meeting_booked: 3, pilot: 4, negotiation: 5, won: 6, lost: -1,
};

const FUNNEL_STEPS: { key: keyof FunnelCounts; label: string }[] = [
  { key: "mapped", label: "Lojistas Mapeados" },
  { key: "qualified_by_agent", label: "Qualificados pelo Agente" },
  { key: "demos", label: "Demonstrações" },
  { key: "pilots", label: "Pilotos" },
  { key: "paying_customers", label: "Clientes Pagantes" },
];

export function pct(num: number, den: number): number | null {
  if (den <= 0) return null;
  return Math.round((num / den) * 1000) / 10;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

interface DealFacts {
  deal: CrmDeal;
  account: CrmAccount | undefined;
  reached: Set<string>;
  history: CrmStageHistory[];
}

function buildFacts(deals: CrmDeal[], accounts: Map<string, CrmAccount>, history: CrmStageHistory[]): DealFacts[] {
  const byDeal = new Map<string, CrmStageHistory[]>();
  for (const h of history) {
    const list = byDeal.get(h.deal_id) ?? [];
    list.push(h);
    byDeal.set(h.deal_id, list);
  }
  return deals.map((deal) => {
    const h = (byDeal.get(deal.id) ?? []).slice().sort((a, b) => a.entered_at.localeCompare(b.entered_at));
    const reached = new Set<string>([deal.stage, "mapped"]);
    for (const row of h) {
      reached.add(row.to_stage);
      if (row.from_stage) reached.add(row.from_stage);
    }
    return { deal, account: accounts.get(deal.account_id), reached, history: h };
  });
}

/** Highest pipeline rank ever reached (lost deals count by the stages they passed through). */
function maxRank(f: DealFacts): number {
  let max = 0;
  for (const s of f.reached) {
    const r = RANK[s as DealStage];
    if (r !== undefined && r > max) max = r;
  }
  return max;
}

function counts(facts: DealFacts[]): FunnelCounts {
  const c: FunnelCounts = { mapped: facts.length, qualified_by_agent: 0, qualified: 0, demos: 0, pilots: 0, paying_customers: 0 };
  for (const f of facts) {
    const r = maxRank(f);
    if (r >= 1) {
      c.qualified += 1;
      if (f.deal.qualified_by === "agent") c.qualified_by_agent += 1;
    }
    if (r >= 3) c.demos += 1;
    if (r >= 4) c.pilots += 1;
    if (f.reached.has("won")) c.paying_customers += 1;
  }
  return c;
}

function conversions(c: FunnelCounts): FunnelConversions {
  return {
    mapped_to_qualified_by_agent: pct(c.qualified_by_agent, c.mapped),
    qualified_by_agent_to_demos: pct(c.demos, c.qualified_by_agent),
    demos_to_pilots: pct(c.pilots, c.demos),
    pilots_to_paying_customers: pct(c.paying_customers, c.pilots),
    overall: pct(c.paying_customers, c.mapped),
  };
}

function view(facts: DealFacts[]): FunnelView {
  const c = counts(facts);
  return { counts: c, conversionPct: conversions(c) };
}

function biggestDrop(c: FunnelCounts) {
  let best: { from: string; to: string; fromLabel: string; toLabel: string; dropPct: number; lost: number } | null = null;
  for (let i = 0; i < FUNNEL_STEPS.length - 1; i++) {
    const a = FUNNEL_STEPS[i]!;
    const b = FUNNEL_STEPS[i + 1]!;
    const fromN = c[a.key];
    const toN = c[b.key];
    if (fromN <= 0) continue;
    const drop = Math.round(((fromN - toN) / fromN) * 1000) / 10;
    if (!best || drop > best.dropPct) {
      best = { from: a.key, to: b.key, fromLabel: a.label, toLabel: b.label, dropPct: drop, lost: fromN - toN };
    }
  }
  return best;
}

function topLossReasons(facts: DealFacts[], limit = 5) {
  const lost = facts.filter((f) => f.deal.stage === "lost");
  const map = new Map<string, number>();
  for (const f of lost) {
    const reason = (f.deal.loss_reason ?? "").trim() || "Não informado";
    map.set(reason, (map.get(reason) ?? 0) + 1);
  }
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([reason, count]) => ({ reason, count, pct: pct(count, lost.length) }));
}

const DAY_MS = 86_400_000;

/** Average days spent in each stage (completed visits use exited_at; open visits use now). */
function avgDaysPerStage(facts: DealFacts[], now: Date): Record<string, number> {
  const sums = new Map<string, { total: number; n: number }>();
  for (const f of facts) {
    for (const h of f.history) {
      const end = h.exited_at ? new Date(h.exited_at).getTime() : now.getTime();
      const days = Math.max(0, (end - new Date(h.entered_at).getTime()) / DAY_MS);
      const s = sums.get(h.to_stage) ?? { total: 0, n: 0 };
      s.total += days;
      s.n += 1;
      sums.set(h.to_stage, s);
    }
  }
  const out: Record<string, number> = {};
  for (const [stage, s] of sums) out[stage] = round1(s.total / s.n);
  return out;
}

function inRange(iso: string, from?: string | null, to?: string | null): boolean {
  const t = new Date(iso).getTime();
  if (from && t < new Date(from).getTime()) return false;
  if (to) {
    const end = new Date(to);
    // Date-only "to" is inclusive of the whole day.
    const endMs = /^\d{4}-\d{2}-\d{2}$/.test(to) ? end.getTime() + DAY_MS - 1 : end.getTime();
    if (t > endMs) return false;
  }
  return true;
}

export interface AnalyticsResult {
  filters: AnalyticsFilters;
  generatedAt: string;
  overall: FunnelView & { targets: TargetProgress[] };
  byRegion: {
    region: string;
    counts: FunnelCounts;
    conversionPct: FunnelConversions;
    byUf: { state_uf: string; counts: FunnelCounts; conversionPct: FunnelConversions }[];
  }[];
  byRepresentative: {
    ownerUserId: string | null;
    name: string;
    role: string | null;
    region: string | null;
    counts: FunnelCounts;
    conversionPct: FunnelConversions;
    avgDaysPerStage: Record<string, number>;
    topLossReasons: { reason: string; count: number; pct: number | null }[];
    biggestDrop: ReturnType<typeof biggestDrop>;
  }[];
  bottlenecks: {
    biggestDrop: ReturnType<typeof biggestDrop>;
    byRegion: { region: string; biggestDrop: ReturnType<typeof biggestDrop> }[];
    byRepresentative: { ownerUserId: string | null; name: string; biggestDrop: ReturnType<typeof biggestDrop> }[];
    staleDeals: { thresholdDays: number; count: number; deals: { dealId: string; accountName: string | null; stage: string; ownerUserId: string | null; daysInStage: number }[] };
    slowestStage: { stage: string; avgDays: number } | null;
    topLossReasons: { reason: string; count: number; pct: number | null }[];
    suggestions: string[];
  };
}

export function computeAnalytics(
  data: { accounts: CrmAccount[]; deals: CrmDeal[]; history: CrmStageHistory[]; users: CrmUser[] },
  filters: AnalyticsFilters = {},
  now: Date = new Date(),
  staleDays = 7,
): AnalyticsResult {
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  let deals = data.deals.filter((d) => inRange(d.created_at, filters.from, filters.to));
  deals = deals.filter((d) => {
    const a = accounts.get(d.account_id);
    if (filters.channel && a?.channel !== filters.channel) return false;
    if (filters.region && (a?.region ?? "Sem região") !== filters.region) return false;
    if (filters.ownerUserId && (d.owner_user_id ?? a?.owner_user_id) !== filters.ownerUserId) return false;
    return true;
  });
  const facts = buildFacts(deals, accounts, data.history);
  const users = new Map(data.users.map((u) => [u.id, u]));

  const overallView = view(facts);
  const c = overallView.counts;
  const targets: TargetProgress[] = GTM_TARGETS.map((key) => {
    const t = TARGETS[key];
    const progressPct: TargetProgress["progressPct"] = {
      mapped: pct(c.mapped, t.mapped) ?? 0,
      qualified: pct(c.qualified, t.qualified) ?? 0,
    };
    if (t.pilots) progressPct.pilots = pct(c.pilots, t.pilots[0]) ?? 0;
    if (t.paying_customers) progressPct.paying_customers = pct(c.paying_customers, t.paying_customers[0]) ?? 0;
    return { key, targets: t, progressPct };
  });

  // By region
  const regionOrder = ["Sudeste", "Sul", "Nordeste", "Centro-Oeste", "Norte", "Sem região"];
  const regionGroups = new Map<string, DealFacts[]>();
  for (const f of facts) {
    const r = f.account?.region ?? "Sem região";
    regionGroups.set(r, [...(regionGroups.get(r) ?? []), f]);
  }
  const byRegion = [...regionGroups.entries()]
    .sort((a, b) => regionOrder.indexOf(a[0]) - regionOrder.indexOf(b[0]))
    .map(([region, list]) => {
      const ufGroups = new Map<string, DealFacts[]>();
      for (const f of list) {
        const uf = f.account?.state_uf ?? "—";
        ufGroups.set(uf, [...(ufGroups.get(uf) ?? []), f]);
      }
      return {
        region,
        ...view(list),
        byUf: [...ufGroups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([state_uf, l]) => ({ state_uf, ...view(l) })),
      };
    });

  // By representative
  const ownerGroups = new Map<string, DealFacts[]>();
  for (const f of facts) {
    const owner = f.deal.owner_user_id ?? f.account?.owner_user_id ?? "";
    ownerGroups.set(owner, [...(ownerGroups.get(owner) ?? []), f]);
  }
  const byRepresentative = [...ownerGroups.entries()]
    .map(([owner, list]) => {
      const u = owner ? users.get(owner) : undefined;
      const v = view(list);
      return {
        ownerUserId: owner || null,
        name: u?.name ?? (owner ? "Usuário removido" : "Sem responsável"),
        role: u?.role ?? null,
        region: u?.region ?? null,
        counts: v.counts,
        conversionPct: v.conversionPct,
        avgDaysPerStage: avgDaysPerStage(list, now),
        topLossReasons: topLossReasons(list),
        biggestDrop: biggestDrop(v.counts),
      };
    })
    .sort((a, b) => b.counts.paying_customers - a.counts.paying_customers || b.counts.mapped - a.counts.mapped);

  // Bottlenecks
  const stale = facts
    .filter((f) => f.deal.stage !== "won" && f.deal.stage !== "lost")
    .map((f) => ({
      dealId: f.deal.id,
      accountName: f.account?.name ?? null,
      stage: f.deal.stage,
      ownerUserId: f.deal.owner_user_id ?? f.account?.owner_user_id ?? null,
      daysInStage: round1((now.getTime() - new Date(f.deal.stage_entered_at).getTime()) / DAY_MS),
    }))
    .filter((d) => d.daysInStage > staleDays)
    .sort((a, b) => b.daysInStage - a.daysInStage);

  const avgAll = avgDaysPerStage(facts, now);
  let slowest: { stage: string; avgDays: number } | null = null;
  for (const [stage, avgDays] of Object.entries(avgAll)) {
    if (stage === "won" || stage === "lost") continue;
    if (!slowest || avgDays > slowest.avgDays) slowest = { stage, avgDays };
  }

  const drop = biggestDrop(c);
  const losses = topLossReasons(facts);
  const suggestions: string[] = [];
  if (drop && drop.dropPct > 0) {
    suggestions.push(`Maior queda do funil: ${drop.fromLabel} → ${drop.toLabel} (-${drop.dropPct}%). Revisar abordagem e follow-up nessa passagem.`);
  }
  if (stale.length > 0) {
    suggestions.push(`${stale.length} deal(s) parado(s) há mais de ${staleDays} dias: priorizar follow-up na revisão semanal.`);
  }
  if (slowest && slowest.avgDays > staleDays) {
    suggestions.push(`Etapa mais lenta: ${slowest.stage} (média de ${slowest.avgDays} dias). Definir SLA e cadência de follow-up.`);
  }
  if (losses[0]) {
    suggestions.push(`Principal motivo de perda: "${losses[0].reason}" (${losses[0].count} deal(s)). Preparar objeção/material específico.`);
  }
  for (const r of byRegion) {
    const d = biggestDrop(r.counts);
    if (d && drop && d.from === drop.from && d.dropPct >= drop.dropPct + 15) {
      suggestions.push(`Região ${r.region} tem queda acima da média em ${d.fromLabel} → ${d.toLabel} (-${d.dropPct}%).`);
    }
  }
  if (suggestions.length === 0) suggestions.push("Sem gargalos relevantes no período selecionado.");

  return {
    filters,
    generatedAt: now.toISOString(),
    overall: { ...overallView, targets },
    byRegion,
    byRepresentative,
    bottlenecks: {
      biggestDrop: drop,
      byRegion: byRegion.map((r) => ({ region: r.region, biggestDrop: biggestDrop(r.counts) })),
      byRepresentative: byRepresentative.map((r) => ({ ownerUserId: r.ownerUserId, name: r.name, biggestDrop: r.biggestDrop })),
      staleDeals: { thresholdDays: staleDays, count: stale.length, deals: stale.slice(0, 50) },
      slowestStage: slowest,
      topLossReasons: losses,
      suggestions,
    },
  };
}
