/* eslint-disable @typescript-eslint/no-explicit-any -- respostas JSON dinâmicas da API */
/**
 * Compara gpt-4o-mini e gpt-6-luna usando o handler local de validate-size.
 * Supabase é simulado; somente a OpenAI recebe chamadas reais.
 *
 *   deno run --no-config --allow-env --allow-read --allow-net=api.openai.com --allow-write=/tmp scripts/compare-validate-size-models.ts
 *   deno run --no-config --allow-env --allow-read scripts/compare-validate-size-models.ts --dry-run
 *
 * Opções: --models=gpt-4o-mini,gpt-6-luna,gpt-5.6-luna; --out=/tmp/arquivo.json (padrão: /tmp/validate-size-model-comparison.json)
 */
import {
  foldStylistText,
  rationaleMatchesCandidate,
  resolveCandidateHandleFromGptToken,
} from "../supabase/functions/_shared/stylist-suggested-products.ts";

type Json = Record<string, any>;
type Case = { id: string; kind: "size" | "stylist"; plan: string; request: Json };
type Call = {
  kind: "main" | "moderation";
  status: number;
  jsonValid: boolean;
  parsed: Json | null;
  finishReason: string | null;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  latencyMs: number;
};

const args = Deno.args;
const dryRun = args.includes("--dry-run");
const unknown = args.filter((a) => a !== "--dry-run" && !a.startsWith("--out=") && !a.startsWith("--models="));
if (unknown.length) {
  console.error("Uso: compare-validate-size-models.ts [--dry-run] [--out=/tmp/resultado.json] [--models=modelo1,modelo2]");
  Deno.exit(2);
}
const outputArg = args.find((a) => a.startsWith("--out="));
const output = outputArg ? outputArg.slice("--out=".length) : "/tmp/validate-size-model-comparison.json";
const apiKey = Deno.env.get("OPENAI_API_KEY")?.trim() || "";
if (!dryRun && !apiKey) {
  console.error("OPENAI_API_KEY não está definida. Nenhuma chamada foi feita.");
  Deno.exit(1);
}

const fixtureUrl = new URL("./fixtures/validate-size-model-comparison.json", import.meta.url);
const cases: Case[] = JSON.parse(await Deno.readTextFile(fixtureUrl));
const supportedModels = ["gpt-4o-mini", "gpt-6-luna", "gpt-5.6-luna"];
const modelsArg = args.find((a) => a.startsWith("--models="));
const models = modelsArg
  ? [...new Set(modelsArg.slice("--models=".length).split(",").map((m) => m.trim()).filter(Boolean))]
  : supportedModels;
if (!models.length || models.some((m) => !supportedModels.includes(m))) {
  console.error("Modelos disponíveis: " + supportedModels.join(", "));
  Deno.exit(2);
}
const SUPABASE = "https://validate-size-compare.invalid";
const OPENAI = "https://api.openai.com/v1/chat/completions";

Deno.env.set("SUPABASE_URL", SUPABASE);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "local-test-service-key");
Deno.env.set("OPENAI_API_KEY", dryRun ? "local-dry-run-key" : apiKey);

