/* eslint-disable @typescript-eslint/no-explicit-any */
// Run: deno test --no-config --allow-env --allow-read scripts/validate-size-slot-diversity.deno.ts
import assert from "node:assert/strict";
import { diversifySuggestedProductSlots } from "../supabase/functions/_shared/stylist-suggested-products.ts";

const SUPABASE = "https://validate-size-slot-test.invalid";
Deno.env.set("SUPABASE_URL", SUPABASE);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "local-test-service-key");
Deno.env.set("OPENAI_API_KEY", "local-test-key");

const candidates = [
  { handle: "camisa-branca", title: "Camisa Branca", garment_slot: "top" },
  { handle: "sueter-preto", title: "Suéter Preto", garment_slot: "top" },
  { handle: "camisa-azul", title: "Camisa Azul", garment_slot: "top" },
  { handle: "calca-preta", title: "Calça Preta", garment_slot: "bottom" },
  { handle: "blazer-marinho", title: "Blazer Marinho", garment_slot: "outerwear" },
];
const legacy = candidates.map(({ handle, title }) => ({ handle, title }) as any);
const initial = [
  { handle: "camisa-branca", rationale: "Combinação leve." },
  { handle: "sueter-preto", rationale: "Acrescenta textura." },
  { handle: "camisa-azul", rationale: "Traz cor ao visual." },
];

let prompts: string[] = [];
let modelProducts: any[] = initial;
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin === SUPABASE) {
    if (url.pathname.endsWith("/widget_keys")) {
      return json({ status: "active", shop_domain: "synthetic.myshopify.com", domain: "synthetic.myshopify.com" });
    }
    if (url.pathname.endsWith("/shopify_shops")) {
      return json({ plan: "growth", billing_status: "active" });
    }
    throw new Error("Unexpected simulated request: " + url.pathname);
  }
  if (url.href !== "https://api.openai.com/v1/chat/completions") {
    throw new Error("Blocked network request: " + url.origin);
  }
  const body = JSON.parse(String(init?.body || "{}"));
  const moderation = body.messages?.[0]?.content === "You are a content moderation assistant.";
  if (!moderation) prompts.push(JSON.stringify(body.messages));
  const result = moderation
    ? { is_appropriate: true, response_message: "" }
    : {
        tamanho_final: "M",
        explicacao: "Estas peças combinam com o visual.",
        coerencia: "alta",
        confianca: 0.9,
        suggested_products: modelProducts,
      };
  return json({
    model: body.model,
    choices: [{ message: { content: JSON.stringify(result) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 10 },
  });
};

let handler: ((req: Request) => Response | Promise<Response>) | undefined;
const originalServe = Deno.serve;
(Deno as any).serve = (fn: any) => {
  handler = fn;
  return {} as Deno.HttpServer;
};
await import("../supabase/functions/validate-size/index.ts");
Deno.serve = originalServe;

async function run(extra: Record<string, unknown> = {}) {
  assert.ok(handler);
  prompts = [];
  const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  try {
    console.log = console.warn = console.error = console.info = () => {};
    const response = await handler(new Request("http://localhost/validate-size", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shop_name: "Loja Sintética",
        shop_domain: "synthetic.myshopify.com",
        public_id: "test-synthetic",
        language: "pt",
        altura_cm: 175,
        peso_kg: 75,
        categoria: "upper",
        product_name: "Sobretudo Preto",
        tamanho_calculado_algoritmo: "M",
        available_sizes: ["S", "M", "L"],
        recommendation_mode: "single",
        genero: "male",
        interaction_count: 1,
        intencao_usuario: "custom_message",
        custom_message: "O que combina com esse sobretudo?",
        skip_user_message_validation: true,
        candidate_products: candidates,
        stylist_brief: { country_code: "BR", season: "winter", season_label_pt: "Inverno" },
        ...extra,
      }),
    }));
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return { result, prompt: prompts.join("\n") };
  } finally {
    Object.assign(console, saved);
  }
}

