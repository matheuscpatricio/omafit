/* eslint-env node */
/* global globalThis */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadFootwearHandler } from "./lib/footwear-chat-harness.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/validate-footwear-chat-comparison.json", import.meta.url), "utf8"));
const request = fixture.cases[0].request;

function completion() {
  const content = { tamanho_final: "BR 39", explicacao: "O Tênis Maroni Branco no BR 39 fica ótimo para você.", coerencia: "alta", confianca: 1 };
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }] }), {
    status: 200, headers: { "Content-Type": "application/json" },
  });
}
function failure(status, code) {
  return new Response(JSON.stringify({ error: { code, message: code } }), { status });
}

async function run({ env = {}, responses = [completion()], body = request } = {}) {
  const original = { fetch: globalThis.fetch, log: console.log, warn: console.warn, error: console.error };
  const calls = [];
  const logs = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), "https://api.openai.com/v1/chat/completions");
    calls.push({ body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
    const next = responses.shift();
    if (!next) throw new Error("Unexpected extra request");
    return typeof next === "function" ? await next() : next;
  };
  console.log = console.warn = console.error = (...args) => logs.push(args);
  try {
    const handler = loadFootwearHandler(env);
    return { ...(await handler.invoke(body)), calls, logs };
  } finally {
    globalThis.fetch = original.fetch;
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
  }
}

test("footwear chat uses gpt-6-luna with reasoning parameters and logs the model", async () => {
  const r = await run();
  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(r.body.data.tamanho_final, "BR 39");
  assert.equal(r.calls.length, 1);
  const b = r.calls[0].body;
  assert.equal(b.model, "gpt-6-luna");
  assert.equal(b.max_completion_tokens, 1244);
  assert.equal(b.reasoning_effort, "low");
  assert.equal(b.max_tokens, undefined);
  assert.equal(b.temperature, undefined);
  assert.deepEqual(b.response_format, { type: "json_object" });
  assert.match(b.messages[1].content, /BR 39/);
  assert.equal(r.calls[0].headers.get("authorization"), "Bearer local-test-key");
  const log = r.logs.find(l => l[0] === "[openai-model] response");
  assert.equal(log[1].model, "gpt-6-luna");
  assert.equal(log[1].attempt, "primary");
  assert.equal(log[1].status, 200);
  assert.ok(!JSON.stringify(r.logs).includes("local-test-key"));
});

test("footwear chat honors the configured primary model", async () => {
  const r = await run({ env: { OMAFIT_OPENAI_TEXT_MODEL: "gpt-4o-mini" } });
  const b = r.calls[0].body;
  assert.equal(b.model, "gpt-4o-mini");
  assert.equal(b.max_tokens, 220);
  assert.equal(b.temperature, 0.5);
  assert.equal(b.max_completion_tokens, undefined);
  assert.equal(b.reasoning_effort, undefined);
});

for (const [status, code] of [[404, "model_not_found"], [400, "unsupported_parameter"], [503, "server_error"]]) {
  test("footwear chat falls back once to gpt-5.6-luna on HTTP " + status, async () => {
    const r = await run({ responses: [failure(status, code), completion()] });
    assert.deepEqual(r.calls.map(c => c.body.model), ["gpt-6-luna", "gpt-5.6-luna"]);
    assert.equal(r.calls[1].body.max_completion_tokens, 1244);
    assert.equal(r.calls[1].body.reasoning_effort, "low");
    assert.equal(r.body.data.tamanho_final, "BR 39");
    assert.ok(r.logs.some(l => l[0] === "[openai-model] fallback"));
    assert.ok(r.logs.some(l => l[0] === "[openai-model] response" && l[1].model === "gpt-5.6-luna" && l[1].attempt === "fallback"));
  });
}

test("footwear chat honors the configured fallback model", async () => {
  const r = await run({
    env: { OMAFIT_OPENAI_TEXT_MODEL_FALLBACK: "gpt-6.1-terra" },
    responses: [failure(404, "model_not_found"), completion()],
  });
  assert.deepEqual(r.calls.map(c => c.body.model), ["gpt-6-luna", "gpt-6.1-terra"]);
});

test("footwear chat times out after 12 s and retries the fallback with 20 s", async () => {
  const originalSetTimeout = globalThis.setTimeout;
  const delays = [];
  globalThis.setTimeout = (fn, ms, ...args) => {
    delays.push(ms);
    return originalSetTimeout(fn, 0, ...args);
  };
  try {
    const r = await run({ responses: [() => new Promise(() => {}), () => new Promise(() => {})] });
    globalThis.setTimeout = originalSetTimeout;
    assert.deepEqual(delays, [12000, 20000]);
    assert.deepEqual(r.calls.map(c => c.body.model), ["gpt-6-luna", "gpt-5.6-luna"]);
    assert.equal(r.body.success, true);
    assert.equal(r.body.data.tamanho_final, "BR 39");
    assert.match(r.body.data.explicacao, /MARONI recomenda/);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
});

test("footwear chat keeps its text fallback after both models fail", async () => {
  const r = await run({ responses: [failure(500, "server_error"), failure(500, "server_error")] });
  assert.equal(r.calls.length, 2);
  assert.equal(r.body.success, true);
  assert.match(r.body.data.explicacao, /MARONI recomenda/);
});

test("footwear chat does not fall back on authentication errors", async () => {
  const r = await run({ responses: [failure(401, "invalid_api_key")] });
  assert.equal(r.calls.length, 1);
  assert.match(r.body.data.explicacao, /MARONI recomenda/);
});

test("footwear chat preserves recommendation text handling", async () => {
  const r = await run({
    body: { ...request, recommendation_mode: "between", recommendation_text: "Você está entre BR 39 e BR 40." },
  });
  assert.equal(r.body.data.explicacao, "Você está entre BR 39 e BR 40.");
  assert.equal(r.body.data.tamanho_final, "BR 39");
});
