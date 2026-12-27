import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { timingSafeEqualString } from "../crypto.js";
import { CrmError } from "../errors.js";
import type { CrmService } from "../service.js";
import type { Actor } from "../types.js";

export interface McpDeps { service: CrmService; apiKey: string | null }

interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodTypeAny;
  jsonSchema: Record<string, unknown>;
  run: (args: unknown, service: CrmService) => Promise<unknown>;
}

const AGENT: Actor = { type: "agent", userId: null };

const platform = z.enum(["shopify", "nuvemshop", "vtex", "other"]);
const channel = z.enum(["direct", "representative", "agency"]);

async function resolveOwner(service: CrmService, ownerEmail?: string | null, ownerUserId?: string | null) {
  if (ownerUserId) {
    const u = await service.repo.findUserById(ownerUserId);
    if (!u) throw new CrmError(400, "BAD_REQUEST", "ownerUserId not found");
    return u;
  }
  if (ownerEmail) {
    const u = await service.repo.findUserByEmail(ownerEmail);
    if (!u) throw new CrmError(400, "BAD_REQUEST", "ownerEmail not found");
    return u;
  }
  return null;
}

async function resolveDeal(service: CrmService, dealId?: string | null, accountId?: string | null, domain?: string | null) {
  if (dealId) {
    const d = await service.repo.getDeal(dealId);
    if (!d) throw new CrmError(404, "NOT_FOUND", "Deal not found");
    return d;
  }
  let accId = accountId ?? null;
  if (!accId && domain) {
    const { normalizeDomain } = await import("../domain/normalize.js");
    const acc = (await service.repo.findAccountsByDomainOrCnpj(normalizeDomain(domain), null))[0];
    accId = acc?.id ?? null;
  }
  if (!accId) throw new CrmError(404, "NOT_FOUND", "Deal or account not found");
  const deals = await service.repo.listDeals({ accountId: accId });
  const open = deals.find((d) => d.stage !== "won" && d.stage !== "lost") ?? deals[0];
  if (!open) throw new CrmError(404, "NOT_FOUND", "No deal for this account");
  return open;
}

const dealRef = { dealId: z.string().uuid().optional(), accountId: z.string().uuid().optional(), domain: z.string().optional() };
const dealRefSchema = {
  dealId: { type: "string", description: "Deal id" },
  accountId: { type: "string", description: "Account id (uses its open deal)" },
  domain: { type: "string", description: "Store domain (uses its open deal)" },
};

