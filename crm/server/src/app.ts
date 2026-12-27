import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import path from "node:path";
import { authenticateCrmUser, requireAdmin, type TokenVerifier } from "./auth.js";
import type { CrmConfig } from "./config.js";
import { badRequest, CrmError, notFound } from "./errors.js";
import { handleMcpHttp } from "./mcp/handler.js";
import type { CrmService } from "./service.js";
import { SLIDE9_TARGETS } from "./domain/analytics.js";
import { DEAL_STAGES, type CrmUser, type DealStage } from "./types.js";

const ANALYTICS_PERIODS = ["7d", "30d", "60d", "90d", "all"] as const;

export interface AppDeps {
  service: CrmService;
  config: CrmConfig;
  verifyToken: TokenVerifier;
}

const MAX_BODY = 512 * 1024;

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const b = chunk as Buffer;
    total += b.length;
    if (total > MAX_BODY) throw new CrmError(413, "PAYLOAD_TOO_LARGE", "Request body too large");
    chunks.push(b);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw badRequest("Invalid JSON body");
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

type Body = Record<string, unknown>;
const obj = (b: unknown): Body => (b && typeof b === "object" && !Array.isArray(b) ? (b as Body) : {});
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".map": "application/json", ".webp": "image/webp",
};

function resolveWebDist(config: CrmConfig): string | null {
  const candidates = [
    config.webDist,
    path.resolve(process.cwd(), "web", "dist"),
    path.resolve(process.cwd(), "..", "web", "dist"),
  ].filter((p): p is string => !!p);
  for (const c of candidates) {
    if (existsSync(path.join(c, "index.html"))) return c;
  }
  return null;
}

function serveStatic(res: ServerResponse, dist: string, pathname: string): boolean {
  const safe = path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = path.join(dist, safe);
  if (!file.startsWith(dist)) return false;
  if (!existsSync(file) || !statSync(file).isFile()) {
    if (path.extname(safe)) return false;
    file = path.join(dist, "index.html");
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
  return true;
}

export function createApp(deps: AppDeps): RequestListener {
  const { service, config } = deps;
  const repo = service.repo;

  const auth = (req: IncomingMessage) => authenticateCrmUser(req.headers.authorization, deps.verifyToken, repo);

  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const method = req.method ?? "GET";
    const q = url.searchParams;

    const origin = req.headers.origin;
    if (origin && config.corsOrigins.includes(origin)) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "origin");
      res.setHeader("access-control-allow-headers", "authorization, content-type, x-api-key, mcp-session-id, mcp-protocol-version");
      res.setHeader("access-control-allow-methods", "GET, POST, PATCH, DELETE, OPTIONS");
    }
    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (pathname === "/health" && method === "GET") return sendJson(res, 200, { ok: true, service: "omafit-crm" });

      if (pathname === "/api/mcp") {
        const body = method === "POST" ? await readBody(req) : undefined;
        return await handleMcpHttp(req, res, body, { service, apiKey: config.mcpApiKey });
      }

      if (pathname.startsWith("/api/")) {
        // Google redirects the browser here without our bearer token; identity comes from signed state.
        if (pathname === "/api/calendar/google/callback" && method === "GET") {
          try {
            await service.handleGoogleCallback(q.get("code"), q.get("state"));
            res.writeHead(302, { location: "/perfil?calendar=connected" });
          } catch (e) {
            const code = e instanceof CrmError ? e.code : "OAUTH_FAILED";
            res.writeHead(302, { location: `/perfil?calendar=error&code=${encodeURIComponent(code)}` });
          }
          res.end();
          return;
        }

        const user = await auth(req);
        const result = await routeApi(method, pathname, q, req, user, service);
        if (result) return sendJson(res, result.status, result.body);
        throw notFound("Route not found");
      }

      if (method === "GET" || method === "HEAD") {
        const dist = resolveWebDist(config);
        if (dist && serveStatic(res, dist, pathname)) return;
      }
      throw notFound("Route not found");
    } catch (e) {
      if (e instanceof CrmError) return sendJson(res, e.status, e.toJSON());
      console.error("[crm] unhandled error", e instanceof Error ? e.message : e);
      return sendJson(res, 500, { error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
    }
  };
}

