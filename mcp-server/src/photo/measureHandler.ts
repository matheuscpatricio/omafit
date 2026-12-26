import type { IncomingMessage, ServerResponse } from "node:http";
import type { FitPreference, McpDataAdapter } from "../tools/types.js";
import {
  consumeMeasureToken,
  verifyMeasureToken,
  type MeasureTokenStore,
} from "./captureToken.js";
import {
  renderMeasureCapturePage,
  renderMeasureErrorPage,
  renderMeasureSuccessPage,
} from "./measurePage.js";
import {
  decodeBase64Photo,
  estimateMeasurementsInMemory,
  MAX_PHOTO_BYTES,
} from "./photoEstimator.js";

export interface MeasureRouteDeps {
  tokenSecret: string;
  tokenStore: MeasureTokenStore;
  adapter: McpDataAdapter;
}

const MAX_UPLOAD_BODY_BYTES = Math.ceil(MAX_PHOTO_BYTES * 1.45); // base64 overhead

async function readBodyLimited(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_UPLOAD_BODY_BYTES) {
        reject(new Error("Request payload exceeds the 8 MB photo limit."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    pragma: "no-cache",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
  });
  res.end(html);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    pragma: "no-cache",
  });
  res.end(JSON.stringify(body));
}

function parseSubmitParams(raw: string, contentType: string | undefined): Record<string, string> {
  const ct = (contentType || "").toLowerCase();
  if (ct.includes("application/json")) {
    const parsed = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
    return out;
  }
  const sp = new URLSearchParams(raw);
  const out: Record<string, string> = {};
  for (const [k, v] of sp.entries()) out[k] = v;
  return out;
}