export const TOOLS: ToolDef[] = [
  {
    name: "upsert_lead",
    description: "Cria ou atualiza um lojista (conta) e seu deal no CRM. Bloqueia (PORTFOLIO_PROTECTED) se o domínio/CNPJ estiver na carteira protegida de outro representante, e sinaliza opt-out.",
    schema: z.object({
      name: z.string().optional(), domain: z.string().optional(), website: z.string().optional(), cnpj: z.string().optional(),
      platform: platform.optional(), decisionMakerName: z.string().optional(), decisionMakerEmail: z.string().optional(),
      decisionMakerPhone: z.string().optional(), city: z.string().optional(), stateUf: z.string().optional(),
      channel: channel.optional(), ownerUserId: z.string().uuid().optional(), ownerEmail: z.string().optional(),
    }),
    jsonSchema: {
      type: "object",
      properties: {
        name: { type: "string" }, domain: { type: "string", description: "Domínio da loja (ex.: loja.com.br)" },
        website: { type: "string" }, cnpj: { type: "string" }, platform: { type: "string", enum: platform.options },
        decisionMakerName: { type: "string" }, decisionMakerEmail: { type: "string" }, decisionMakerPhone: { type: "string" },
        city: { type: "string" }, stateUf: { type: "string", description: "UF com 2 letras, ex.: SP" },
        channel: { type: "string", enum: channel.options }, ownerUserId: { type: "string" },
        ownerEmail: { type: "string", description: "E-mail do representante/sócio dono da conta" },
      },
    },
    run: async (args, service) => {
      const a = args as Record<string, string | undefined>;
      const owner = await resolveOwner(service, a.ownerEmail, a.ownerUserId);
      const r = await service.upsertLead({ ...a, ownerUserId: owner?.id ?? null } as never, AGENT, owner);
      const opt = await service.checkOptOut(r.account);
      return { account: r.account, deal: r.deal, created: r.created, optedOut: opt.optedOut };
    },
  },
  {
    name: "save_diagnosis_and_roi",
    description: "Salva o diagnóstico preliminar e a simulação de ROI (fórmula do deck comercial) no deal; avança para diagnosis_roi quando aplicável.",
    schema: z.object({
      ...dealRef,
      preliminaryDiagnosis: z.string().optional(),
      roi: z.object({
        monthlyRevenueBrl: z.number().optional(), monthlyOrders: z.number(), avgTicketBrl: z.number().optional(),
        contributionMarginPct: z.number(), returnRatePct: z.number(), sizeReturnSharePct: z.number(),
        additionalSalesLiftPct: z.number().optional(), reverseLogisticsCostBrl: z.number().optional(),
        sizeReturnReductionPct: z.number().optional(), monthlySubscriptionBrl: z.number().default(550),
      }),
    }),
    jsonSchema: {
      type: "object",
      properties: {
        ...dealRefSchema,
        preliminaryDiagnosis: { type: "string" },
        roi: {
          type: "object",
          properties: {
            monthlyRevenueBrl: { type: "number" }, monthlyOrders: { type: "number" }, avgTicketBrl: { type: "number" },
            contributionMarginPct: { type: "number", description: "0-1 ou 0-100" }, returnRatePct: { type: "number" },
            sizeReturnSharePct: { type: "number" }, additionalSalesLiftPct: { type: "number", description: "padrão 7%" },
            reverseLogisticsCostBrl: { type: "number", description: "padrão R$ 45" },
            sizeReturnReductionPct: { type: "number", description: "padrão 30%" }, monthlySubscriptionBrl: { type: "number", description: "padrão R$ 550" },
          },
          required: ["monthlyOrders", "contributionMarginPct", "returnRatePct", "sizeReturnSharePct"],
        },
      },
      required: ["roi"],
    },
    run: async (args, service) => {
      const a = args as { dealId?: string; accountId?: string; domain?: string; preliminaryDiagnosis?: string; roi: Parameters<CrmService["saveRoi"]>[1] };
      const deal = await resolveDeal(service, a.dealId, a.accountId, a.domain);
      return service.saveRoi(deal, a.roi, a.preliminaryDiagnosis, AGENT);
    },
  },
  {
    name: "queue_outreach_for_review",
    description: "Coloca uma abordagem (e-mail ou WhatsApp) na fila de revisão humana. Bloqueia (OPTED_OUT) contatos descadastrados e respeita proteção de carteira.",
    schema: z.object({
      ...dealRef, channel: z.enum(["email", "whatsapp"]), recipient: z.string().optional(), subject: z.string().optional(),
      messageBody: z.string().min(1), templateName: z.string().optional(), agentOwnerUserId: z.string().uuid().optional(),
    }),
    jsonSchema: {
      type: "object",
      properties: {
        ...dealRefSchema, channel: { type: "string", enum: ["email", "whatsapp"] }, recipient: { type: "string" },
        subject: { type: "string" }, messageBody: { type: "string" }, templateName: { type: "string", description: "Template aprovado pela Meta (WhatsApp)" },
        agentOwnerUserId: { type: "string", description: "Representante em nome de quem o agente atua (checagem de carteira)" },
      },
      required: ["channel", "messageBody"],
    },
    run: async (args, service) => {
      const a = args as { dealId?: string; accountId?: string; domain?: string; channel: "email" | "whatsapp"; recipient?: string; subject?: string; messageBody: string; templateName?: string; agentOwnerUserId?: string };
      const deal = await resolveDeal(service, a.dealId, a.accountId, a.domain);
      const account = await service.repo.getAccount(deal.account_id);
      if (a.agentOwnerUserId && account?.owner_user_id && account.owner_user_id !== a.agentOwnerUserId
        && account.protected_until && new Date(account.protected_until).getTime() > service.now().getTime()) {
        throw new CrmError(409, "PORTFOLIO_PROTECTED", "Este lojista está na carteira protegida de outro responsável.", { protectedUntil: account.protected_until });
      }
      const item = await service.queueOutreach({
        accountId: deal.account_id, dealId: deal.id, channel: a.channel, recipient: a.recipient, subject: a.subject,
        messageBody: a.messageBody, templateName: a.templateName,
      }, AGENT);
      return { item };
    },
  },
  {
    name: "get_available_slots",
    description: "Consulta horários livres (freeBusy) no Google Calendar do responsável pelo deal/conta, dentro do horário comercial configurado.",
    schema: z.object({ ...dealRef, ownerUserId: z.string().uuid().optional(), from: z.string().optional(), to: z.string().optional(), limit: z.number().int().min(1).max(100).optional() }),
    jsonSchema: {
      type: "object",
      properties: { ...dealRefSchema, ownerUserId: { type: "string" }, from: { type: "string", format: "date-time" }, to: { type: "string", format: "date-time" }, limit: { type: "integer" } },
    },
    run: async (args, service) => {
      const a = args as { dealId?: string; accountId?: string; domain?: string; ownerUserId?: string; from?: string; to?: string; limit?: number };
      let ownerId = a.ownerUserId ?? null;
      let dealId: string | null = null;
      if (!ownerId) {
        const deal = await resolveDeal(service, a.dealId, a.accountId, a.domain);
        dealId = deal.id;
        const account = await service.repo.getAccount(deal.account_id);
        if (account) await service.assertNotOptedOut(account);
        ownerId = deal.owner_user_id ?? account?.owner_user_id ?? null;
      }
      if (!ownerId) throw new CrmError(409, "NO_OWNER", "Nenhum responsável definido para consultar a agenda");
      return { dealId, ...(await service.availableSlots(ownerId, a.from, a.to, a.limit ?? 20)) };
    },
  },
  {
    name: "book_meeting_and_handoff",
    description: "Cria o evento no Google Calendar do responsável com link do Google Meet, convida o lojista, salva google_event_id + meet_url e move o deal para meeting_booked.",
    schema: z.object({ ...dealRef, start: z.string(), end: z.string().optional(), attendeeEmail: z.string().optional(), notes: z.string().optional() }),
    jsonSchema: {
      type: "object",
      properties: { ...dealRefSchema, start: { type: "string", format: "date-time" }, end: { type: "string", format: "date-time" }, attendeeEmail: { type: "string" }, notes: { type: "string" } },
      required: ["start"],
    },
    run: async (args, service) => {
      const a = args as { dealId?: string; accountId?: string; domain?: string; start: string; end?: string; attendeeEmail?: string; notes?: string };
      const deal = await resolveDeal(service, a.dealId, a.accountId, a.domain);
      return service.bookMeeting(deal, { start: a.start, end: a.end, attendeeEmail: a.attendeeEmail, notes: a.notes }, AGENT);
    },
  },
  {
    name: "log_interaction",
    description: "Registra uma interação (e-mail, WhatsApp, ligação, reunião ou nota) na timeline do lojista/deal.",
    schema: z.object({
      ...dealRef, channel: z.enum(["email", "whatsapp", "call", "meeting", "note"]),
      direction: z.enum(["inbound", "outbound", "internal"]).default("outbound"), subject: z.string().optional(), content: z.string().min(1),
      metadata: z.record(z.unknown()).optional(),
    }),
    jsonSchema: {
      type: "object",
      properties: {
        ...dealRefSchema, channel: { type: "string", enum: ["email", "whatsapp", "call", "meeting", "note"] },
        direction: { type: "string", enum: ["inbound", "outbound", "internal"] }, subject: { type: "string" }, content: { type: "string" },
        metadata: { type: "object" },
      },
      required: ["channel", "content"],
    },
    run: async (args, service) => {
      const a = args as { dealId?: string; accountId?: string; domain?: string; channel: "email" | "whatsapp" | "call" | "meeting" | "note"; direction: "inbound" | "outbound" | "internal"; subject?: string; content: string; metadata?: Record<string, unknown> };
      const deal = await resolveDeal(service, a.dealId, a.accountId, a.domain);
      const interaction = await service.repo.insertInteraction({
        account_id: deal.account_id, deal_id: deal.id, author_type: "agent", channel: a.channel, direction: a.direction ?? "outbound",
        subject: a.subject ?? null, content: a.content, metadata: a.metadata ?? {},
      });
      // Inbound "SAIR"/"PARAR" requests are honored automatically.
      if (a.direction === "inbound" && /^\s*(sair|parar|stop|descadastrar|unsubscribe|remover)\b/i.test(a.content)) {
        const account = await service.repo.getAccount(deal.account_id);
        await service.registerOptOut({ accountId: deal.account_id, domain: account?.domain ?? null, reason: "Pedido do lojista", source: a.channel }, AGENT);
        return { interaction, optOutRegistered: true };
      }
      return { interaction, optOutRegistered: false };
    },
  },
  {
    name: "register_opt_out",
    description: "Registra descadastramento (opt-out) por conta, domínio, e-mail ou telefone; marca a conta e cancela abordagens pendentes.",
    schema: z.object({
      accountId: z.string().uuid().optional(), domain: z.string().optional(), email: z.string().optional(), phone: z.string().optional(),
      reason: z.string().optional(), source: z.string().optional(),
    }),
    jsonSchema: {
      type: "object",
      properties: {
        accountId: { type: "string" }, domain: { type: "string" }, email: { type: "string" }, phone: { type: "string" },
        reason: { type: "string" }, source: { type: "string" },
      },
    },
    run: async (args, service) => {
      const a = args as { accountId?: string; domain?: string; email?: string; phone?: string; reason?: string; source?: string };
      return service.registerOptOut({ ...a, source: a.source ?? "agent" }, AGENT);
    },
  },
];

