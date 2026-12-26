import type { AuthorizePageParams } from "../types.js";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Minimal OAuth 2.1 login & consent page for PR-1.
 * PR-2 (feat/mcp-size-tools-ui) replaces this renderer with the branded Omafit UI
 * supporting Google/Apple OAuth + email/password reviewer demo login.
 */
export function renderDefaultAuthorizePage(params: AuthorizePageParams): string {
  const clientName = escapeHtml(params.clientName);
  const errorBlock = params.errorMessage
    ? `<p role="alert" style="color:#b42318;background:#fef3f2;padding:12px;border-radius:8px;">${escapeHtml(params.errorMessage)}</p>`
    : "";

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Autorizar ${clientName} · Omafit</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #16100a; color: #f6f0e2; margin: 0; padding: 24px; display: grid; place-items: center; min-height: 100vh; }
    main { max-width: 440px; width: 100%; background: #241a10; border: 1px solid #3d2d1d; border-radius: 16px; padding: 28px; }
    h1 { margin: 0 0 8px; font-size: 20px; }
    p { line-height: 1.5; color: #e2d8c3; font-size: 14px; }
    label { display: block; margin-top: 14px; font-size: 13px; }
    input[type="email"], input[type="password"] { width: 100%; box-sizing: border-box; margin-top: 6px; padding: 10px 12px; border-radius: 8px; border: 1px solid #4c3926; background: #16100a; color: #f6f0e2; }
    .consent { display: flex; gap: 10px; align-items: flex-start; margin-top: 16px; font-size: 13px; }
    .actions { display: flex; gap: 10px; margin-top: 20px; }
    button { flex: 1; padding: 11px 14px; border-radius: 10px; border: none; font-weight: 600; cursor: pointer; }
    button[value="approve"] { background: #d96845; color: #fff; }
    button[value="deny"] { background: #3a2b1c; color: #f6f0e2; }
  </style>
</head>
<body>
  <main>
    <h1>Conectar ${clientName} à Omafit</h1>
    <p>Ao autorizar, este agente poderá consultar suas medidas salvas e recomendar tamanhos ideais para suas compras. Nenhuma foto ou dado sensível será compartilhado.</p>
    ${errorBlock}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="resource" value="${escapeHtml(params.resource || "")}" />
      <label>E-mail da conta Omafit
        <input type="email" name="email" autocomplete="email" required />
      </label>
      <label>Senha
        <input type="password" name="password" autocomplete="current-password" required />
      </label>
      <label class="consent">
        <input type="checkbox" name="consent_agentic_share" value="true" required />
        <span>Autorizo a Omafit a compartilhar minhas medidas com agentes de compra que eu usar (compras agênticas). Posso revogar quando quiser.</span>
      </label>
      <div class="actions">
        <button type="submit" name="decision" value="deny" formnovalidate>Cancelar</button>
        <button type="submit" name="decision" value="approve">Autorizar</button>
      </div>
    </form>
  </main>
</body>
</html>`;
}

export function renderLegalRedirectHtml(title: string, targetUrl: string): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="refresh" content="0;url=${escapeHtml(targetUrl)}" />
  <title>${escapeHtml(title)} · Omafit</title>
</head>
<body>
  <p><a href="${escapeHtml(targetUrl)}">${escapeHtml(title)} — Omafit</a></p>
</body>
</html>`;
}