interface RouteResult { status: number; body: unknown }

async function routeApi(
  method: string, pathname: string, q: URLSearchParams, req: IncomingMessage, user: CrmUser, service: CrmService,
): Promise<RouteResult | null> {
  const repo = service.repo;
  const seg = pathname.split("/").filter(Boolean); // ["api", ...]
  const body = async () => obj(await readBody(req));

  // ---- auth
  if (pathname === "/api/auth/me" && method === "GET") {
    return { status: 200, body: { user, calendar: await service.calendarStatus(user.id) } };
  }

  // ---- accounts
  if (seg[1] === "accounts") {
    if (seg.length === 2 && method === "GET") {
      const accounts = await repo.listAccounts({
        ownerUserId: user.role === "admin" ? q.get("ownerUserId") : user.id,
        channel: q.get("channel"), region: q.get("region"), stateUf: q.get("stateUf")?.toUpperCase() ?? null, search: q.get("q"),
      });
      return { status: 200, body: { accounts } };
    }
    if (seg.length === 2 && method === "POST") {
      const b = await body();
      const r = await service.upsertLead({
        name: str(b.name), domain: str(b.domain) ?? str(b.website), cnpj: str(b.cnpj),
        platform: str(b.platform) as never, decisionMakerName: str(b.decisionMakerName), decisionMakerEmail: str(b.decisionMakerEmail),
        decisionMakerPhone: str(b.decisionMakerPhone), city: str(b.city), stateUf: str(b.stateUf), channel: str(b.channel) as never,
        ownerUserId: str(b.ownerUserId), protectedUntil: str(b.protectedUntil),
      }, { type: "human", userId: user.id }, user);
      return { status: r.created ? 201 : 200, body: r };
    }
    const id = seg[2];
    if (id && seg.length === 3 && method === "GET") {
      const account = await service.requireAccount(user, id);
      const [deals, interactions] = await Promise.all([repo.listDeals({ accountId: id }), repo.listInteractions({ accountId: id })]);
      return { status: 200, body: { account, deals, interactions } };
    }
    if (id && seg.length === 3 && method === "PATCH") {
      const account = await service.requireAccount(user, id);
      const b = await body();
      const patch: Record<string, unknown> = {};
      const map: Record<string, string> = {
        name: "name", platform: "platform", decisionMakerName: "decision_maker_name", decisionMakerEmail: "decision_maker_email",
        city: "city", channel: "channel",
      };
      for (const [k, col] of Object.entries(map)) if (k in b) patch[col] = b[k];
      if ("decisionMakerPhone" in b) patch.decision_maker_phone = b.decisionMakerPhone ? b.decisionMakerPhone : null;
      if ("stateUf" in b) patch.state_uf = str(b.stateUf);
      if ("cnpj" in b) patch.cnpj = str(b.cnpj);
      if (user.role === "admin") {
        if ("ownerUserId" in b) patch.owner_user_id = str(b.ownerUserId);
        if ("protectedUntil" in b) patch.protected_until = str(b.protectedUntil);
      }
      const updated = await repo.updateAccount(account.id, patch);
      return { status: 200, body: { account: updated } };
    }
    if (id && seg.length === 4 && seg[3] === "opt-out" && method === "POST") {
      const account = await service.requireAccount(user, id);
      const b = await body();
      const r = await service.registerOptOut({
        accountId: account.id, email: str(b.email), phone: str(b.phone), reason: str(b.reason), source: str(b.source) ?? "crm",
      }, { type: "human", userId: user.id });
      return { status: 200, body: { account: await repo.getAccount(account.id), ...r } };
    }
  }

  // ---- deals
  if (seg[1] === "deals") {
    if (seg.length === 2 && method === "GET") {
      const deals = await repo.listDeals({
        ownerUserId: user.role === "admin" ? q.get("ownerUserId") : user.id,
        stage: q.get("stage"), accountId: q.get("accountId"),
      });
      const accounts = new Map((await repo.listAccounts()).map((a) => [a.id, a]));
      return { status: 200, body: { deals: deals.map((d) => ({ ...d, account: accounts.get(d.account_id) ?? null })) } };
    }
    if (seg.length === 2 && method === "POST") {
      const b = await body();
      const accountId = str(b.accountId);
      if (!accountId) throw badRequest("accountId is required");
      const account = await service.requireAccount(user, accountId);
      const stage = (str(b.stage) ?? "mapped") as DealStage;
      if (!DEAL_STAGES.includes(stage)) throw badRequest("Invalid stage");
      const deal = await repo.insertDeal({
        account_id: account.id,
        owner_user_id: user.role === "admin" ? str(b.ownerUserId) ?? account.owner_user_id : user.id,
        stage,
        estimated_mrr_brl: num(b.estimatedMrrBrl) ?? null,
      }, { type: "human", userId: user.id });
      return { status: 201, body: { deal } };
    }
    const id = seg[2];
    if (!id) return null;
    if (seg.length === 3 && method === "GET") {
      const deal = await service.requireDeal(user, id);
      const [account, history, interactions] = await Promise.all([
        repo.getAccount(deal.account_id), repo.listStageHistory([deal.id]), repo.listInteractions({ dealId: deal.id }),
      ]);
      return { status: 200, body: { deal, account, history, interactions } };
    }
    if (seg.length === 3 && method === "PATCH") {
      const deal = await service.requireDeal(user, id);
      const b = await body();
      const patch: Record<string, unknown> = {};
      if ("estimatedMrrBrl" in b) patch.estimated_mrr_brl = num(b.estimatedMrrBrl) ?? null;
      if ("preliminaryDiagnosis" in b) patch.preliminary_diagnosis = str(b.preliminaryDiagnosis);
      const hasLoss = "lossReason" in b || "loss_reason" in b;
      const hasQualified = "qualifiedBy" in b || "qualified_by" in b;
      const lossReason = "lossReason" in b ? str(b.lossReason) : str(b.loss_reason);
      const qualifiedBy = "qualifiedBy" in b ? str(b.qualifiedBy) : str(b.qualified_by);
      const changesStage = "stage" in b;
      // Stage-related fields go through changeStage when a stage is supplied, so history is written consistently.
      if (!changesStage && hasLoss) patch.loss_reason = lossReason;
      if (!changesStage && hasQualified) patch.qualified_by = qualifiedBy;
      if ("meetingScheduledAt" in b) patch.meeting_scheduled_at = str(b.meetingScheduledAt);
      if (user.role === "admin" && "ownerUserId" in b) patch.owner_user_id = str(b.ownerUserId);
      const actor = { type: "human" as const, userId: user.id };
      let updated = Object.keys(patch).length > 0 ? await repo.updateDeal(deal.id, patch, actor) : deal;
      if (changesStage) {
        const stage = str(b.stage) as DealStage | null;
        if (!stage) throw badRequest("stage is required");
        updated = await service.changeStage(updated, stage, actor, {
          lossReason: hasLoss ? lossReason : undefined, qualifiedBy: (qualifiedBy ?? undefined) as never,
        });
        return { status: 200, body: { deal: updated, history: await repo.listStageHistory([deal.id]) } };
      }
      return { status: 200, body: { deal: updated } };
    }
    const action = seg[3];
    if (seg.length === 4 && action === "stage" && method === "POST") {
      const deal = await service.requireDeal(user, id);
      const b = await body();
      const stage = str(b.stage) as DealStage | null;
      if (!stage) throw badRequest("stage is required");
      const updated = await service.changeStage(deal, stage, { type: "human", userId: user.id }, {
        lossReason: "lossReason" in b ? str(b.lossReason) : undefined, qualifiedBy: str(b.qualifiedBy) as never,
      });
      return { status: 200, body: { deal: updated, history: await repo.listStageHistory([deal.id]) } };
    }
    if (seg.length === 4 && action === "roi" && method === "POST") {
      const deal = await service.requireDeal(user, id);
      const b = await body();
      const input = obj(b.input ?? b);
      const r = await service.saveRoi(deal, {
        monthlyRevenueBrl: num(input.monthlyRevenueBrl) ?? null,
        monthlyOrders: num(input.monthlyOrders) ?? NaN,
        avgTicketBrl: num(input.avgTicketBrl) ?? null,
        contributionMarginPct: num(input.contributionMarginPct) ?? NaN,
        returnRatePct: num(input.returnRatePct) ?? NaN,
        sizeReturnSharePct: num(input.sizeReturnSharePct) ?? NaN,
        additionalSalesLiftPct: num(input.additionalSalesLiftPct) ?? null,
        reverseLogisticsCostBrl: num(input.reverseLogisticsCostBrl) ?? null,
        sizeReturnReductionPct: num(input.sizeReturnReductionPct) ?? null,
        monthlySubscriptionBrl: num(input.monthlySubscriptionBrl) ?? 550,
      }, str(b.preliminaryDiagnosis) ?? str(b.diagnosis), { type: "human", userId: user.id });
      return { status: 200, body: r };
    }
    if (seg.length === 4 && action === "interactions") {
      const deal = await service.requireDeal(user, id);
      if (method === "GET") return { status: 200, body: { interactions: await repo.listInteractions({ dealId: deal.id }) } };
      if (method === "POST") {
        const b = await body();
        const content = str(b.content);
        if (!content?.trim()) throw badRequest("content is required");
        const channel = str(b.channel) ?? "note";
        if (!["email", "whatsapp", "call", "meeting", "note"].includes(channel)) throw badRequest("Invalid channel");
        const direction = str(b.direction) ?? "internal";
        if (!["inbound", "outbound", "internal"].includes(direction)) throw badRequest("Invalid direction");
        const interaction = await repo.insertInteraction({
          account_id: deal.account_id, deal_id: deal.id, author_type: "human", author_user_id: user.id,
          channel: channel as never, direction: direction as never, subject: str(b.subject), content,
          metadata: obj(b.metadata),
        });
        return { status: 201, body: { interaction } };
      }
    }
    if (seg.length === 4 && action === "handoff" && method === "POST") {
      const deal = await service.requireDeal(user, id);
      const b = await body();
      if (str(b.start)) {
        const r = await service.bookMeeting(deal, { start: str(b.start)!, end: str(b.end), attendeeEmail: str(b.attendeeEmail), notes: str(b.note) }, { type: "human", userId: user.id });
        return { status: 200, body: r };
      }
      const ownerUserId = str(b.ownerUserId);
      if (ownerUserId && user.role !== "admin" && ownerUserId !== user.id) throw new CrmError(403, "FORBIDDEN", "Only admins can hand off to another user");
      const updated = ownerUserId ? await repo.updateDeal(deal.id, { owner_user_id: ownerUserId }, { type: "human", userId: user.id }) : deal;
      await repo.insertInteraction({
        account_id: deal.account_id, deal_id: deal.id, author_type: "human", author_user_id: user.id, channel: "note",
        direction: "internal", subject: "Handoff", content: str(b.note) ?? "Handoff registrado", metadata: { handoffTo: ownerUserId },
      });
      return { status: 200, body: { deal: updated } };
    }
  }

  // ---- outreach queue (admin only)
  if (seg[1] === "outreach-queue") {
    requireAdmin(user);
    if (seg.length === 2 && method === "GET") {
      const items = await repo.listOutreach(q.get("status"));
      const accounts = new Map((await repo.listAccounts()).map((a) => [a.id, a]));
      return { status: 200, body: { items: items.map((i) => ({ ...i, account: accounts.get(i.account_id) ?? null })) } };
    }
    if (seg.length === 2 && method === "POST") {
      const b = await body();
      const item = await service.queueOutreach({
        accountId: str(b.accountId), dealId: str(b.dealId), channel: (str(b.channel) ?? "email") as never,
        recipient: str(b.recipient), subject: str(b.subject), messageBody: str(b.messageBody) ?? "", templateName: str(b.templateName),
      }, { type: "human", userId: user.id });
      return { status: 201, body: { item } };
    }
    const id = seg[2];
    if (id && seg[3] === "approve" && method === "POST") {
      const b = await body();
      const r = await service.approveOutreach(id, user, { subject: "subject" in b ? str(b.subject) : undefined, messageBody: str(b.messageBody) });
      return { status: 200, body: r };
    }
    if (id && seg[3] === "reject" && method === "POST") {
      const b = await body();
      return { status: 200, body: { item: await service.rejectOutreach(id, user, str(b.reason)) } };
    }
  }

  // ---- analytics (admin only)
  if (pathname === "/api/analytics" && method === "GET") {
    requireAdmin(user);
    let from = q.get("from");
    const period = q.get("period");
    if (period && !(ANALYTICS_PERIODS as readonly string[]).includes(period)) {
      throw badRequest(`period must be one of ${ANALYTICS_PERIODS.join(", ")}`);
    }
    if (!from && period && period !== "all") {
      const days = Number(period.slice(0, -1));
      from = new Date(service.now().getTime() - days * 86_400_000).toISOString();
    }
    const r = await service.analytics({
      from, to: q.get("to"), channel: q.get("channel"), region: q.get("region"),
      ownerUserId: q.get("ownerUserId") ?? q.get("owner_id"),
    });
    // Michael's locked contract keys alongside the existing camelCase keys.
    return {
      status: 200,
      body: {
        ...r,
        period: period ?? null,
        overview: r.overall,
        by_region: r.byRegion,
        by_representative: r.byRepresentative,
        targets: SLIDE9_TARGETS,
      },
    };
  }

  // ---- team (admin only)
  if (seg[1] === "team") {
    requireAdmin(user);
    if (seg.length === 2 && method === "GET") return { status: 200, body: { users: await repo.listUsers() } };
    if (seg.length === 2 && method === "POST") {
      const b = await body();
      const email = str(b.email)?.trim().toLowerCase();
      const name = str(b.name)?.trim();
      const role = str(b.role);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest("Valid email is required");
      if (!name) throw badRequest("name is required");
      if (!role || !["admin", "representative", "agency"].includes(role)) throw badRequest("role must be admin, representative or agency");
      if (await repo.findUserByEmail(email)) throw new CrmError(409, "DUPLICATE_USER", "A CRM user with this e-mail already exists");
      const created = await repo.insertUser({ email, name, role: role as CrmUser["role"], region: str(b.region), invited_by: user.id });
      return { status: 201, body: { user: created } };
    }
    const id = seg[2] ?? (method === "PATCH" ? str(obj(await readBody(req)).id) : null);
    if (method === "PATCH" && (id || seg.length === 2)) {
      const b = await body();
      const targetId = id ?? str(b.id);
      if (!targetId) throw badRequest("User id is required");
      const target = await repo.findUserById(targetId);
      if (!target) throw notFound("User not found");
      const patch: Partial<CrmUser> = {};
      if ("active" in b) patch.active = Boolean(b.active);
      if ("name" in b && str(b.name)) patch.name = str(b.name)!;
      if ("region" in b) patch.region = str(b.region);
      if ("role" in b) {
        const role = str(b.role);
        if (!role || !["admin", "representative", "agency"].includes(role)) throw badRequest("Invalid role");
        patch.role = role as CrmUser["role"];
      }
      if (target.id === user.id && patch.active === false) throw badRequest("You cannot deactivate yourself");
      return { status: 200, body: { user: await repo.updateUser(target.id, patch) } };
    }
  }

  // ---- calendar
  if (seg[1] === "calendar") {
    if (pathname === "/api/calendar/google/connect" && method === "GET") {
      return { status: 200, body: { url: service.connectUrl(user) } };
    }
    if (pathname === "/api/calendar/google/status" && method === "GET") {
      return { status: 200, body: await service.calendarStatus(user.id) };
    }
    if ((pathname === "/api/calendar/google/slots" || pathname === "/api/calendar/slots") && method === "GET") {
      let ownerId = user.id;
      const requested = q.get("ownerUserId") ?? q.get("owner_id");
      if (requested && requested !== user.id) {
        if (user.role !== "admin") throw new CrmError(403, "FORBIDDEN", "Only admins can view another user's slots");
        ownerId = requested;
      }
      const limit = num(q.get("limit")) ?? 20;
      return { status: 200, body: await service.availableSlots(ownerId, q.get("from"), q.get("to"), limit) };
    }
    if ((pathname === "/api/calendar/business-hours" || pathname === "/api/calendar/working-hours") && method === "PATCH") {
      const b = await body();
      const nested = b.workingHours ?? b.working_hours ?? b.businessHours ?? b.business_hours;
      const src = nested && typeof nested === "object" && !Array.isArray(nested) ? obj(nested) : b;
      const input: Record<string, unknown> = {};
      for (const k of ["timezone", "days", "start", "end", "slotMinutes"]) if (k in src) input[k] = src[k];
      if ("slot_minutes" in src && !("slotMinutes" in input)) input.slotMinutes = src.slot_minutes;
      const hours = await service.updateBusinessHours(user, input);
      return { status: 200, body: { businessHours: hours, workingHours: hours } };
    }
    if (pathname === "/api/calendar/google" && method === "DELETE") {
      return { status: 200, body: await service.disconnectCalendar(user) };
    }
  }


  // ---- mapping batches
  if (seg[1] === "mapping" && seg[2] === "batches") {
    if (seg.length === 3 && method === "GET") {
      const ownerFilter = q.get("ownerUserId") ?? q.get("ownerId") ?? q.get("owner_id");
      return { status: 200, body: await service.listMappingBatches(user, ownerFilter) };
    }
    if (seg.length === 3 && method === "POST") {
      const b = await body();
      const text = str(b.text) ?? str(b.rawText) ?? str(b.input) ?? str(b.csv);
      const items = Array.isArray(b.items) ? b.items : null;
      const ownerUserId = str(b.ownerUserId) ?? str(b.ownerId) ?? str(b.owner_id);
      const result = await service.createMappingBatch({
        name: str(b.name),
        region: str(b.region),
        notes: str(b.notes),
        ownerUserId,
        autoQueueOutreach: Boolean(b.autoQueueOutreach ?? b.auto_queue_outreach),
        text,
        items: items as never,
      }, user);
      return { status: 201, body: result };
    }
    const batchId = seg[3];
    if (batchId && seg.length === 4 && method === "GET") {
      return { status: 200, body: await service.getMappingBatch(user, batchId) };
    }
  }

  // ---- partner-to-agent chat (admin / sócios only)
  if (seg[1] === "agent-chat" && seg[2] === "messages") {
    requireAdmin(user);
    if (seg.length === 3 && method === "GET") {
      const agentKey = q.get("agentKey") ?? q.get("agent_key");
      return { status: 200, body: await service.listAgentChatMessages(user, agentKey) };
    }
    if (seg.length === 3 && method === "POST") {
      const b = await body();
      const result = await service.createPartnerAgentMessage(user, {
        agentKey: b.agentKey ?? b.agent_key,
        body: b.body,
        isPinned: b.isPinned ?? b.is_pinned,
        replyToId: str(b.replyToId) ?? str(b.reply_to_id),
      });
      return { status: 201, body: result };
    }
    const msgId = seg[3];
    if (msgId && seg.length === 4 && method === "PATCH") {
      const b = await body();
      const isPinned = "isPinned" in b ? b.isPinned : b.is_pinned;
      return { status: 200, body: await service.updateAgentChatMessage(user, msgId, { isPinned }) };
    }
  }

  return null;
}