Deno.test("validates category diversity instructions in Portuguese, Spanish and English", async () => {
  const instructions: Record<string, string> = {
    pt: "DIVERSIDADE DE CATEGORIAS",
    es: "DIVERSIDAD DE CATEGORÍAS",
    en: "CATEGORY DIVERSITY",
  };
  for (const [language, instruction] of Object.entries(instructions)) {
    const { prompt, result } = await run({ language });
    assert.ok(prompt.includes("handle: camisa-branca | title: Camisa Branca | categoria: top"), prompt);
    assert.ok(prompt.includes("handle: calca-preta | title: Calça Preta | categoria: bottom"));
    assert.ok(prompt.includes(instruction));
    assert.deepEqual(result.data.suggested_products.map((p: any) => p.handle), [
      "camisa-branca",
      "calca-preta",
      "blazer-marinho",
    ]);
    assert.equal(result.data.suggested_products[0].rationale, initial[0].rationale);
    assert.notEqual(result.data.suggested_products[1].rationale, initial[1].rationale);
  }
});

Deno.test("keeps legacy behavior when candidate categories are absent", async () => {
  for (const language of ["pt", "es", "en"]) {
    const { prompt, result } = await run({ language, candidate_products: legacy });
    assert.ok(prompt.includes("- handle: camisa-branca | title: Camisa Branca"));
    assert.ok(!prompt.includes("| categoria:"));
    assert.ok(!/DIVERSIDADE DE CATEGORIAS|DIVERSIDAD DE CATEGORÍAS|CATEGORY DIVERSITY/.test(prompt));
    assert.deepEqual(result.data.suggested_products, initial);
  }
  assert.equal(diversifySuggestedProductSlots(initial, legacy), initial);
});

Deno.test("preserves distinct selections, order and count", async () => {
  modelProducts = [initial[0], { handle: "blazer-marinho", rationale: "Completa o conjunto." }];
  try {
    const { result } = await run();
    assert.deepEqual(result.data.suggested_products, modelProducts);
  } finally {
    modelProducts = initial;
  }

  const onlyTops = candidates.slice(0, 3);
  assert.deepEqual(diversifySuggestedProductSlots(initial, onlyTops), initial);

  const excluded = diversifySuggestedProductSlots(
    initial,
    candidates,
    ["calca-preta", "blazer-marinho"],
    "en",
  );
  assert.deepEqual(excluded, initial);

  const partial = diversifySuggestedProductSlots(
    initial,
    [candidates[0], candidates[1], candidates[2], { handle: "sem-categoria", garment_slot: "unknown" }, candidates[3]],
    [],
    "es",
  );
  assert.deepEqual(partial, [
    initial[0],
    { handle: "calca-preta", rationale: "Buena combinación con tu look actual." },
    initial[2],
  ]);
  assert.deepEqual(diversifySuggestedProductSlots([], candidates), []);
});

Deno.test("builds stylist prompts with style intent or exclusions and no stylist brief", async () => {
  const contexts: Record<string, string> = {
    pt: "CONTEXTO ESTRUTURADO",
    es: "CONTEXTO ESTRUCTURADO",
    en: "STRUCTURED CONTEXT",
  };
  for (const language of Object.keys(contexts)) {
    for (const missing of [undefined, null]) {
      for (const extra of [
        { style_intent: "more_formal" },
        { exclude_handles: ["camisa-azul"] },
        { style_intent: "more_casual", exclude_handles: ["camisa-azul"] },
      ]) {
        const { prompt, result } = await run({
          language,
          intencao_usuario: "custom_message",
          custom_message: "Quais peças combinam?",
          stylist_brief: missing,
          ...extra,
        });
        assert.equal(result.success, true, JSON.stringify(result));
        assert.ok(prompt.includes(contexts[language]), prompt);
        if ("style_intent" in extra) assert.ok(prompt.includes(String(extra.style_intent)));
        if ("exclude_handles" in extra) {
          assert.ok(prompt.includes("camisa-azul"));
          assert.ok(!result.data.suggested_products.some((p: any) => p.handle === "camisa-azul"));
        }
      }
    }
  }
});