const realFetch = globalThis.fetch;
const log = console.log.bind(console);
let current: { test: Case; model: string; calls: Call[] } | null = null;
let blockedRequests = 0;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function simulatedCompletion(body: Json, test: Case): Json {
  const moderation = body.messages?.[0]?.content === "You are a content moderation assistant.";
  const size = test.request.tamanho_calculado_algoritmo;
  const excluded: string[] = test.request.exclude_handles || [];
  const candidate = (test.request.candidate_products || []).find((p: Json) => !excluded.includes(p.handle));
  const content = moderation
    ? { is_appropriate: true, response_message: "" }
    : {
        tamanho_final: size,
        explicacao: "Seu tamanho ideal é " + size + ". Esta peça tem um caimento confortável.",
        coerencia: "alta",
        confianca: 0.9,
        ...(candidate
          ? { suggested_products: [{ handle: candidate.handle, rationale: candidate.title + " completa o visual." }] }
          : {}),
      };
  return {
    model: body.model,
    choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 100, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 0 } },
  };
}

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin === SUPABASE) {
    if (url.pathname.endsWith("/widget_keys")) {
      return jsonResponse({
        status: "active",
        shop_domain: "arrascaneta-2.myshopify.com",
        domain: "arrascaneta-2.myshopify.com",
      });
    }
    if (url.pathname.endsWith("/shopify_shops")) {
      return jsonResponse({ plan: current?.test.plan || "growth", billing_status: "active" });
    }
    blockedRequests++;
    throw new Error("Unexpected simulated Supabase request: " + url.pathname);
  }
  if (url.href !== OPENAI || !current) {
    blockedRequests++;
    throw new Error("Blocked unexpected network request: " + url.origin + url.pathname);
  }

  const body = JSON.parse(String(init?.body || "{}"));
  // Não permite que o fallback automático misture os resultados dos dois modelos.
  if (body.model !== current.model) {
    return jsonResponse({ error: { message: "Fallback disabled during comparison", code: "comparison_fallback_disabled" } }, 500);
  }

  const call: Call = {
    kind: body.messages?.[0]?.content === "You are a content moderation assistant." ? "moderation" : "main",
    status: 0,
    jsonValid: false,
    parsed: null,
    finishReason: null,
    promptTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
    latencyMs: 0,
  };
  current.calls.push(call);
  const started = performance.now();
  try {
    let response: Response;
    if (dryRun) {
      response = jsonResponse(simulatedCompletion(body, current.test));
    } else {
      response = await realFetch(OPENAI, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(60000),
      });
    }
    const text = await response.text();
    call.status = response.status;
    try {
      const data = JSON.parse(text);
      call.promptTokens = Number(data.usage?.prompt_tokens || 0);
      call.completionTokens = Number(data.usage?.completion_tokens || 0);
      call.reasoningTokens = Number(data.usage?.completion_tokens_details?.reasoning_tokens || 0);
      const choice = data.choices?.[0];
      call.finishReason = choice?.finish_reason ?? null;
      if (response.ok && typeof choice?.message?.content === "string") {
        const parsed = JSON.parse(choice.message.content);
        call.jsonValid = Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed)) &&
          call.finishReason !== "length";
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) call.parsed = parsed;
      }
    } catch {
      call.jsonValid = false;
    }
    return new Response(text, { status: response.status, headers: response.headers });
  } finally {
    call.latencyMs = performance.now() - started;
  }
};

let handler: ((req: Request) => Response | Promise<Response>) | undefined;
const originalServe = Deno.serve;
(Deno as any).serve = (fn: any) => {
  handler = fn;
  return {} as Deno.HttpServer;
};
await import("../supabase/functions/validate-size/index.ts");
Deno.serve = originalServe;
if (!handler) throw new Error("validate-size handler was not registered");

function sizeMentions(text: string): string[] {
  // Rótulos de tamanho em maiúsculas; ignora letras minúsculas comuns.
  const matches = text.match(/(?<![\p{L}\p{N}])(XXXL|XXL|XL|XS|XXG|GG|PP|XXS|S|M|L|P|G)(?![\p{L}\p{N}])/gu) || [];
  return [...new Set(matches)];
}

