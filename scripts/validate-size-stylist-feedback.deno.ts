/* eslint-disable @typescript-eslint/no-explicit-any */
// Run: deno test --no-config --no-check --allow-env --allow-net scripts/validate-size-stylist-feedback.deno.ts
import assert from "node:assert/strict";
import {
  buildConciseOpeningSizeLine,
  wantsStylistProductSuggestions,
} from "../supabase/functions/_shared/stylist-intent.ts";

const SUPABASE = "https://validate-size-feedback-test.invalid";
Deno.env.set("SUPABASE_URL", SUPABASE);
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "local-test-service-key");
Deno.env.set("OPENAI_API_KEY", "local-test-key");

const candidates = [
  { handle: "sueter-preto", title: "Suéter Preto", garment_slot: "top", price_amount: 400, currency_code: "USD" },
  { handle: "calca-alfaiataria-preta", title: "Calça Alfaiataria Preta", garment_slot: "bottom", price_amount: 230, currency_code: "USD" },
];

let capturedPrompts: string[] = [];
let mockExplicacao = "O Sobretudo Maroni Preto tem caimento estruturado e funciona muito bem com suéter fino e calça de alfaiataria em ocasiões de inverno.";
let mockSuggested: any[] = [{ handle: "sueter-preto", rationale: "Boa camada de inverno." }];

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
  if (!moderation) capturedPrompts.push(JSON.stringify(body.messages));
  const result = moderation
    ? { is_appropriate: true, response_message: "" }
    : {
        tamanho_final: "P",
        explicacao: mockExplicacao,
        coerencia: "alta",
        confianca: 0.9,
        suggested_products: mockSuggested,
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

async function callHandler(extra: Record<string, unknown> = {}) {
  assert.ok(handler);
  capturedPrompts = [];
  const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  try {
    console.log = console.warn = console.error = console.info = () => {};
    const response = await handler(new Request("http://localhost/validate-size", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shop_name: "MARONI",
        shop_domain: "synthetic.myshopify.com",
        public_id: "test-synthetic",
        language: "pt",
        altura_cm: 175,
        peso_kg: 72,
        categoria: "upper",
        product_name: "Sobretudo Maroni Preto",
        tamanho_calculado_algoritmo: "P",
        available_sizes: ["P", "M", "G"],
        recommendation_mode: "between",
        recommendation_text:
          "Entre P e M. P: fica apertado no peito, mas pode ficar bom na cintura, mas pode ficar levemente folgado no quadril. M: pode ficar bom no peito, mas pode ficar folgado na cintura e fica folgado no quadril. Para o ajuste na medida, P equilibra melhor as regiões. Uma foto de corpo inteiro, de frente e com roupa justa, deixa a recomendação mais segura.",
        genero: "male",
        interaction_count: 0,
        intencao_usuario: "consultor_outfit_inicial",
        skip_user_message_validation: true,
        candidate_products: candidates,
        ...extra,
      }),
    }));
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return { result, prompt: capturedPrompts.join("\n") };
  } finally {
    Object.assign(console, saved);
  }
}

Deno.test("plain size/fit/fabric questions do NOT trigger product suggestions (pt/es/en)", () => {
  const plainQuestions = [
    "O G não fica bom?",
    "O M fica muito largo no peito?",
    "Esse tecido esquenta muito?",
    "Qual o comprimento da manga?",
    "Tem em outra cor?",
    "¿La talla L no me queda bien?",
    "¿Esta tela es gruesa?",
    "Does size L fit me?",
    "Is the fabric stretchy?",
    "How long is the coat?",
  ];
  for (const message of plainQuestions) {
    assert.equal(
      wantsStylistProductSuggestions({ message, intencaoUsuario: "custom_message", interactionCount: 1 }),
      false,
      `Expected no suggestions for plain question: "${message}"`,
    );
  }
});

Deno.test("explicit combination/suggestion requests DO trigger product suggestions (pt/es/en)", () => {
  const explicitAsks = [
    "O que combina com esse sobretudo?",
    "Sugira uma calça para usar com ele",
    "Me recomenda outra peça para montar um look",
    "Quero algo mais formal",
    "¿Qué combina con este abrigo?",
    "Recomiéndame una prenda para usar con esto",
    "What pairs well with this overcoat?",
    "Suggest an outfit idea",
    "Show me other options to wear under this coat",
  ];
  for (const message of explicitAsks) {
    assert.equal(
      wantsStylistProductSuggestions({ message, intencaoUsuario: "custom_message", interactionCount: 1 }),
      true,
      `Expected suggestions for explicit request: "${message}"`,
    );
  }
});

