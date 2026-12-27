import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MCP_KEY, setup, type Ctx } from "./helpers.js";

let ctx: Ctx;
beforeEach(async () => { ctx = await setup(); });
afterEach(async () => { await ctx.close(); });

let rpcId = 100;
async function mcpTool(name: string, args: unknown) {
  const r = await ctx.call("POST", "/api/mcp", {
    headers: { authorization: `Bearer ${MCP_KEY}` },
    body: { jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } },
  });
  const payload = r.body?.result?.structuredContent ?? JSON.parse(r.body?.result?.content?.[0]?.text ?? "null");
  return { status: r.status, isError: !!r.body?.result?.isError, payload };
}

describe("mapping batches REST API", () => {
  it("parses multiline text/CSV, deduplicates domains, and pre-checks portfolio protection & opt-out", async () => {
    // Rep B already owns loja-protegida.com.br; loja-optout.com.br is opted out.
    await ctx.call("POST", "/api/accounts", {
      token: "tok-repb",
      body: { name: "Loja Protegida", domain: "loja-protegida.com.br", stateUf: "SP" },
    });
    await ctx.repo.insertOptOut({ domain: "loja-optout.com.br", reason: "pediu remoção" });

    const text = [
      "nome,url,instagram",
      "Moda Nova, https://www.modanova.com.br/colecao, @modanova",
      "modanova.com.br", // duplicate in same batch -> deduped
      "Loja Protegida, https://loja-protegida.com.br, @protegida",
      "https://loja-optout.com.br",
      "nao-eh-um-dominio",
      "Boutique Sul; boutique-sul.com.br; https://instagram.com/boutiquesul",
    ].join("\n");

    const res = await ctx.call("POST", "/api/mapping/batches", {
      token: "tok-repa",
      body: { name: "Prospecção Sul", region: "Sul", text, autoQueueOutreach: true },
    });

    expect(res.status).toBe(201);
    expect(res.body.batch.name).toBe("Prospecção Sul");
    expect(res.body.batch.ownerUserId).toBe(ctx.repA.id);
    expect(res.body.batch.region).toBe("Sul");
    expect(res.body.batch.autoQueueOutreach).toBe(true);
    expect(res.body.batch.counts).toMatchObject({
      total: 5,
      queued: 2,
      inProgress: 0,
      mapped: 0,
      duplicateProtected: 1,
      optedOut: 1,
      error: 1,
    });
    expect(res.body.batch.progressPct).toBe(60);

    const byDomain = new Map<string | null, any>(res.body.items.map((i: any) => [i.domain, i]));
    expect(byDomain.get("modanova.com.br")?.status).toBe("queued");
    expect(byDomain.get("modanova.com.br")?.storeName).toBe("Moda Nova");
    expect(byDomain.get("modanova.com.br")?.instagramHandle).toBe("@modanova");

    expect(byDomain.get("boutique-sul.com.br")?.status).toBe("queued");
    expect(byDomain.get("boutique-sul.com.br")?.instagramHandle).toBe("@boutiquesul");

    expect(byDomain.get("loja-protegida.com.br")?.status).toBe("duplicate_protected");
    expect(JSON.stringify(byDomain.get("loja-protegida.com.br"))).not.toContain(ctx.repB.id);

    expect(byDomain.get("loja-optout.com.br")?.status).toBe("opted_out");
    expect(byDomain.get(null)?.status).toBe("error");
  });

  it("enforces RLS-equivalent isolation between representatives and allows admin owner selection", async () => {
    const repBatch = await ctx.call("POST", "/api/mapping/batches", {
      token: "tok-repa",
      body: { name: "Lote Rep A", ownerUserId: ctx.repB.id, items: [{ domain: "lojaa.com.br", name: "Loja A" }] },
    });
    expect(repBatch.status).toBe(201);
    // Representative cannot assign to another user; forced to self.
    expect(repBatch.body.batch.ownerUserId).toBe(ctx.repA.id);

    const adminBatch = await ctx.call("POST", "/api/mapping/batches", {
      token: "tok-admin",
      body: { name: "Lote Admin p/ Rep B", ownerUserId: ctx.repB.id, items: [{ url: "https://lojab.com.br" }] },
    });
    expect(adminBatch.status).toBe(201);
    expect(adminBatch.body.batch.ownerUserId).toBe(ctx.repB.id);
    expect(adminBatch.body.batch.ownerName).toBe(ctx.repB.name);

    const listA = await ctx.call("GET", "/api/mapping/batches", { token: "tok-repa" });
    expect(listA.status).toBe(200);
    expect(listA.body.batches.map((b: any) => b.id)).toEqual([repBatch.body.batch.id]);

    const listAdmin = await ctx.call("GET", "/api/mapping/batches", { token: "tok-admin" });
    expect(listAdmin.status).toBe(200);
    expect(listAdmin.body.batches).toHaveLength(2);

    const detailForbidden = await ctx.call("GET", `/api/mapping/batches/${adminBatch.body.batch.id}`, { token: "tok-repa" });
    expect(detailForbidden.status).toBe(404);

    const detailRepB = await ctx.call("GET", `/api/mapping/batches/${adminBatch.body.batch.id}`, { token: "tok-repb" });
    expect(detailRepB.status).toBe(200);
    expect(detailRepB.body.items).toHaveLength(1);
  });
});

