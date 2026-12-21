export { headers } from "../security-headers.js";
import {
  verifyUnsubscribeToken,
  recordReengagementUnsubscribe,
} from "../reengagement.server.js";

function renderHtml({ title, message, ok, globalUrl }) {
  const esc = (s) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const globalCta = globalUrl
    ? `<p style="margin-top:16px"><a href="${esc(globalUrl)}" style="color:#111827;text-decoration:underline">Cancelar recebimento de todas as lojas Omafit</a></p>`
    : "";

  return new Response(
    `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
  </head>
  <body style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;background:#f9fafb;color:#111827;padding:40px 16px;margin:0">
    <main style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:28px">
      <h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1>
      <p style="font-size:15px;line-height:1.5;margin:0;color:#374151">${esc(message)}</p>
      ${globalCta}
    </main>
  </body>
</html>`,
    {
      status: ok ? 200 : 400,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    },
  );
}

async function handleUnsubscribe(request, source) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") || "";
  const payload = verifyUnsubscribeToken(token);
  if (!payload) {
    return {
      ok: false,
      title: "Link inválido",
      message: "Não foi possível validar este link de descadastro.",
    };
  }

  const scopeOverride = url.searchParams.get("scope");
  const scope = scopeOverride === "global" ? "global" : payload.scope || "shop";
  const result = await recordReengagementUnsubscribe({
    shopperId: payload.shopperId || null,
    emailHash: payload.emailHash || null,
    phoneHash: payload.phoneHash || null,
    channel: scope === "global" ? "all" : payload.channel || "all",
    scope,
    shopDomain: scope === "global" ? null : payload.shopDomain || null,
    source,
  });

  if (!result.ok) {
    return {
      ok: false,
      title: "Erro ao descadastrar",
      message: "Não conseguimos registrar o seu descadastro agora. Tente novamente em instantes.",
    };
  }

  const globalUrl =
    scope === "shop"
      ? `${url.pathname}?token=${encodeURIComponent(token)}&scope=global`
      : "";

  return {
    ok: true,
    title: "Descadastro confirmado",
    message:
      scope === "global"
        ? "Você não receberá mais mensagens de reengajamento de nenhuma loja via Omafit."
        : `Você não receberá mais mensagens de reengajamento de ${payload.shopDomain || "esta loja"}.`,
    globalUrl,
  };
}

export const loader = async ({ request }) => {
  const res = await handleUnsubscribe(request, "one_click_get");
  return renderHtml(res);
};

export const action = async ({ request }) => {
  // RFC 8058 List-Unsubscribe-Post: List-Unsubscribe=One-Click
  const res = await handleUnsubscribe(request, "one_click_post");
  return new Response(JSON.stringify({ ok: res.ok }), {
    status: res.ok ? 200 : 400,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
};