Deno.test("style buttons always trigger product suggestions", () => {
  for (const styleIntent of ["more_formal", "more_casual", "other_style"]) {
    assert.equal(
      wantsStylistProductSuggestions({
        message: "Mais formal",
        styleIntent,
        intencaoUsuario: "custom_message",
        interactionCount: 1,
      }),
      true,
    );
  }
});

Deno.test("buildConciseOpeningSizeLine turns verbose MARONI between-size text into one direct line", () => {
  const maroniVerbose =
    "Entre P e M. P: fica apertado no peito, mas pode ficar bom na cintura, mas pode ficar levemente folgado no quadril. M: pode ficar bom no peito, mas pode ficar folgado na cintura e fica folgado no quadril. Para o ajuste na medida, P equilibra melhor as regiões. Uma foto de corpo inteiro, de frente e com roupa justa, deixa a recomendação mais segura.";

  assert.equal(
    buildConciseOpeningSizeLine({
      language: "pt",
      mode: "between",
      primarySize: "P",
      recommendationText: maroniVerbose,
    }),
    "Seu tamanho: P, mais ajustado no peito.",
  );
  assert.equal(
    buildConciseOpeningSizeLine({
      language: "en",
      mode: "single",
      primarySize: "M",
      recommendationText: "M: snug at the chest, good at the waist.",
    }),
    "Your size: M, slightly snugger at the chest.",
  );
  assert.equal(
    buildConciseOpeningSizeLine({
      language: "es",
      mode: "single",
      primarySize: "G",
      recommendationText: "G: queda bien en todas las zonas.",
    }),
    "Tu talla: G.",
  );
});

Deno.test("e2e: opening turn starts with concise size line, keeps garment/combo body, and returns no cards", async () => {
  const { result, prompt } = await callHandler({
    interaction_count: 0,
    intencao_usuario: "consultor_outfit_inicial",
  });
  const text: string = result.data.explicacao;
  assert.ok(text.startsWith("Seu tamanho: P, mais ajustado no peito."), text);
  assert.ok(text.includes("caimento estruturado"), "Opening message must keep garment/combo body");
  assert.ok(!text.includes("pode ficar"), "Opening message must not repeat hedging breakdown");
  assert.ok(!text.includes("foto de corpo inteiro"), "Opening message must not include photo nag");
  assert.deepEqual(result.data.suggested_products, []);
  assert.ok(prompt.includes("fale sobre a ROUPA atual"), "Opening prompt must focus on garment & combos");
});

Deno.test("e2e: plain question 'O G não fica bom?' drops all product cards even if model returns one", async () => {
  mockExplicacao = "O G tende a deixar o sobretudo mais amplo nos ombros e no tronco, então o P equilibra melhor o caimento.";
  mockSuggested = [{ handle: "sueter-preto", rationale: "Camada de inverno." }];
  const { result } = await callHandler({
    interaction_count: 1,
    intencao_usuario: "custom_message",
    custom_message: "O G não fica bom?",
  });
  assert.deepEqual(result.data.suggested_products, []);
  assert.ok(result.data.explicacao.includes("mais amplo"));
});

Deno.test("e2e: explicit combination request DOES return product cards", async () => {
  mockExplicacao = "Para combinar com o sobretudo, o Suéter Preto e a Calça Alfaiataria Preta formam um conjunto elegante.";
  mockSuggested = [
    { handle: "sueter-preto", rationale: "Camada de inverno." },
    { handle: "calca-alfaiataria-preta", rationale: "Equilibra o visual." },
  ];
  const { result } = await callHandler({
    interaction_count: 1,
    intencao_usuario: "custom_message",
    custom_message: "O que combina com esse sobretudo?",
  });
  assert.deepEqual(
    result.data.suggested_products.map((p: any) => p.handle),
    ["sueter-preto", "calca-alfaiataria-preta"],
  );
});
