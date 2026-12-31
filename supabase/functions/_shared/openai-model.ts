export const DEFAULT_OPENAI_TEXT_MODEL = "gpt-6-luna";
export const FALLBACK_OPENAI_TEXT_MODEL = "gpt-5.6-luna";

const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";

function readEnv(name: string): string | undefined {
  const g = globalThis as typeof globalThis & {
    Deno?: { env: { get(name: string): string | undefined } };
    process?: { env?: Record<string, string | undefined> };
  };
  if (g.Deno?.env) return g.Deno.env.get(name);
  return g.process?.env?.[name];
}

export function resolveOpenAITextModel(configured: string | undefined = readEnv("OMAFIT_OPENAI_TEXT_MODEL")): string {
  return configured?.trim() || DEFAULT_OPENAI_TEXT_MODEL;
}

/** Modelo selecionado no carregamento do módulo; cada chamada relê a configuração. */
export const OPENAI_TEXT_MODEL = resolveOpenAITextModel();

export function resolveOpenAIFallbackModel(
  configured: string | undefined = readEnv("OMAFIT_OPENAI_TEXT_MODEL_FALLBACK"),
): string {
  return configured?.trim() || FALLBACK_OPENAI_TEXT_MODEL;
}

export interface OpenAITextRequest {
  messages: Array<{ role: string; content: string }>;
  max_tokens?: number;
  max_completion_tokens?: number;
  temperature?: number;
  top_p?: number;
  response_format?: { type: string; [key: string]: unknown };
  [key: string]: unknown;
}

function isReasoningModel(model: string): boolean {
  const m = model.toLowerCase();
  if (/chat/.test(m) && /^gpt-5/.test(m)) return false;
  return /^(gpt-[56](?:[.-]|$)|o[134](?:-|$))/.test(m);
}

export function buildOpenAITextBody(request: OpenAITextRequest, model: string): Record<string, unknown> {
  const { max_tokens, max_completion_tokens, ...rest } = request;
  const limit = max_completion_tokens ?? max_tokens;
  const body: Record<string, unknown> = { ...rest, model };

  if (isReasoningModel(model)) {
    // The storefront chat is latency-sensitive; low effort keeps reasoning for
    // styling while avoiding the slower default (medium).
    body.reasoning_effort = request.reasoning_effort ?? "low";
    if (body.reasoning_effort !== "none") {
      delete body.temperature;
      delete body.top_p;
      delete body.top_logprobs;
      delete body.logprobs;
    }
    if (limit !== undefined) {
      // Reasoning tokens count against the same output limit.
      body.max_completion_tokens = body.reasoning_effort === "none" ? limit : limit + 1024;
    }
    return body;
  }

  delete body.reasoning_effort;
  if (limit !== undefined) body.max_tokens = limit;
  return body;
}

export function shouldFallbackOpenAI(status: number, errorBody: unknown): boolean {
  if (status === 404) return true;
  if (status !== 400 && status !== 403 && status !== 422) return false;

  const err = (errorBody && typeof errorBody === "object"
    ? ((errorBody as Record<string, unknown>).error ?? errorBody)
    : {}) as Record<string, unknown> | null;
  const code = String(err?.code ?? "").toLowerCase();
  const param = String(err?.param ?? "").toLowerCase();
  const message = (typeof errorBody === "string" ? errorBody : String(err?.message ?? "")).toLowerCase();

  if (code === "model_not_found" || code === "invalid_model") return true;
  if (/invalid model|model[ _-].*(does not exist|not found|is not a valid)|unknown model|model_not_found/.test(message)) return true;
  if (status === 403) return false;
  if (param === "model" && (code === "invalid_value" || code === "unsupported_value")) return true;
  if (code === "unsupported_parameter" || code === "unsupported_value") return true;
  if (/unsupported parameter|unsupported value|unknown parameter|unrecognized request argument/.test(message)) return true;
  return /(?:is|are) not supported with this model|does not support .* with this model/.test(message);
}

