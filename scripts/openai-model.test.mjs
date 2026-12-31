/* eslint-env node */
/* global globalThis */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
const source = fs.readFileSync(new URL("../supabase/functions/_shared/openai-model.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const { buildOpenAITextBody, fetchOpenAIText, resolveOpenAITextModel, resolveOpenAIFallbackModel, shouldFallbackOpenAI } =
  await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

// Keep expected model-response logs out of the test output.
console.log = () => {};

const request = {
    messages: [
        { role: "system", content: "Return JSON." },
        { role: "user", content: "Qual é o meu tamanho?" },
    ],
    max_tokens: 480,
    temperature: 0.55,
    response_format: { type: "json_object" },
};
function json(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}
async function scenario(responses, model) {
    const calls = [];
    const warnings = [];
    const originalFetch = globalThis.fetch;
    const originalWarn = console.warn;
    globalThis.fetch = async (_input, init) => {
        calls.push({
            body: JSON.parse(String(init?.body)),
            headers: new Headers(init?.headers),
        });
        const next = responses.shift();
        if (!next)
            throw new Error("Unexpected extra request");
        return next;
    };
    console.warn = (...args) => { warnings.push(args); };
    try {
        const response = await fetchOpenAIText("test-key", request, model ? { model } : {});
        return { response, calls, warnings };
    }
    finally {
        globalThis.fetch = originalFetch;
        console.warn = originalWarn;
    }
}
test("resolves default, configured and blank model values", () => {
    const previous = process.env.OMAFIT_OPENAI_TEXT_MODEL;
    try {
        delete process.env.OMAFIT_OPENAI_TEXT_MODEL;
        assert.equal(resolveOpenAITextModel(), "gpt-6-luna");
        process.env.OMAFIT_OPENAI_TEXT_MODEL = "  gpt-4o-mini  ";
        assert.equal(resolveOpenAITextModel(), "gpt-4o-mini");
        process.env.OMAFIT_OPENAI_TEXT_MODEL = "   ";
        assert.equal(resolveOpenAITextModel(), "gpt-6-luna");
        assert.equal(resolveOpenAITextModel("gpt-6.1-terra"), "gpt-6.1-terra");
    }
    finally {
        if (previous === undefined)
            delete process.env.OMAFIT_OPENAI_TEXT_MODEL;
        else
            process.env.OMAFIT_OPENAI_TEXT_MODEL = previous;
    }
});
test("maps GPT-6 Luna to reasoning-compatible parameters", () => {
    const body = buildOpenAITextBody(request, "gpt-6-luna");
    assert.deepEqual(body, {
        model: "gpt-6-luna",
        messages: request.messages,
        max_completion_tokens: 1504,
        reasoning_effort: "low",
        response_format: { type: "json_object" },
    });
    assert.equal(request.temperature, 0.55);
    assert.equal(request.max_tokens, 480);
    const noReasoning = buildOpenAITextBody({ ...request, reasoning_effort: "none" }, "gpt-6-luna");
    assert.equal(noReasoning.temperature, 0.55);
    assert.equal(noReasoning.max_completion_tokens, 480);
    assert.equal(buildOpenAITextBody({ ...request, top_p: 0.5 }, "gpt-5-nano").top_p, undefined);
});
test("preserves GPT-4o mini parameters", () => {
    assert.deepEqual(buildOpenAITextBody(request, "gpt-4o-mini"), {
        ...request,
        model: "gpt-4o-mini",
    });
    assert.deepEqual(buildOpenAITextBody({ messages: request.messages, max_completion_tokens: 90, reasoning_effort: "low" }, "gpt-4o-mini"), {
        model: "gpt-4o-mini",
        messages: request.messages,
        max_tokens: 90,
    });
});
test("does not retry a successful primary request", async () => {
    const r = await scenario([json({ ok: true })], "gpt-6-luna");
    assert.equal(r.response.status, 200);
    assert.equal(r.calls.length, 1);
    assert.equal(r.calls[0].body.model, "gpt-6-luna");
    assert.equal(r.calls[0].headers.get("authorization"), "Bearer test-key");
    assert.equal(r.warnings.length, 0);
});
const fallbackErrors = [
    ["model not found", 404, { error: { code: "model_not_found", message: "The model does not exist" } }],
    ["404 without JSON", 404, null],
    ["model_not_found code", 400, { error: { code: "model_not_found", message: "Unavailable" } }],
    ["invalid model", 400, { error: { message: "Invalid model ID", param: "model" } }],
    ["unsupported parameter", 400, { error: { code: "unsupported_parameter", param: "max_tokens", message: "Unsupported parameter" } }],
    ["unsupported value", 400, { error: { code: "unsupported_value", param: "temperature", message: "Unsupported value" } }],
];
for (const [name, status, error] of fallbackErrors) {
    test("falls back once: " + name, async () => {
        const first = error === null ? new Response("Not found", { status }) : json(error, status);
        const r = await scenario([first, json({ choices: [] })], "gpt-6-luna");
        assert.equal(r.response.status, 200);
        assert.deepEqual(r.calls.map((c) => c.body.model), ["gpt-6-luna", "gpt-5.6-luna"]);
        assert.equal(r.calls[1].body.max_tokens, undefined);
        assert.equal(r.calls[1].body.temperature, undefined);
        assert.equal(r.calls[1].body.max_completion_tokens, 1504);
        assert.equal(r.calls[1].body.reasoning_effort, "low");
        assert.deepEqual(r.calls[1].body.response_format, { type: "json_object" });
        assert.deepEqual(r.calls[1].body.messages, request.messages);
        assert.equal(r.warnings.length, 1);
        assert.equal(r.warnings[0][0], "[openai-model] fallback");
        assert.ok(!JSON.stringify(r.warnings).includes("test-key"));
    });
}
test("returns fallback failure without a third request", async () => {
    const r = await scenario([
        json({ error: { code: "model_not_found" } }, 404),
        json({ error: { code: "model_not_found" } }, 404),
    ], "gpt-6-luna");
    assert.equal(r.response.status, 404);
    assert.equal(r.calls.length, 2);
});
test("does not repeat the same model when fallback is already selected", async () => {
    const r = await scenario([json({ error: { code: "model_not_found" } }, 404)], "gpt-5.6-luna");
    assert.equal(r.calls.length, 1);
    assert.equal(r.response.status, 404);
});
for (const [status, error] of [
    [400, { error: { code: "context_length_exceeded", message: "Too many tokens" } }],
    [401, { error: { code: "invalid_api_key", message: "Invalid API key" } }],
    [429, { error: { code: "rate_limit_exceeded", message: "Rate limit" } }],
]) {
    test("does not fall back on HTTP " + status + " unrelated to model compatibility", async () => {
        const r = await scenario([json(error, status)], "gpt-6-luna");
        assert.equal(r.calls.length, 1);
        assert.deepEqual(await r.response.json(), error);
    });
}
test("propagates network errors without retrying", async () => {
    let count = 0;
    await assert.rejects(fetchOpenAIText("test-key", request, {
        model: "gpt-6-luna",
        fetch: async () => {
            count++;
            throw new Error("network failure");
        },
    }), /network failure/);
    assert.equal(count, 1);
    assert.equal(shouldFallbackOpenAI(200, {}), false);
});
test("validate-size uses the shared helper for generation and moderation", () => {
    const source = fs.readFileSync(new URL("../supabase/functions/validate-size/index.ts", import.meta.url), "utf8");
    assert.equal((source.match(/await fetchOpenAIText\(OPENAI_API_KEY, \{/g) || []).length, 2);
    assert.ok(!source.includes("gpt-4o-mini"));
    assert.ok(!source.includes("https://api.openai.com/v1/chat/completions"));
});

test("resolves default and configured fallback", async () => {
    const prevFallback = process.env.OMAFIT_OPENAI_TEXT_MODEL_FALLBACK;
    const prevPrimary = process.env.OMAFIT_OPENAI_TEXT_MODEL;
    try {
        delete process.env.OMAFIT_OPENAI_TEXT_MODEL;
        delete process.env.OMAFIT_OPENAI_TEXT_MODEL_FALLBACK;
        assert.equal(resolveOpenAIFallbackModel(), "gpt-5.6-luna");
        process.env.OMAFIT_OPENAI_TEXT_MODEL_FALLBACK = "  ";
        assert.equal(resolveOpenAIFallbackModel(), "gpt-5.6-luna");

        process.env.OMAFIT_OPENAI_TEXT_MODEL_FALLBACK = " gpt-6.1-terra ";
        assert.equal(resolveOpenAIFallbackModel(), "gpt-6.1-terra");
        const configured = await scenario([json({}, 503), json({ ok: true })]);
        assert.deepEqual(configured.calls.map(c => c.body.model), ["gpt-6-luna", "gpt-6.1-terra"]);

        process.env.OMAFIT_OPENAI_TEXT_MODEL_FALLBACK = "gpt-4o-mini";
        const legacy = await scenario([json({}, 500), json({ ok: true })]);
        assert.equal(legacy.calls[1].body.model, "gpt-4o-mini");
        assert.equal(legacy.calls[1].body.max_tokens, 480);
        assert.equal(legacy.calls[1].body.temperature, 0.55);
    } finally {
        if (prevFallback === undefined) delete process.env.OMAFIT_OPENAI_TEXT_MODEL_FALLBACK;
        else process.env.OMAFIT_OPENAI_TEXT_MODEL_FALLBACK = prevFallback;
        if (prevPrimary === undefined) delete process.env.OMAFIT_OPENAI_TEXT_MODEL;
        else process.env.OMAFIT_OPENAI_TEXT_MODEL = prevPrimary;
    }
});

for (const status of [500, 502, 503, 504]) {
    test("falls back once on HTTP " + status, async () => {
        const r = await scenario([json({}, status), json({}, 503)], "gpt-6-luna");
        assert.deepEqual(r.calls.map(c => c.body.model), ["gpt-6-luna", "gpt-5.6-luna"]);
        assert.equal(r.response.status, 503);
        assert.equal(r.warnings.length, 1);
    });
}

test("falls back once when the primary request times out", async () => {
    const models = [];
    let primarySignal;
    const originalWarn = console.warn;
    const warnings = [];
    console.warn = (...args) => warnings.push(args);
    try {
        const response = await fetchOpenAIText("test-key", request, {
            model: "gpt-6-luna",
            fallbackModel: "gpt-5.6-luna",
            timeoutMs: 15,
            fetch: async (_url, init) => {
                const model = JSON.parse(init.body).model;
                models.push(model);
                if (model === "gpt-6-luna") {
                    primarySignal = init.signal;
                    return new Promise(() => {});
                }
                return json({ ok: true });
            },
        });
        assert.equal(response.status, 200);
        assert.deepEqual(models, ["gpt-6-luna", "gpt-5.6-luna"]);
        assert.equal(primarySignal.aborted, true);
        assert.equal(warnings[0][1].code, "timeout");
    } finally {
        console.warn = originalWarn;
    }
});

test("throws after both models time out", async () => {
    let count = 0;
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
        await assert.rejects(fetchOpenAIText("test-key", request, {
            model: "gpt-6-luna",
            fallbackModel: "gpt-5.6-luna",
            timeoutMs: 15,
            fetch: async () => {
                count++;
                return new Promise(() => {});
            },
        }), { name: "TimeoutError" });
        assert.equal(count, 2);
    } finally {
        console.warn = originalWarn;
    }
});

test("uses 12 s for primary and 20 s for fallback by default", async () => {
    const { resolveOpenAITimeouts } = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
    const names = ["OMAFIT_OPENAI_TEXT_TIMEOUT_MS", "OMAFIT_OPENAI_TEXT_FALLBACK_TIMEOUT_MS"];
    const previous = names.map(n => process.env[n]);
    const originalSetTimeout = globalThis.setTimeout;
    const originalWarn = console.warn;
    const delays = [];
    try {
        for (const n of names) delete process.env[n];
        assert.deepEqual(resolveOpenAITimeouts(), { primaryMs: 12000, fallbackMs: 20000 });

        let calls = 0;
        globalThis.setTimeout = (fn, ms, ...args) => {
            delays.push(ms);
            return originalSetTimeout(fn, 0, ...args);
        };
        console.warn = () => {};
        await assert.rejects(fetchOpenAIText("test-key", request, {
            model: "gpt-6-luna",
            fallbackModel: "gpt-5.6-luna",
            fetch: async () => {
                calls++;
                return new Promise(() => {});
            },
        }), { name: "TimeoutError" });
        globalThis.setTimeout = originalSetTimeout;
        assert.equal(calls, 2);
        assert.deepEqual(delays, [12000, 20000]);

        process.env.OMAFIT_OPENAI_TEXT_TIMEOUT_MS = " 8000 ";
        process.env.OMAFIT_OPENAI_TEXT_FALLBACK_TIMEOUT_MS = "15000";
        assert.deepEqual(resolveOpenAITimeouts(), { primaryMs: 8000, fallbackMs: 15000 });

        for (const invalid of ["", "0", "-1", "abc", "1.5", "Infinity", "999999999999"]) {
            process.env.OMAFIT_OPENAI_TEXT_TIMEOUT_MS = invalid;
            process.env.OMAFIT_OPENAI_TEXT_FALLBACK_TIMEOUT_MS = invalid;
            assert.deepEqual(resolveOpenAITimeouts(), { primaryMs: 12000, fallbackMs: 20000 });
        }
    } finally {
        globalThis.setTimeout = originalSetTimeout;
        console.warn = originalWarn;
        names.forEach((n, i) => {
            if (previous[i] === undefined) delete process.env[n];
            else process.env[n] = previous[i];
        });
    }
});

test("logs which model responded without logging request content", async () => {
    const originalLog = console.log;
    const logs = [];
    console.log = (...args) => logs.push(args);
    try {
        await scenario([json({ ok: true })], "gpt-6-luna");
        assert.equal(logs.length, 1);
        assert.equal(logs[0][0], "[openai-model] response");
        assert.equal(logs[0][1].model, "gpt-6-luna");
        assert.equal(logs[0][1].attempt, "primary");
        assert.equal(logs[0][1].status, 200);
        assert.ok(!JSON.stringify(logs).includes("test-key"));
        assert.ok(!JSON.stringify(logs).includes(request.messages[1].content));
    } finally {
        console.log = originalLog;
    }
});