describe("mapping queue MCP tools", () => {
  it("lists queued items, claims atomically, and completes into account + mapped deal + optional outreach draft", async () => {
    const created = await ctx.call("POST", "/api/mapping/batches", {
      token: "tok-repa",
      body: {
        name: "Lote Moda SP",
        region: "Sudeste",
        autoQueueOutreach: true,
        text: "Ateliê Paulista, https://ateliepaulista.com.br, @ateliepaulista\nhttps://segundaloja.com.br",
      },
    });
    expect(created.status).toBe(201);
    const batchId = created.body.batch.id;

    // 1. List queue
    const listed = await mcpTool("crm_list_mapping_queue", { batchId });
    expect(listed.isError).toBe(false);
    expect(listed.payload.total).toBe(2);
    expect(listed.payload.items[0].batchName).toBe("Lote Moda SP");
    expect(listed.payload.items[0].ownerEmail).toBe("repa@omafit.co");

    // 2. Claim first item atomically
    const claim1 = await mcpTool("crm_claim_mapping_item", { batchId, claimedBy: "omafit-vendedor" });
    expect(claim1.isError).toBe(false);
    expect(claim1.payload.item.status).toBe("processing");
    expect(claim1.payload.item.claimedBy).toBe("omafit-vendedor");
    const firstItemId = claim1.payload.item.id;

    // Attempting to claim the exact same itemId again fails with ALREADY_CLAIMED
    const dupClaim = await mcpTool("crm_claim_mapping_item", { itemId: firstItemId, claimedBy: "omafit-closer" });
    expect(dupClaim.isError).toBe(true);
    expect(dupClaim.payload.error.code).toBe("ALREADY_CLAIMED");

    // 3. Complete first item with lead enrichment + optional outreach draft
    const completed = await mcpTool("crm_complete_mapping_item", {
      itemId: firstItemId,
      name: "Ateliê Paulista",
      platform: "shopify",
      stateUf: "SP",
      city: "São Paulo",
      decisionMakerName: "Carla",
      decisionMakerEmail: "carla@ateliepaulista.com.br",
      preliminaryDiagnosis: "Loja Shopify com ~150 SKUs de moda feminina e alta troca por numeração.",
      resultSummary: "Shopify confirmada, decisora Carla identificada, rascunho de e-mail criado.",
      outreach: {
        channel: "email",
        subject: "Redução de trocas por tamanho na Ateliê Paulista",
        messageBody: "Olá Carla, vi o catálogo da Ateliê Paulista na Shopify e queria mostrar como a Omafit reduz trocas.",
      },
    });
    expect(completed.isError).toBe(false);
    expect(completed.payload.item.status).toBe("mapped");
    expect(completed.payload.account.owner_user_id).toBe(ctx.repA.id);
    expect(completed.payload.account.region).toBe("Sudeste");
    expect(completed.payload.deal.stage).toBe("mapped");
    expect(completed.payload.deal.owner_user_id).toBe(ctx.repA.id);
    expect(completed.payload.deal.preliminary_diagnosis).toContain("150 SKUs");
    expect(completed.payload.outreach.status).toBe("pending_review");
    expect(completed.payload.item.dealId).toBe(completed.payload.deal.id);
    expect(completed.payload.item.outreachId).toBe(completed.payload.outreach.id);

    // 4. Claim second item and mark as error
    const claim2 = await mcpTool("crm_claim_mapping_item", { batchId, claimedBy: "omafit-vendedor" });
    expect(claim2.payload.item.domain).toBe("segundaloja.com.br");
    const errDone = await mcpTool("crm_complete_mapping_item", {
      itemId: claim2.payload.item.id,
      outcome: "error",
      errorMessage: "Site fora do ar (HTTP 503).",
      resultSummary: "Não foi possível acessar o site.",
    });
    expect(errDone.isError).toBe(false);
    expect(errDone.payload.item.status).toBe("error");
    expect(errDone.payload.item.errorMessage).toBe("Site fora do ar (HTTP 503).");

    // 5. Queue is now empty -> claim returns item: null
    const emptyClaim = await mcpTool("crm_claim_mapping_item", { batchId });
    expect(emptyClaim.isError).toBe(false);
    expect(emptyClaim.payload.item).toBeNull();

    // 6. Batch progress is now 100%
    const detail = await ctx.call("GET", `/api/mapping/batches/${batchId}`, { token: "tok-repa" });
    expect(detail.body.batch.progressPct).toBe(100);
    expect(detail.body.batch.counts).toMatchObject({
      total: 2,
      queued: 0,
      inProgress: 0,
      mapped: 1,
      duplicateProtected: 0,
      optedOut: 0,
      error: 1,
    });
  });
});
