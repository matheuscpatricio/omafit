export { headers } from "../security-headers.js";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import { runAutoWhatsappReengagement } from "../reengagement.server.js";

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function action({ request }) {
  if (request.method !== "POST") {
    return Response.json({ error: "method_not_allowed" }, { status: 405 });
  }

  const expectedSecret = String(
    process.env.OMAFIT_REENGAGEMENT_CRON_SECRET ||
      process.env.OMAFIT_WHATSAPP_PROXY_SECRET ||
      "",
  ).trim();
  if (!expectedSecret) {
    return Response.json({ error: "cron_secret_not_configured" }, { status: 503 });
  }

  const authHeader = String(request.headers.get("Authorization") || "");
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerSecret = String(request.headers.get("X-Omafit-Cron-Secret") || "").trim();
  const provided = bearer || headerSecret;

  if (!timingSafeEquals(provided, expectedSecret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const result = await runAutoWhatsappReengagement({
    shopDomain: body.shopDomain ? String(body.shopDomain) : null,
    limitPerShop: body.limitPerShop ? Number(body.limitPerShop) : 50,
  });

  return Response.json(result, { status: result.ok ? 200 : 500 });
}