const OPENAI_PRIMARY_TIMEOUT_MS = 12_000;
const OPENAI_FALLBACK_TIMEOUT_MS = 20_000;

function readTimeout(name: string, defaultMs: number): number {
  const raw = readEnv(name)?.trim();
  if (!raw || !/^\d+$/.test(raw)) return defaultMs;
  const value = Number(raw);
  // Node and Deno timers overflow above 2,147,483,647 ms.
  return Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647 ? value : defaultMs;
}

export function resolveOpenAITimeouts(): { primaryMs: number; fallbackMs: number } {
  return {
    primaryMs: readTimeout("OMAFIT_OPENAI_TEXT_TIMEOUT_MS", OPENAI_PRIMARY_TIMEOUT_MS),
    fallbackMs: readTimeout("OMAFIT_OPENAI_TEXT_FALLBACK_TIMEOUT_MS", OPENAI_FALLBACK_TIMEOUT_MS),
  };
}

class OpenAITimeoutError extends Error {
  constructor() {
    super("OpenAI request timed out");
    this.name = "TimeoutError";
  }
}

function logFallback(from: string, to: string, status: number | null, code: string | null) {
  console.warn("[openai-model] fallback", { from, to, status, code });
}

export async function fetchOpenAIText(
  apiKey: string,
  request: OpenAITextRequest,
  options: { model?: string; fallbackModel?: string; fetch?: typeof fetch; timeoutMs?: number; fallbackTimeoutMs?: number } = {},
): Promise<Response> {
  const primary = options.model ?? resolveOpenAITextModel();
  const fallback = options.fallbackModel?.trim() || resolveOpenAIFallbackModel();
  const doFetch = options.fetch ?? fetch;
  const timeouts = resolveOpenAITimeouts();
  const primaryTimeoutMs = options.timeoutMs ?? timeouts.primaryMs;
  const fallbackTimeoutMs = options.fallbackTimeoutMs ?? options.timeoutMs ?? timeouts.fallbackMs;

  const send = async (model: string, attempt: "primary" | "fallback"): Promise<Response> => {
    const timeoutMs = attempt === "primary" ? primaryTimeoutMs : fallbackTimeoutMs;
    const started = Date.now();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new OpenAITimeoutError());
        controller.abort();
      }, timeoutMs);
    });
    try {
      return await Promise.race([
        (async () => {
          const response = await doFetch(OPENAI_CHAT_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${apiKey}`,
            },
            body: JSON.stringify(buildOpenAITextBody(request, model)),
            signal: controller.signal,
          });
          // Include reading the response body in the timeout.
          const text = await response.text();
          console.log("[openai-model] response", {
            model,
            attempt,
            status: response.status,
            durationMs: Date.now() - started,
          });
          const noBody = response.status === 204 || response.status === 205 || response.status === 304;
          return new Response(noBody ? null : text, {
            status: response.status,
            statusText: response.statusText,
            headers: response.headers,
          });
        })(),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  if (primary === fallback) return await send(primary, "primary");

  let response: Response;
  try {
    response = await send(primary, "primary");
  } catch (error) {
    if (!(error instanceof OpenAITimeoutError)) throw error;
    logFallback(primary, fallback, null, "timeout");
    return await send(fallback, "fallback");
  }
  if (response.ok) return response;

  if (response.status >= 500 && response.status <= 599) {
    logFallback(primary, fallback, response.status, "server_error");
    await response.body?.cancel().catch(() => {});
    return await send(fallback, "fallback");
  }

  const text = await response.clone().text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Keep plain-text errors for classification.
  }
  if (!shouldFallbackOpenAI(response.status, parsed)) return response;

  const error = parsed && typeof parsed === "object"
    ? (parsed as { error?: { code?: unknown } }).error
    : undefined;
  logFallback(primary, fallback, response.status, typeof error?.code === "string" ? error.code : null);
  await response.body?.cancel().catch(() => {});
  return await send(fallback, "fallback");
}