export function isMcpAuthorized(req: IncomingMessage, apiKey: string | null): boolean {
  if (!apiKey) return false;
  const header = req.headers.authorization;
  const bearer = typeof header === "string" ? /^Bearer\s+(.+)$/i.exec(header.trim())?.[1]?.trim() : undefined;
  const xkey = req.headers["x-api-key"];
  const provided = bearer ?? (typeof xkey === "string" ? xkey.trim() : undefined);
  if (!provided) return false;
  return timingSafeEqualString(provided, apiKey);
}

function rpcError(id: unknown, code: number, message: string, data?: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

export async function handleRpc(message: unknown, service: CrmService): Promise<unknown | null> {
  if (!message || typeof message !== "object" || Array.isArray(message)) return rpcError(null, -32600, "Invalid Request");
  const m = message as { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
  const isNotification = m.id === undefined || m.id === null;
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return rpcError(m.id, -32600, "Invalid Request");

  switch (m.method) {
    case "initialize":
      return {
        jsonrpc: "2.0", id: m.id,
        result: {
          protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "2025-03-26",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "omafit-crm-mcp", version: "0.1.0" },
        },
      };
    case "ping":
      return { jsonrpc: "2.0", id: m.id, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0", id: m.id,
        result: { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.jsonSchema })) },
      };
    case "tools/call": {
      const name = m.params?.name;
      const tool = TOOLS.find((t) => t.name === name);
      if (!tool) return rpcError(m.id, -32602, `Unknown tool: ${String(name)}`);
      const parsed = tool.schema.safeParse(m.params?.arguments ?? {});
      if (!parsed.success) {
        return {
          jsonrpc: "2.0", id: m.id,
          result: { isError: true, content: [{ type: "text", text: JSON.stringify({ ok: false, error: { code: "VALIDATION_ERROR", issues: parsed.error.issues } }) }] },
        };
      }
      try {
        const data = await tool.run(parsed.data, service);
        const payload = { ok: true, ...(data as Record<string, unknown>) };
        return { jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload } };
      } catch (e) {
        const err = e instanceof CrmError ? e.toJSON().error : { code: "INTERNAL_ERROR", message: e instanceof Error ? e.message : "error" };
        const payload = { ok: false, error: err };
        return { jsonrpc: "2.0", id: m.id, result: { isError: true, content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload } };
      }
    }
    default:
      if (isNotification || m.method.startsWith("notifications/")) return null;
      return rpcError(m.id, -32601, "Method not found");
  }
}

export async function handleMcpHttp(req: IncomingMessage, res: ServerResponse, body: unknown, deps: McpDeps): Promise<void> {
  const json = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
    res.end(JSON.stringify(payload));
  };
  if (req.method !== "POST") {
    return json(405, rpcError(null, -32000, "Method not allowed; use POST for stateless Streamable HTTP MCP"), { allow: "POST, OPTIONS" });
  }
  if (!isMcpAuthorized(req, deps.apiKey)) {
    return json(401, rpcError(null, -32001, "Unauthorized"), { "www-authenticate": "Bearer" });
  }
  if (Array.isArray(body)) {
    const out = [];
    for (const item of body) {
      const r = await handleRpc(item, deps.service);
      if (r) out.push(r);
    }
    if (out.length === 0) { res.writeHead(202); res.end(); return; }
    return json(200, out);
  }
  const result = await handleRpc(body, deps.service);
  if (result === null) { res.writeHead(202); res.end(); return; }
  return json(200, result);
}