function evaluate(test: Case, calls: Call[], result: Json, latencyMs: number) {
  const main = [...calls].reverse().find((c) => c.kind === "main");
  // Avalia a resposta bruta, antes das correções feitas pelo servidor.
  const raw = main?.parsed || null;
  const expected = String(test.request.tamanho_calculado_algoritmo).toUpperCase();
  const jsonValid = calls.length > 0 && calls.every((c) => c.jsonValid);
  let sizeMatch = false;
  if (raw && typeof raw.explicacao === "string") {
    const fieldOk = String(raw.tamanho_final ?? "").trim().toUpperCase() === expected;
    const mentioned = sizeMentions(raw.explicacao);
    const noConflict = mentioned.every((s) => s === expected);
    const r = test.request;
    const followUp = test.kind === "stylist" &&
      ((r.interaction_count ?? 0) > 0 || r.intencao_usuario === "custom_message" || Boolean(r.style_intent));
    sizeMatch = fieldOk && noConflict && (followUp || mentioned.includes(expected));
  }

  let cardsOk: boolean | null = null;
  let cardsExplicit = 0;
  let cardCount = 0;
  const cardIssues: string[] = [];
  if (test.kind === "stylist") {
    const candidates = (test.request.candidate_products || []) as Array<{ handle: string; title: string }>;
    const excluded: string[] = test.request.exclude_handles || [];
    const cards = raw?.suggested_products;
    cardsOk = Array.isArray(cards) && cards.length >= 1 && cards.length <= 3;
    if (!cardsOk) cardIssues.push("missing or invalid suggested_products");
    if (Array.isArray(cards)) {
      const seen = new Set<string>();
      for (const card of cards) {
        cardCount++;
        const handle = typeof card?.handle === "string" ? card.handle : "";
        const rationale = typeof card?.rationale === "string" ? card.rationale.trim() : "";
        const target = candidates.find((p) => p.handle === handle);
        if (!target || excluded.includes(handle) || seen.has(handle)) {
          cardsOk = false;
          cardIssues.push("invalid, excluded or duplicate handle: " + handle);
          continue;
        }
        seen.add(handle);
        if (!rationale || !rationaleMatchesCandidate(rationale, target, candidates)) {
          cardsOk = false;
          cardIssues.push("rationale missing or inconsistent: " + handle);
          continue;
        }
        // Indicador adicional: a descrição cita o produto ou o tipo de peça.
        const folded = " " + foldStylistText(rationale) + " ";
        if (
          folded.includes(" " + foldStylistText(target.title) + " ") ||
          foldContainsGarment(rationale, target.title)
        ) {
          cardsExplicit++;
        }
        const resolved = resolveCandidateHandleFromGptToken(handle, candidates);
        if (resolved !== handle) cardsOk = false;
      }
    }
  }

  return {
    id: test.id,
    kind: test.kind,
    language: test.request.language,
    ok: result?.meta?.assistant_source === "openai" && Boolean(raw) && jsonValid,
    jsonValid,
    sizeMatch,
    cardsOk,
    cardCount,
    cardsExplicit,
    cardIssues,
    expectedSize: expected,
    latencyMs: Math.round(latencyMs),
    promptTokens: calls.reduce((n, c) => n + c.promptTokens, 0),
    completionTokens: calls.reduce((n, c) => n + c.completionTokens, 0),
    reasoningTokens: calls.reduce((n, c) => n + c.reasoningTokens, 0),
    apiCalls: calls.map((call) => {
      const rest = { ...call } as Partial<Call>;
      delete rest.parsed;
      return { ...rest, latencyMs: Math.round(call.latencyMs) };
    }),
    rawResponse: raw,
    displayedResponse: result?.data ?? null,
  };
}

function foldContainsGarment(rationale: string, title: string): boolean {
  const head = foldStylistText(title).split(" ")[0];
  if (!head || head.length < 4) return false;
  const translations: Record<string, string[]> = {
    calca: ["pants", "trousers", "pantalon", "jeans"],
    blazer: ["blazer"],
    jaqueta: ["jacket", "chaqueta"],
    sueter: ["sweater", "sueter"],
    camisa: ["shirt", "camisa"],
    saia: ["skirt", "falda"],
  };
  const words = " " + foldStylistText(rationale) + " ";
  return [head, ...(translations[head] || [])].some((w) => words.includes(" " + w));
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

const pricing: Record<string, { input: number; output: number }> = {
  "gpt-4o-mini": { input: 0.15, output: 0.60 },
  "gpt-6-luna": { input: 0.10, output: 0.50 },
  "gpt-5.6-luna": { input: 0.20, output: 1.20 },
};

const results: Record<string, ReturnType<typeof evaluate>[]> = Object.fromEntries(models.map((m) => [m, []]));
const promptMismatch: string[] = [];
const prompts = new Map<string, string>();
const intercepted = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.href === OPENAI && current) {
    const body = JSON.parse(String(init?.body || "{}"));
    const key = current.test.id + ":" + (body.messages?.[0]?.content === "You are a content moderation assistant." ? "moderation" : "main");
    const serialized = JSON.stringify(body.messages);
    const previous = prompts.get(key);
    if (previous === undefined) prompts.set(key, serialized);
    else if (previous !== serialized && !promptMismatch.includes(key)) promptMismatch.push(key);
  }
  return await intercepted(input, init);
};

