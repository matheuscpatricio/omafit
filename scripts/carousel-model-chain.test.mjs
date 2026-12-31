/* eslint-env node */
/* global globalThis */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  COPY_FALLBACK_MODEL,
  DEFAULT_COPY_MODEL,
  DEFAULT_IMAGE_MODEL,
  getCopyModelCandidates,
  isRetiredOpenAIModel,
  resolveCopyModel,
  resolveImageModel,
  resolveVisionModel,
  usesReasoningModelParams,
} from "../app/lib/openai-carousel-models.server.js";
import { generateCarouselCopy, getCarouselGeneratorStatus } from "../app/partners-carousel.server.js";
import { getImageModelLabel } from "../app/lib/carousel-image-ai.server.js";

test("copy chain is gpt-5.5 then gpt-6-luna and drops gpt-4.1 and gpt-4o-mini", () => {
  assert.equal(DEFAULT_COPY_MODEL, "gpt-5.5");
  assert.equal(COPY_FALLBACK_MODEL, "gpt-6-luna");
  assert.deepEqual(getCopyModelCandidates(""), ["gpt-5.5", "gpt-6-luna"]);
  assert.deepEqual(getCopyModelCandidates(undefined), ["gpt-5.5", "gpt-6-luna"]);
  const chain = getCopyModelCandidates("");
  assert.equal(chain.includes("gpt-4o-mini"), false);
  assert.equal(chain.includes("gpt-4.1"), false);
});

test("OPENAI_MODEL set to a model retiring before mid-2027 is ignored", () => {
  for (const model of ["gpt-4o-mini", "gpt-4o-mini-2024-07-18", "gpt-4.1", "gpt-4.1-2025-04-14", "gpt-4o"]) {
    assert.equal(isRetiredOpenAIModel(model), true, model);
    assert.equal(resolveCopyModel(model), "gpt-5.5", model);
    assert.deepEqual(getCopyModelCandidates(model), ["gpt-5.5", "gpt-6-luna"], model);
    assert.equal(resolveVisionModel(model), "gpt-5.5", model);
  }
});

test("a supported OPENAI_MODEL stays first, then the defaults", () => {
  assert.deepEqual(getCopyModelCandidates("gpt-5.6-luna"), ["gpt-5.6-luna", "gpt-5.5", "gpt-6-luna"]);
  assert.deepEqual(getCopyModelCandidates("gpt-6-luna"), ["gpt-6-luna", "gpt-5.5"]);
  assert.equal(isRetiredOpenAIModel("gpt-5.5"), false);
  assert.equal(isRetiredOpenAIModel("gpt-6-luna"), false);
});

test("image default is gpt-image-2.6-sunburst and retired image models are replaced", () => {
  assert.equal(DEFAULT_IMAGE_MODEL, "gpt-image-2.6-sunburst");
  assert.equal(resolveImageModel(""), "gpt-image-2.6-sunburst");
  assert.equal(resolveImageModel("gpt-image-1"), "gpt-image-2.6-sunburst");
  assert.equal(resolveImageModel("gpt-image-1.5"), "gpt-image-2.6-sunburst");
  assert.equal(resolveImageModel("gpt-image-2"), "gpt-image-2.6-sunburst");
  assert.equal(resolveImageModel("dall-e-3"), "gpt-image-2.6-sunburst");
  assert.equal(resolveImageModel("gpt-image-2.6-flare"), "gpt-image-2.6-flare");
  assert.equal(isRetiredOpenAIModel("gpt-image-2.6-sunburst"), false);
  assert.equal(isRetiredOpenAIModel("gpt-image-2.5-flare"), false);
});

test("gpt-6 uses the same reasoning request shape as gpt-5", () => {
  assert.equal(usesReasoningModelParams("gpt-5.5"), true);
  assert.equal(usesReasoningModelParams("gpt-6-luna"), true);
  assert.equal(usesReasoningModelParams("gpt-4.1"), false);
});

function slidesJson() {
  return JSON.stringify({
    caption: "Legenda de teste",
    slides: [
      { kind: "cover", eyebrow: "Provador na loja", title: "Veja o caimento", highlight: "Experimente antes de comprar" },
      { kind: "content", eyebrow: "No celular", title: "Abra o provador", highlight: "A peça aparece no seu corpo" },
      { kind: "cta", eyebrow: "Próximo passo", title: "Instale o widget", highlight: "Comece pelo provador virtual" },
    ],
  });
}

test("copy generation calls gpt-5.5 and falls back to gpt-6-luna, never gpt-4o-mini", async () => {
  const previousKey = process.env.OPENAI_API_KEY;
  const previousModel = process.env.OPENAI_MODEL;
  const previousImage = process.env.OPENAI_IMAGE_MODEL;
  process.env.OPENAI_API_KEY = "test-key";
  delete process.env.OPENAI_MODEL;
  delete process.env.OPENAI_IMAGE_MODEL;

  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body || "{}"));
    calls.push({ url: String(url), model: body.model, body });
    if (body.model === "gpt-5.5") {
      return new Response(JSON.stringify({ error: { message: "model unavailable" } }), { status: 503 });
    }
    if (body.model === "gpt-6-luna") {
      return new Response(JSON.stringify({ status: "completed", output_text: slidesJson() }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: "unexpected model" } }), { status: 400 });
  };

  try {
    const result = await generateCarouselCopy("Provador virtual", "Carrossel sobre experimentar roupas online");
    assert.equal(result.slides.length, 3);
    const models = [...new Set(calls.map((call) => call.model))];
    assert.deepEqual(models, ["gpt-5.5", "gpt-6-luna"]);
    const luna = calls.find((call) => call.model === "gpt-6-luna");
    assert.match(luna.url, /\/v1\/responses$/);
    assert.deepEqual(luna.body.reasoning, { effort: "none" });
    assert.equal(luna.body.max_output_tokens, 4096);
    assert.equal("temperature" in luna.body, false);

    const status = getCarouselGeneratorStatus();
    assert.equal(status.copyModel, "gpt-5.5");
    assert.equal(status.imageModel, "gpt-image-2.6-sunburst");
    assert.equal(getImageModelLabel(), "gpt-image-2.6-sunburst");
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = previousModel;
    if (previousImage === undefined) delete process.env.OPENAI_IMAGE_MODEL;
    else process.env.OPENAI_IMAGE_MODEL = previousImage;
  }
});

test("reference vision call does not send a custom temperature to gpt-5.5", () => {
  const source = fs.readFileSync(new URL("../app/lib/carousel-image-ai.server.js", import.meta.url), "utf8");
  assert.equal(source.includes("usesReasoningModelParams(resolveVisionModel())"), true);
  assert.equal(/^\s*temperature: 0\.4,/m.test(source), false);
});
