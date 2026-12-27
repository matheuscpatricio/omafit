import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encryptToken } from "../src/crypto.js";
import { MCP_KEY, setup, TEST_KEY, type Ctx } from "./helpers.js";

let ctx: Ctx;
beforeEach(async () => { ctx = await setup(); });
afterEach(async () => { await ctx.close(); });

let rpcId = 0;
async function rpc(method: string, params?: unknown, headers: Record<string, string> = { authorization: `Bearer ${MCP_KEY}` }) {
  return ctx.call("POST", "/api/mcp", { body: { jsonrpc: "2.0", id: ++rpcId, method, params }, headers });
}
async function tool(name: string, args: unknown) {
  const r = await rpc("tools/call", { name, arguments: args });
  const payload = r.body?.result?.structuredContent ?? JSON.parse(r.body?.result?.content?.[0]?.text ?? "null");
  return { status: r.status, isError: !!r.body?.result?.isError, payload, raw: r.body };
}

describe("MCP auth", () => {
  it("rejects missing or wrong keys", async () => {
    expect((await rpc("tools/list", {}, {})).status).toBe(401);
    expect((await rpc("tools/list", {}, { authorization: "Bearer wrong" })).status).toBe(401);
    expect((await rpc("tools/list", {}, { "x-api-key": MCP_KEY })).status).toBe(200);
  });
  it("lists the 12 tools and handles initialize", async () => {
    const init = await rpc("initialize", { protocolVersion: "2025-03-26" });
    expect(init.body.result.serverInfo.name).toBe("omafit-crm-mcp");
    const list = await rpc("tools/list");
    expect(list.body.result.tools.map((t: any) => t.name).sort()).toEqual([
      "book_meeting_and_handoff", "crm_claim_mapping_item", "crm_complete_mapping_item", "crm_list_agent_instructions",
      "crm_list_mapping_queue", "crm_reply_agent_instruction", "get_available_slots", "log_interaction",
      "queue_outreach_for_review", "register_opt_out", "save_diagnosis_and_roi", "upsert_lead",
    ]);
    for (const t of list.body.result.tools) expect(t.inputSchema.type).toBe("object");
  });
});

describe("MCP tools", () => {
  it("runs the full agent flow across all 7 tools", async () => {
    const lead = await tool("upsert_lead", { name: "Loja MCP", domain: "https://www.lojamcp.com.br", stateUf: "PR", ownerEmail: "repa@omafit.co", decisionMakerEmail: "dono@lojamcp.com.br", platform: "nuvemshop" });
    expect(lead.payload.ok).toBe(true);
    expect(lead.payload.account.region).toBe("Sul");
    expect(lead.payload.account.owner_user_id).toBe(ctx.repA.id);
    const dealId = lead.payload.deal.id;

    const roi = await tool("save_diagnosis_and_roi", { dealId, preliminaryDiagnosis: "Trocas por tamanho", roi: {
      monthlyRevenueBrl: 50000, monthlyOrders: 200, contributionMarginPct: 20, returnRatePct: 15, sizeReturnSharePct: 70, additionalSalesLiftPct: 7, monthlySubscriptionBrl: 550,
    } });
    expect(roi.payload.roi.netMonthlyBenefitBrl).toBe(433.5);
    expect(roi.payload.deal.qualified_by).toBe("agent");

    const q = await tool("queue_outreach_for_review", { dealId, channel: "email", messageBody: "Olá, podemos conversar?" });
    expect(q.payload.item.status).toBe("pending_review");
    expect(q.payload.item.recipient).toBe("dono@lojamcp.com.br");

    const log = await tool("log_interaction", { dealId, channel: "whatsapp", direction: "inbound", content: "Tenho interesse" });
    expect(log.payload.interaction.author_type).toBe("agent");

    await ctx.repo.upsertCalendarConnection({
      crm_user_id: ctx.repA.id, calendar_email: "repa@omafit.co",
      encrypted_access_token: encryptToken("a", TEST_KEY), encrypted_refresh_token: encryptToken("r", TEST_KEY),
      token_expires_at: new Date(Date.now() + 3600_000).toISOString(),
    });
    const slots = await tool("get_available_slots", { dealId, from: "2027-01-04T00:00:00-03:00", to: "2027-01-08T23:00:00-03:00" });
    expect(slots.payload.slots.length).toBeGreaterThan(0);

    const book = await tool("book_meeting_and_handoff", { dealId, start: slots.payload.slots[0].start });
    expect(book.payload.deal.stage).toBe("meeting_booked");
    expect(book.payload.deal.meet_url).toContain("meet.google.com");
    expect(book.payload.handoffTo).toBe(ctx.repA.id);

    const opt = await tool("register_opt_out", { domain: "lojamcp.com.br", reason: "não quer" });
    expect(opt.payload.flaggedAccountIds).toContain(lead.payload.account.id);
    const blocked = await tool("queue_outreach_for_review", { dealId, channel: "email", messageBody: "Follow-up" });
    expect(blocked.isError).toBe(true);
    expect(blocked.payload.error.code).toBe("OPTED_OUT");
    const bookBlocked = await tool("book_meeting_and_handoff", { dealId, start: "2027-01-05T13:00:00Z" });
    expect(bookBlocked.payload.error.code).toBe("OPTED_OUT");
  });

  it("enforces portfolio protection on upsert_lead and outreach", async () => {
    const a = await ctx.call("POST", "/api/accounts", { token: "tok-repa", body: { name: "A", domain: "protegida.com.br" } });
    const conflict = await tool("upsert_lead", { domain: "protegida.com.br", ownerEmail: "repb@omafit.co" });
    expect(conflict.isError).toBe(true);
    expect(conflict.payload.error.code).toBe("PORTFOLIO_PROTECTED");
    const out = await tool("queue_outreach_for_review", { dealId: a.body.deal.id, channel: "email", recipient: "x@protegida.com.br", messageBody: "oi", agentOwnerUserId: ctx.repB.id });
    expect(out.payload.error.code).toBe("PORTFOLIO_PROTECTED");
  });

  it("blocks outreach to opted-out recipients by phone", async () => {
    const lead = await tool("upsert_lead", { domain: "zap.com.br", decisionMakerPhone: "(11) 99999-8888" });
    await tool("register_opt_out", { phone: "11999998888" });
    const q = await tool("queue_outreach_for_review", { dealId: lead.payload.deal.id, channel: "whatsapp", messageBody: "oi", templateName: "primeiro_contato" });
    expect(q.payload.error.code).toBe("OPTED_OUT");
  });

  it("returns validation errors and unknown tool errors", async () => {
    const bad = await tool("upsert_lead", { domain: "not a domain" });
    expect(bad.payload.error.code).toBe("BAD_REQUEST");
    const unknown = await rpc("tools/call", { name: "nope", arguments: {} });
    expect(unknown.body.error.code).toBe(-32602);
  });
});