export async function handleMeasureRoute(
  req: IncomingMessage,
  res: ServerResponse,
  token: string,
  deps: MeasureRouteDeps,
): Promise<void> {
  const wantsJson = (req.headers.accept || "").includes("application/json");

  if (req.method === "GET") {
    const check = verifyMeasureToken(token, deps.tokenSecret, deps.tokenStore);
    if (!check.ok) {
      const msg =
        check.reason === "expired"
          ? "Este link de medição expirou (validade de 10 minutos)."
          : check.reason === "already_used"
            ? "Este link de medição já foi utilizado."
            : "Link de medição inválido.";
      sendHtml(res, 410, renderMeasureErrorPage("Link indisponível", msg));
      return;
    }

    const consent = await deps.adapter.hasActiveAgenticConsent(check.payload.shopperId);
    if (!consent) {
      sendHtml(
        res,
        403,
        renderMeasureErrorPage(
          "Consentimento revogado",
          "O compartilhamento de medidas com agentes (agentic_measurements_share) não está ativo nesta conta.",
        ),
      );
      return;
    }

    sendHtml(res, 200, renderMeasureCapturePage({ token }));
    return;
  }

  if (req.method === "POST") {
    const precheck = verifyMeasureToken(token, deps.tokenSecret, deps.tokenStore);
    if (!precheck.ok) {
      if (wantsJson) {
        sendJson(res, 410, { error: precheck.reason });
      } else {
        sendHtml(
          res,
          410,
          renderMeasureErrorPage("Link indisponível", "Link expirado, inválido ou já utilizado."),
        );
      }
      return;
    }

    const consent = await deps.adapter.hasActiveAgenticConsent(precheck.payload.shopperId);
    if (!consent) {
      if (wantsJson) {
        sendJson(res, 403, { error: "consent_required" });
      } else {
        sendHtml(
          res,
          403,
          renderMeasureErrorPage(
            "Consentimento revogado",
            "O compartilhamento agêntico de medidas não está ativo nesta conta.",
          ),
        );
      }
      return;
    }

    let params: Record<string, string>;
    try {
      const raw = await readBodyLimited(req);
      params = parseSubmitParams(raw, req.headers["content-type"]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid payload";
      if (wantsJson) {
        sendJson(res, 400, { error: "invalid_request", message: msg });
      } else {
        sendHtml(res, 400, renderMeasureCapturePage({ token, errorMessage: msg }));
      }
      return;
    }

    const heightCm = Number(params.height_cm);
    const weightKg = Number(params.weight_kg);
    if (!Number.isFinite(heightCm) || heightCm < 120 || heightCm > 230) {
      const msg = "Informe uma altura válida entre 120 e 230 cm.";
      if (wantsJson) sendJson(res, 400, { error: "invalid_height", message: msg });
      else sendHtml(res, 400, renderMeasureCapturePage({ token, errorMessage: msg }));
      return;
    }
    if (!Number.isFinite(weightKg) || weightKg < 30 || weightKg > 250) {
      const msg = "Informe um peso válido entre 30 e 250 kg.";
      if (wantsJson) sendJson(res, 400, { error: "invalid_weight", message: msg });
      else sendHtml(res, 400, renderMeasureCapturePage({ token, errorMessage: msg }));
      return;
    }

    const gender =
      params.gender === "male" || params.gender === "female" || params.gender === "unisex"
        ? params.gender
        : "unisex";
    const fitPref: FitPreference | undefined =
      params.fit_preference === "tight" ||
      params.fit_preference === "regular" ||
      params.fit_preference === "loose"
        ? params.fit_preference
        : undefined;

    let photoBuffer: Buffer | null = null;
    try {
      if (params.photo_base64 && params.photo_base64.trim()) {
        photoBuffer = decodeBase64Photo(params.photo_base64);
      }

      const estimated = estimateMeasurementsInMemory(
        {
          height_cm: heightCm,
          weight_kg: weightKg,
          gender,
          shoulder_to_height_ratio: params.shoulder_to_height_ratio
            ? Number(params.shoulder_to_height_ratio)
            : undefined,
          waist_to_shoulder_ratio: params.waist_to_shoulder_ratio
            ? Number(params.waist_to_shoulder_ratio)
            : undefined,
          hip_to_shoulder_ratio: params.hip_to_shoulder_ratio
            ? Number(params.hip_to_shoulder_ratio)
            : undefined,
        },
        photoBuffer,
      );

      // Consume single-use token only once input validation & estimation succeed.
      const consumed = consumeMeasureToken(token, deps.tokenSecret, deps.tokenStore);
      if (!consumed.ok) {
        if (wantsJson) sendJson(res, 410, { error: consumed.reason });
        else sendHtml(res, 410, renderMeasureErrorPage("Link indisponível", "Este link já foi utilizado."));
        return;
      }

      const updated = await deps.adapter.updateMeasurements(consumed.payload.shopperId, {
        ...estimated.measurements,
        ...(fitPref ? { fit_preference: fitPref } : {}),
      });

      await deps.adapter.logAgentAccess?.({
        shopperId: consumed.payload.shopperId,
        toolName: "measure_route_photo_capture",
        clientId: consumed.payload.clientId,
        status: "ok",
        metadata: {
          photo_provided: Boolean(estimated.image_format),
          photo_discarded: true,
          confidence_level: estimated.confidence_level,
        },
      });

      if (wantsJson) {
        sendJson(res, 200, {
          ok: true,
          photo_discarded: true,
          confidence: estimated.confidence,
          confidence_level: estimated.confidence_level,
          measurements: updated.measurements,
        });
      } else {
        sendHtml(res, 200, renderMeasureSuccessPage(updated.measurements));
      }
    } catch (err) {
      if (photoBuffer) photoBuffer.fill(0);
      const msg = err instanceof Error ? err.message : "Não foi possível processar a imagem.";
      if (wantsJson) sendJson(res, 400, { error: "photo_processing_failed", message: msg });
      else sendHtml(res, 400, renderMeasureCapturePage({ token, errorMessage: msg }));
    }
    return;
  }

  res.writeHead(405, { allow: "GET, POST" });
  res.end();
}
