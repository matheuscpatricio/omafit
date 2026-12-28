const DEFAULT_GRAPH_VERSION = "v22.0";

export const DEFAULT_RECOVERY_TEMPLATE_NAME = "omafit_tryon_recovery_v1";
export const DEFAULT_RECOVERY_TEMPLATE_LANGUAGE = "pt_BR";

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
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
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

export function buildDefaultRecoveryTemplateDefinition(options?: {
  storeBaseUrl?: string;
  name?: string;
  language?: string;
}): Record<string, unknown> {
  const rawBase = String(options?.storeBaseUrl || "https://omafit.co")
    .trim()
    .replace(/\/+$/, "");
  const safeBase = /^https?:\/\//i.test(rawBase) ? rawBase : `https://${rawBase}`;
  const urlBase = `${safeBase}/{{1}}`;

  return {
    name: options?.name || DEFAULT_RECOVERY_TEMPLATE_NAME,
    language: options?.language || DEFAULT_RECOVERY_TEMPLATE_LANGUAGE,
    category: "MARKETING",
    components: [
      {
        type: "BODY",
        text: "Oi! Você experimentou {{1}} no provador virtual e seu tamanho recomendado foi {{2}}. {{3}} Toque no botão abaixo para ver sua peça.",
        example: {
          body_text: [[
            "Camiseta Básica Algodão",
            "M",
            "Use o cupom VOLTE10 para garantir sua peça!",
          ]],
        },
      },
      {
        type: "FOOTER",
        text: "Responda PARAR para não receber mais avisos.",
      },
      {
        type: "BUTTONS",
        buttons: [
          {
            type: "URL",
            text: "Ver produto",
            url: urlBase,
            example: [`${safeBase}/products/camiseta-basica`],
          },
        ],
      },
    ],
  };
}

