import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MCP_KEY, setup, type Ctx } from "./helpers.js";

let ctx: Ctx;
beforeEach(async () => { ctx = await setup(); });
afterEach(async () => { await ctx.close(); });

let rpcId = 300;
async function mcpTool(name: string, args: unknown) {
  const r = await ctx.call("POST", "/api/mcp", {
    headers: { authorization: `Bearer ${MCP_KEY}` },
    body: { jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } },
  });
  const payload = r.body?.result?.structuredContent ?? JSON.parse(r.body?.result?.content?.[0]?.text ?? "null");
  return { status: r.status, isError: !!r.body?.result?.isError, payload };
}

describe("partner-to-agent chat REST API", () => {
  it("restricts GET, POST, and PATCH strictly to admin (sócios)", async () => {
    const unauth = await ctx.call("GET", "/api/agent-chat/messages");
    expect(unauth.status).toBe(401);

    const repGet = await ctx.call("GET", "/api/agent-chat/messages?agentKey=ronald", { token: "tok-repa" });
    expect(repGet.status).toBe(403);

    const repPost = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-repa",
      body: { agentKey: "ronald", body: "Priorizar lojas de moda feminina em SP" },
    });
    expect(repPost.status).toBe(403);

    const created = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "ronald", body: "Focar em lojas Shopify do Sul esta semana", isPinned: true },
    });
    expect(created.status).toBe(201);

    const repPatch = await ctx.call("PATCH", `/api/agent-chat/messages/${created.body.message.id}`, {
      token: "tok-repb",
      body: { isPinned: false },
    });
    expect(repPatch.status).toBe(403);
  });

  it("creates, lists by agentKey, validates inputs, and toggles isPinned", async () => {
    const invalidAgent = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "outro", body: "Oi" },
    });
    expect(invalidAgent.status).toBe(400);

    const emptyBody = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "ronald", body: "   " },
    });
    expect(emptyBody.status).toBe(400);

    const r1 = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "ronald", body: "Priorizar marcas femininas com ticket acima de R$ 250.", isPinned: true },
    });
    expect(r1.status).toBe(201);
    expect(r1.body.message).toMatchObject({
      agentKey: "ronald",
      agent_key: "ronald",
      senderType: "partner",
      sender_type: "partner",
      senderUserId: ctx.admin.id,
      senderName: ctx.admin.name,
      status: "pending",
      isPinned: true,
      is_pinned: true,
    });

    const d1 = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "dexter", body: "Oferecer piloto de 14 dias para contas acima de 500 pedidos/mês." },
    });
    expect(d1.status).toBe(201);
    expect(d1.body.message.isPinned).toBe(false);

    const a1 = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "all", body: "Sempre falar em português simples com lojistas.", isPinned: true },
    });
    expect(a1.status).toBe(201);

    const listRonald = await ctx.call("GET", "/api/agent-chat/messages?agentKey=ronald", { token: "tok-admin" });
    expect(listRonald.status).toBe(200);
    expect(listRonald.body.messages.map((m: any) => m.id)).toEqual([r1.body.message.id]);

    const listAllChannels = await ctx.call("GET", "/api/agent-chat/messages", { token: "tok-admin" });
    expect(listAllChannels.status).toBe(200);
    expect(listAllChannels.body.messages).toHaveLength(3);

    const unpin = await ctx.call("PATCH", `/api/agent-chat/messages/${r1.body.message.id}`, {
      token: "tok-admin",
      body: { isPinned: false },
    });
    expect(unpin.status).toBe(200);
    expect(unpin.body.message.isPinned).toBe(false);

    const badPatch = await ctx.call("PATCH", `/api/agent-chat/messages/${r1.body.message.id}`, {
      token: "tok-admin",
      body: { isPinned: "yes" },
    });
    expect(badPatch.status).toBe(400);

    const missingPatch = await ctx.call("PATCH", "/api/agent-chat/messages/00000000-0000-0000-0000-000000000099", {
      token: "tok-admin",
      body: { isPinned: true },
    });
    expect(missingPatch.status).toBe(404);
  });
});