const savedConsole = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
for (let i = 0; i < cases.length; i++) {
  const test = cases[i];
  // Alterna a ordem para reduzir o efeito de aquecimento/cache.
  const offset = i % models.length;
  const order = [...models.slice(offset), ...models.slice(0, offset)];
  for (const model of order) {
    Deno.env.set("OMAFIT_OPENAI_TEXT_MODEL", model);
    current = { test, model, calls: [] };
    let result: Json = {};
    const started = performance.now();
    try {
      console.log = console.warn = console.error = console.info = console.debug = () => {};
      const response = await handler(new Request("http://localhost/validate-size", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(test.request),
      }));
      result = await response.json();
    } catch (error) {
      result = { error: error instanceof Error ? error.message : String(error) };
    } finally {
      Object.assign(console, savedConsole);
    }
    const evaluated = evaluate(test, current.calls, result, performance.now() - started);
    results[model].push(evaluated);
    log(
      "[" + model + "] " + test.id +
      " json=" + evaluated.jsonValid +
      " size=" + evaluated.sizeMatch +
      " cards=" + (evaluated.cardsOk ?? "n/a") +
      " " + evaluated.latencyMs + "ms" +
      " tokens=" + (evaluated.promptTokens + evaluated.completionTokens),
    );
  }
}
current = null;
globalThis.fetch = realFetch;

const summary = Object.fromEntries(models.map((model) => {
  const rows = results[model];
  const sizeRows = rows.filter((r) => r.kind === "size");
  const stylistRows = rows.filter((r) => r.kind === "stylist");
  const input = rows.reduce((n, r) => n + r.promptTokens, 0);
  const out = rows.reduce((n, r) => n + r.completionTokens, 0);
  return [model, {
    requests: rows.length,
    successful: rows.filter((r) => r.ok).length,
    jsonValidRequests: rows.filter((r) => r.jsonValid).length,
    apiCalls: rows.reduce((n, r) => n + r.apiCalls.length, 0),
    jsonValidApiCalls: rows.reduce((n, r) => n + r.apiCalls.filter((c) => c.jsonValid).length, 0),
    sizeMatches: rows.filter((r) => r.sizeMatch).length + "/" + rows.length,
    sizeOnlyMatches: sizeRows.filter((r) => r.sizeMatch).length + "/" + sizeRows.length,
    correctCardRequests: stylistRows.filter((r) => r.cardsOk).length + "/" + stylistRows.length,
    cardsNamingGarment: stylistRows.reduce((n, r) => n + r.cardsExplicit, 0) + "/" +
      stylistRows.reduce((n, r) => n + r.cardCount, 0),
    latencyP50Ms: percentile(rows.map((r) => r.latencyMs), 0.50),
    latencyP95Ms: percentile(rows.map((r) => r.latencyMs), 0.95),
    promptTokens: input,
    completionTokens: out,
    reasoningTokens: rows.reduce((n, r) => n + r.reasoningTokens, 0),
    totalTokens: input + out,
    estimatedCostUsd: Number(((input * pricing[model].input + out * pricing[model].output) / 1e6).toFixed(6)),
  }];
}));

log(JSON.stringify({ dryRun, summary, promptMismatch, blockedRequests }, null, 2));
if (!dryRun || outputArg) {
  await Deno.writeTextFile(output, JSON.stringify({
    createdAt: new Date().toISOString(),
    dryRun,
    summary,
    promptMismatch,
    blockedRequests,
    results,
  }, null, 2) + "\n");
  log("Resultado salvo em " + output);
}
if (
  blockedRequests ||
  promptMismatch.length ||
  Object.values(results).some((rows) => rows.some((r) => !r.ok || !r.jsonValid || !r.sizeMatch || r.cardsOk === false))
) {
  Deno.exitCode = 1;
}
Deno.exit(Deno.exitCode);
