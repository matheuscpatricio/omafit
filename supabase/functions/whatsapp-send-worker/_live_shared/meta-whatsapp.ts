const DEFAULT_GRAPH_VERSION = "v22.0";

export class MetaWhatsappError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly status?: number,
    public readonly retryable = false,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "MetaWhatsappError";
  }
}

function graphBase(version: string): string {
  return `https://graph.facebook.com/${version}`;
}

async function parseJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

function mapGraphError(json: Record<string, unknown>, status: number): MetaWhatsappError {
  const err = json.error as { message?: string; code?: number; error_subcode?: number } | undefined;
  const code = err?.code != null ? String(err.code) : undefined;
  const retryable = status === 429 || err?.code === 4 || err?.code === 80007;
  return new MetaWhatsappError(
    err?.message ?? `WhatsApp Graph API failed (${status})`,
    code,
    status,
    retryable,
    json,
  );
}

export async function sendTemplateMessage(
  phoneNumberId: string,
  accessToken: string,
  toE164: string,
  templateName: string,
  languageCode: string,
  components: unknown[] = [],
  version = DEFAULT_GRAPH_VERSION,
): Promise<string> {
  const body = {
    messaging_product: "whatsapp",
    to: toE164.replace(/^\+/, ""),
    type: "template",
    template: {
      name: templateName,
      language: { code: languageCode },
      components: components.length ? components : undefined,
    },
  };

  const res = await fetch(`${graphBase(version)}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const json = await parseJson(res);
  if (!res.ok) throw mapGraphError(json, res.status);

  const messages = json.messages as Array<{ id?: string }> | undefined;
  const wamid = messages?.[0]?.id;
  if (!wamid) {
    throw new MetaWhatsappError("Missing wamid in send response", undefined, res.status, false, json);
  }
  return wamid;
}

function inferImageMimeType(objectPath: string, headerMime?: string | null): string {
  const fromHeader = String(headerMime || "").split(";")[0].trim().toLowerCase();
  if (fromHeader.startsWith("image/")) return fromHeader;
  const lower = objectPath.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

/** Envia imagem para a Meta e devolve o media id (mais confiável que link externo). */
export async function uploadWhatsappMedia(
  phoneNumberId: string,
  accessToken: string,
  imageBytes: Uint8Array,
  mimeType: string,
  filename = "tryon.png",
  version = DEFAULT_GRAPH_VERSION,
): Promise<string> {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimeType);
  form.append("file", new Blob([imageBytes], { type: mimeType }), filename);

  const res = await fetch(`${graphBase(version)}/${phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  });

  const json = await parseJson(res);
  if (!res.ok) throw mapGraphError(json, res.status);

  const mediaId = typeof json.id === "string" ? json.id : "";
  if (!mediaId) {
    throw new MetaWhatsappError("Missing media id in upload response", undefined, res.status, false, json);
  }
  return mediaId;
}

export async function listTemplates(
  wabaId: string,
  accessToken: string,
  version = DEFAULT_GRAPH_VERSION,
): Promise<Array<Record<string, unknown>>> {
  const qs = new URLSearchParams({
    fields: "name,language,status,category,components,id",
    limit: "100",
  });
  const res = await fetch(`${graphBase(version)}/${wabaId}/message_templates?${qs}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const json = await parseJson(res);
  if (!res.ok) throw mapGraphError(json, res.status);
  const data = json.data as Array<Record<string, unknown>> | undefined;
  return data ?? [];
}

export async function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
): Promise<boolean> {
  if (!signatureHeader || !appSecret) return false;
  const expectedPrefix = "sha256=";
  if (!signatureHeader.startsWith(expectedPrefix)) return false;
  const received = signatureHeader.slice(expectedPrefix.length);

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const computed = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (computed.length !== received.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ received.charCodeAt(i);
  }
  return diff === 0;
}