describe("partner-to-agent chat MCP tools", () => {
  it("returns pending instructions + pinned guidelines (including 'all') and records replies", async () => {
    const rMsg = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "ronald", body: "Mapear 20 lojas de moda praia no Nordeste." },
    });
    const dMsg = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "dexter", body: "Retomar propostas paradas há mais de 5 dias." },
    });
    const allPinned = await ctx.call("POST", "/api/agent-chat/messages", {
      token: "tok-admin",
      body: { agentKey: "all", body: "Nunca usar termos técnicos nas mensagens.", isPinned: true },
    });

    // Ronald sees 'ronald' + 'all', never 'dexter'
    const ronaldInbox = await mcpTool("crm_list_agent_instructions", { agentKey: "ronald" });
    expect(ronaldInbox.isError).toBe(false);
    expect(ronaldInbox.payload.ok).toBe(true);
    expect(ronaldInbox.payload.pendingInstructions.map((m: any) => m.id)).toEqual([
      rMsg.body.message.id,
      allPinned.body.message.id,
    ]);
    expect(ronaldInbox.payload.pinnedGuidelines.map((m: any) => m.id)).toEqual([allPinned.body.message.id]);
    expect(ronaldInbox.payload.counts).toEqual({ pending: 2, acknowledged: 0, pinned: 1 });

    // Dexter sees 'dexter' + 'all', never 'ronald'
    const dexterInbox = await mcpTool("crm_list_agent_instructions", { agentKey: "dexter" });
    expect(dexterInbox.isError).toBe(false);
    expect(dexterInbox.payload.pendingInstructions.map((m: any) => m.id)).toEqual([
      dMsg.body.message.id,
      allPinned.body.message.id,
    ]);

    // Dexter acknowledges his instruction without posting a reply yet
    const ack = await mcpTool("crm_reply_agent_instruction", {
      agentKey: "dexter",
      replyToId: dMsg.body.message.id,
      status: "acknowledged",
    });
    expect(ack.isError).toBe(false);
    expect(ack.payload.reply).toBeNull();
    expect(ack.payload.instruction.status).toBe("acknowledged");

    // Ronald replies to his instruction -> creates agent message + marks original replied
    const reply = await mcpTool("crm_reply_agent_instruction", {
      agentKey: "ronald",
      replyToId: rMsg.body.message.id,
      body: "Combinado! Já iniciei o levantamento das 20 lojas de moda praia no Nordeste.",
    });
    expect(reply.isError).toBe(false);
    expect(reply.payload.instruction.status).toBe("replied");
    expect(reply.payload.reply).toMatchObject({
      agentKey: "ronald",
      senderType: "agent",
      senderName: "Ronald",
      replyToId: rMsg.body.message.id,
      status: "replied",
    });

    // Replying to an 'all' instruction lands in 'all' with Ronald's name
    const replyAll = await mcpTool("crm_reply_agent_instruction", {
      agentKey: "ronald",
      replyToId: allPinned.body.message.id,
      body: "Anotado, seguindo 100% em português comercial.",
    });
    expect(replyAll.isError).toBe(false);
    expect(replyAll.payload.reply.agentKey).toBe("all");
    expect(replyAll.payload.reply.senderName).toBe("Ronald");

    // Ronald's pending queue is now empty, while pinned guideline remains active
    const ronaldAfter = await mcpTool("crm_list_agent_instructions", { agentKey: "ronald", includeHistory: true });
    expect(ronaldAfter.isError).toBe(false);
    expect(ronaldAfter.payload.pendingInstructions).toHaveLength(0);
    expect(ronaldAfter.payload.pinnedGuidelines).toHaveLength(1);
    expect(ronaldAfter.payload.recentMessages.length).toBeGreaterThanOrEqual(4);

    // Partner sees Ronald's reply in GET /api/agent-chat/messages?agentKey=ronald
    const thread = await ctx.call("GET", "/api/agent-chat/messages?agentKey=ronald", { token: "tok-admin" });
    expect(thread.status).toBe(200);
    expect(thread.body.messages).toHaveLength(2);
    expect(thread.body.messages[0].status).toBe("replied");
    expect(thread.body.messages[1].senderType).toBe("agent");
    expect(thread.body.messages[1].senderName).toBe("Ronald");
  });
});
