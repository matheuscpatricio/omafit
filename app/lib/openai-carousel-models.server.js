/**
 * Modelos OpenAI do carrossel de parceiros.
 * Mantém só modelos sem shutdown antes de meados de 2027.
 */

export const DEFAULT_COPY_MODEL = "gpt-5.5";
export const COPY_FALLBACK_MODEL = "gpt-6-luna";
export const DEFAULT_IMAGE_MODEL = "gpt-image-2.6-sunburst";

/** Modelos com shutdown_date anterior a meados de 2027 (API GET /v1/models e página de deprecações). */
const RETIRED_BEFORE_MID_2027 = [
  /^gpt-4o-mini(?:-|$)/i,
  /^gpt-4o(?:-|$)/i,
  /^gpt-4\.1(?:-mini|-nano)?(?:-|$)/i,
  /^gpt-4\.1-mini(?:-|$)/i,
  /^gpt-4\.1-nano(?:-|$)/i,
  /^gpt-4(?:-|$)/i,
  /^gpt-3\.5/i,
  /^gpt-5(?:-mini|-nano|-pro)?(?:-|$)/i,
  /^gpt-5\.1(?:-|$)/i,
  /^gpt-5\.4-nano(?:-|$)/i,
  /^o[134](?:-|$)/i,
  /^gpt-image-1(?:\.5)?(?:-|$)/i,
  /^gpt-image-1-mini(?:-|$)/i,
  /^gpt-image-2(?:-|$)/i,
  /^chatgpt-image-latest$/i,
  /^dall-e-/i,
];

export function isRetiredOpenAIModel(model) {
  const id = String(model || "").trim();
  if (!id) return false;
  return RETIRED_BEFORE_MID_2027.some((pattern) => pattern.test(id));
}

export function resolveCopyModel(configured = process.env.OPENAI_MODEL) {
  const preferred = String(configured || "").trim();
  if (preferred && !isRetiredOpenAIModel(preferred)) return preferred;
  return DEFAULT_COPY_MODEL;
}

export function getCopyModelCandidates(configured = process.env.OPENAI_MODEL) {
  const preferred = resolveCopyModel(configured);
  return [...new Set([preferred, DEFAULT_COPY_MODEL, COPY_FALLBACK_MODEL].filter(Boolean))];
}

export function resolveImageModel(configured = process.env.OPENAI_IMAGE_MODEL) {
  const preferred = String(configured || "").trim();
  if (preferred && !isRetiredOpenAIModel(preferred)) return preferred;
  return DEFAULT_IMAGE_MODEL;
}

export function resolveVisionModel(configured = process.env.OPENAI_MODEL) {
  return resolveCopyModel(configured);
}

/** GPT-5 e GPT-6 (exceto variantes chat) usam a Responses API e parâmetros de reasoning. */
export function usesReasoningModelParams(model) {
  const id = String(model || "").trim();
  if (/chat/i.test(id) && /^gpt-5/i.test(id)) return false;
  return /^gpt-[56]/i.test(id);
}
