/* eslint-env node */
/* global globalThis */
// node scripts/compare-footwear-chat-models.mjs [--dry-run] [--baseline=ref-git] [--out=arquivo.json]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadFootwearHandler } from "./lib/footwear-chat-harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
if (args.some(a => a !== "--dry-run" && !a.startsWith("--out=") && !a.startsWith("--baseline="))) {
  console.error("Uso: node scripts/compare-footwear-chat-models.mjs [--dry-run] [--baseline=ref-git] [--out=arquivo.json]");
  process.exit(2);
}
const apiKey = process.env.OPENAI_API_KEY?.trim();
if (!dryRun && !apiKey) {
  console.error("OPENAI_API_KEY não está definida. Nenhuma chamada foi feita.");
  process.exit(1);
}
const arg = name => args.find(a => a.startsWith("--" + name + "="))?.split("=").slice(1).join("=");
const output = arg("out") || "/tmp/validate-footwear-chat-comparison.json";
const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/validate-footwear-chat-comparison.json", import.meta.url), "utf8"));
const models = ["gpt-4o-mini", "gpt-6-luna"];
const key = dryRun ? "local-dry-run-key" : apiKey;
const handlers = Object.fromEntries(models.map(model => [model, loadFootwearHandler({
  OPENAI_API_KEY: key,
  OMAFIT_OPENAI_TEXT_MODEL: model,
})]));

let baselineDir;
if (arg("baseline")) {
  baselineDir = fs.mkdtempSync(path.join(os.tmpdir(), "footwear-baseline-"));
  for (const file of ["supabase/functions/validate-footwear-chat/index.ts", "supabase/functions/_shared/widget-binding.ts"]) {
    fs.mkdirSync(path.dirname(path.join(baselineDir, file)), { recursive: true });
    fs.writeFileSync(path.join(baselineDir, file), execFileSync("git", ["show", arg("baseline") + ":" + file], { cwd: root }));
  }
  handlers["gpt-4o-mini"] = loadFootwearHandler({ OPENAI_API_KEY: key }, baselineDir);
}

const realFetch = globalThis.fetch;
const saved = { log: console.log, warn: console.warn, error: console.error };
const results = Object.fromEntries(models.map(m => [m, []]));
const prompts = new Map();
let promptMismatch = false;
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1] ?? null;
const sizeOf = value => String(value ?? "").trim().toUpperCase().replace(/^BR\s*/, "");

try {
  for (let i = 0; i < fixture.cases.length; i++) {
    const c = fixture.cases[i];
    for (const model of i % 2 ? [...models].reverse() : models) {
      let raw = null;
      let status = 0;
      let valid = false;
      let usage = {};
      let calls = 0;
      globalThis.fetch = async (url, init) => {
        if (String(url) !== "https://api.openai.com/v1/chat/completions") throw new Error("Unexpected network request");
        const body = JSON.parse(String(init.body));
        if (body.model !== model) {
          return new Response(JSON.stringify({ error: { message: "Fallback disabled during comparison" } }), { status: 400 });
        }
        calls++;
        const serialized = JSON.stringify(body.messages);
        if (!prompts.has(c.id)) prompts.set(c.id, serialized);
        else if (prompts.get(c.id) !== serialized) promptMismatch = true;

        const response = dryRun
          ? new Response(JSON.stringify({
              choices: [{ message: { content: JSON.stringify({
                tamanho_final: c.request.recommended_size,
                explicacao: "O tamanho ideal é " + c.request.recommended_size + ".",
                coerencia: "alta",
                confianca: 1,
              }) }, finish_reason: "stop" }],
              usage: { prompt_tokens: 100, completion_tokens: 30 },
            }), { status: 200 })
          : await realFetch(url, { ...init, redirect: "error" });
        const text = await response.text();
        status = response.status;
        try {
          const data = JSON.parse(text);
          usage = data.usage || {};
          const choice = data.choices?.[0];
          raw = JSON.parse(choice?.message?.content || "");
          valid = Boolean(response.ok && raw && typeof raw === "object" && !Array.isArray(raw) &&
            typeof raw.explicacao === "string" && raw.explicacao.trim() &&
            raw.tamanho_final !== undefined && choice.finish_reason === "stop");
        } catch {
          valid = false;
        }
        return new Response(text, { status: response.status, headers: response.headers });
      };

      const start = performance.now();
      let result;
      try {
        console.log = console.warn = console.error = () => {};
        result = await handlers[model].invoke(c.request);
      } finally {
        Object.assign(console, saved);
      }
      const latencyMs = Math.round(performance.now() - start);
      const expected = String(c.expected_size);
      const fieldCorrect = Boolean(raw && sizeOf(raw.tamanho_final) === expected);
      const mentioned = typeof raw?.explicacao === "string"
        ? [...new Set(raw.explicacao.match(/(?<!\d)(?:3[4-9]|4[0-8])(?!\d)/g) || [])]
        : [];
      const textCorrect = valid && mentioned.every(n => n === expected) &&
        (c.request.intent === "custom_message" || mentioned.includes(expected));
      const correctSize = valid && fieldCorrect && textCorrect;
      results[model].push({
        id: c.id,
        language: c.request.language,
        expectedSize: c.request.recommended_size,
        status, valid, fieldCorrect, textCorrect, correctSize, latencyMs, calls,
        promptTokens: Number(usage.prompt_tokens || 0),
        completionTokens: Number(usage.completion_tokens || 0),
        reasoningTokens: Number(usage.completion_tokens_details?.reasoning_tokens || 0),
        raw,
        displayed: result?.body?.data ?? null,
      });
      console.log("[" + model + "] " + c.id + " valid=" + valid + " size=" + correctSize + " " + latencyMs + "ms");
    }
  }
} finally {
  Object.assign(console, saved);
  globalThis.fetch = realFetch;
  if (baselineDir) fs.rmSync(baselineDir, { recursive: true, force: true });
}

const summary = Object.fromEntries(models.map(model => {
  const rows = results[model];
  return [model, {
    valid: rows.filter(r => r.valid).length + "/" + rows.length,
    correctField: rows.filter(r => r.fieldCorrect).length + "/" + rows.length,
    correctSize: rows.filter(r => r.correctSize).length + "/" + rows.length,
    latencyP50Ms: percentile(rows.map(r => r.latencyMs), 0.5),
    latencyP95Ms: percentile(rows.map(r => r.latencyMs), 0.95),
    promptTokens: rows.reduce((n, r) => n + r.promptTokens, 0),
    completionTokens: rows.reduce((n, r) => n + r.completionTokens, 0),
    reasoningTokens: rows.reduce((n, r) => n + r.reasoningTokens, 0),
  }];
}));
console.log(JSON.stringify({ dryRun, summary, promptMismatch }, null, 2));
if (!dryRun || arg("out")) {
  fs.writeFileSync(output, JSON.stringify({ dryRun, summary, promptMismatch, results }, null, 2) + "\n", { mode: 0o600 });
  console.log("Resultado salvo em " + output);
}
if (promptMismatch || Object.values(results).some(rows => rows.some(r => !r.valid || !r.correctSize))) process.exitCode = 1;