export async function createMessageTemplate(
  wabaId: string,
  accessToken: string,
  definition: Record<string, unknown>,
  version = DEFAULT_GRAPH_VERSION,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${graphBase(version)}/${wabaId}/message_templates`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(definition),
  });
  const json = await parseJson(res);
  if (!res.ok) throw mapGraphError(json, res.status);
  return json;
}

export async function exchangeEmbeddedSignupCode(params: {
  code: string;
  appId: string;
  appSecret: string;
  redirectUri?: string;
  version?: string;
}): Promise<{ accessToken: string; tokenType?: string }> {
  const version = params.version || DEFAULT_GRAPH_VERSION;
  const qs = new URLSearchParams({
    client_id: params.appId,
    client_secret: params.appSecret,
    code: params.code,
  });
  if (params.redirectUri) {
    qs.set("redirect_uri", params.redirectUri);
  }
  const res = await fetch(`${graphBase(version)}/oauth/access_token?${qs.toString()}`, {
    method: "GET",
  });
  const json = await parseJson(res);
  if (!res.ok) throw mapGraphError(json, res.status);
  const accessToken = typeof json.access_token === "string" ? json.access_token.trim() : "";
  if (!accessToken) {
    throw new MetaWhatsappError("Missing access_token in OAuth exchange response", undefined, res.status, false, json);
  }
  return {
    accessToken,
    tokenType: typeof json.token_type === "string" ? json.token_type : undefined,
  };
}

export async function resolveEmbeddedSignupIds(params: {
  accessToken: string;
  appId: string;
  appSecret: string;
  wabaId?: string | null;
  phoneNumberId?: string | null;
  version?: string;
}): Promise<{ wabaId: string | null; phoneNumberId: string | null; displayPhone: string | null }> {
  const version = params.version || DEFAULT_GRAPH_VERSION;
  let wabaId = params.wabaId ? String(params.wabaId).trim() : null;
  let phoneNumberId = params.phoneNumberId ? String(params.phoneNumberId).trim() : null;
  let displayPhone: string | null = null;

  if (!wabaId) {
    const debugQs = new URLSearchParams({
      input_token: params.accessToken,
      access_token: `${params.appId}|${params.appSecret}`,
    });
    const debugRes = await fetch(`${graphBase(version)}/debug_token?${debugQs.toString()}`);
    if (debugRes.ok) {
      const debugJson = await parseJson(debugRes);
      const data = debugJson.data as {
        granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
      } | undefined;
      for (const gs of data?.granular_scopes || []) {
        if (
          (gs.scope === "whatsapp_business_management" || gs.scope === "whatsapp_business_messaging") &&
          Array.isArray(gs.target_ids) &&
          gs.target_ids.length > 0
        ) {
          wabaId = String(gs.target_ids[0]).trim() || null;
          if (wabaId) break;
        }
      }
    }
  }

  if (wabaId && !phoneNumberId) {
    const phonesRes = await fetch(
      `${graphBase(version)}/${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name&limit=10`,
      { headers: { Authorization: `Bearer ${params.accessToken}` } },
    );
    if (phonesRes.ok) {
      const phonesJson = await parseJson(phonesRes);
      const list = phonesJson.data as Array<{ id?: string; display_phone_number?: string }> | undefined;
      const first = list?.[0];
      if (first?.id) {
        phoneNumberId = String(first.id).trim();
        displayPhone = first.display_phone_number ? String(first.display_phone_number).trim() : null;
      }
    }
  }

  if (phoneNumberId && !displayPhone) {
    const metaRes = await fetch(
      `${graphBase(version)}/${phoneNumberId}?fields=display_phone_number,verified_name`,
      { headers: { Authorization: `Bearer ${params.accessToken}` } },
    );
    if (metaRes.ok) {
      const metaJson = await parseJson(metaRes);
      if (typeof metaJson.display_phone_number === "string" && metaJson.display_phone_number.trim()) {
        displayPhone = metaJson.display_phone_number.trim();
      }
    }
  }

  return { wabaId, phoneNumberId, displayPhone };
}

export async function subscribeWabaToApp(
  wabaId: string,
  accessToken: string,
  version = DEFAULT_GRAPH_VERSION,
): Promise<boolean> {
  try {
    const res = await fetch(`${graphBase(version)}/${wabaId}/subscribed_apps`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res.ok;
  } catch {
    return false;
  }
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

export interface PhoneNumberRegistrationStatus {
  status: string | null;
  platform_type: string | null;
  code_verification_status: string | null;
}

export interface RegisterPhoneNumberResult {
  registered: boolean;
  alreadyRegistered: boolean;
}

const DEFAULT_REGISTER_PIN = "123456";

/** Resolve o PIN de verificação em duas etapas (6 dígitos) usado no /register. */
export function resolveRegisterPin(pin?: string): string {
  const candidate = String(pin ?? "").trim() ||
    String(Deno.env.get("META_WHATSAPP_REGISTER_PIN") ?? "").trim() ||
    DEFAULT_REGISTER_PIN;
  if (!/^\d{6}$/.test(candidate)) {
    throw new MetaWhatsappError(
      "WhatsApp registration PIN must be exactly 6 digits",
      "invalid_register_pin",
      400,
      false,
    );
  }
  return candidate;
}

function isCloudApiConnected(meta: PhoneNumberRegistrationStatus | null): boolean {
  return Boolean(
    meta &&
      String(meta.status || "").toUpperCase() === "CONNECTED" &&
      String(meta.platform_type || "").toUpperCase() === "CLOUD_API",
  );
}

/** Lê metadados seguros de registro do número (nunca retorna token). */
export async function getPhoneNumberRegistrationStatus(
  phoneNumberId: string,
  accessToken: string,
  version = DEFAULT_GRAPH_VERSION,
): Promise<PhoneNumberRegistrationStatus> {
  const qs = new URLSearchParams({ fields: "status,platform_type,code_verification_status" });
  const res = await fetch(
    `${graphBase(version)}/${encodeURIComponent(phoneNumberId)}?${qs.toString()}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  const json = await parseJson(res);
  if (!res.ok) throw mapGraphError(json, res.status);
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  return {
    status: str(json.status),
    platform_type: str(json.platform_type),
    code_verification_status: str(json.code_verification_status),
  };
}

/**
 * Registra o número de telefone na Cloud API (POST /{phone_number_id}/register).
 * Idempotente: se o número já estiver CONNECTED na CLOUD_API, não chama /register
 * (o endpoint tem limite de 10 chamadas por número em 72h).
 */
export async function registerPhoneNumber(
  phoneNumberId: string,
  accessToken: string,
  pin?: string,
  version = DEFAULT_GRAPH_VERSION,
): Promise<RegisterPhoneNumberResult> {
  const id = String(phoneNumberId || "").trim();
  if (!id) {
    throw new MetaWhatsappError("phone_number_id is required to register", "phone_number_id_missing", 400, false);
  }

  try {
    const before = await getPhoneNumberRegistrationStatus(id, accessToken, version);
    if (isCloudApiConnected(before)) {
      return { registered: true, alreadyRegistered: true };
    }
  } catch {
    // Status indisponível: segue para o /register.
  }

  const resolvedPin = resolveRegisterPin(pin);
  const res = await fetch(`${graphBase(version)}/${encodeURIComponent(id)}/register`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", pin: resolvedPin }),
  });
  const json = await parseJson(res);
  if (res.ok) {
    return { registered: true, alreadyRegistered: false };
  }

  const err = mapGraphError(json, res.status);
  const graphErr = json.error as { message?: string; error_user_msg?: string } | undefined;
  const text = `${graphErr?.message ?? ""} ${graphErr?.error_user_msg ?? ""}`;
  if (/already\s+(been\s+)?registered/i.test(text)) {
    return { registered: true, alreadyRegistered: true };
  }

  // PIN incorreto ou outra falha: se o número já está registrado, trata como sucesso idempotente.
  try {
    const after = await getPhoneNumberRegistrationStatus(id, accessToken, version);
    if (isCloudApiConnected(after)) {
      return { registered: true, alreadyRegistered: true };
    }
  } catch {
    // mantém o erro original
  }
  throw err;
}
