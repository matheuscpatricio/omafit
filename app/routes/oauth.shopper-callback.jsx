import crypto from "node:crypto";
import {
  normalizeShopperOrigin,
  originMatchesShopDomain,
  verifyShopperOpenerOrigin,
} from "../shopper-opener-origin.server.js";

const SUPABASE_URL = (
  process.env.VITE_SUPABASE_URL ||
  process.env.SUPABASE_URL ||
  "https://lhkgnirolvbmomeduoaj.supabase.co"
).replace(/\/+$/, "");

function openerAllowed({ origin, shopDomain, nonce, signature }) {
  if (verifyShopperOpenerOrigin({ shopDomain, origin, nonce, signature })) return true;
  // Sem App Proxy (vitrine cujo host já é o domínio cadastrado), o host precisa coincidir.
  return !signature && originMatchesShopDomain(origin, shopDomain);
}

export const loader = async ({ request }) => {
  const url = new URL(request.url);
  const openerOrigin = normalizeShopperOrigin(url.searchParams.get("opener_origin") || "");
  const openerSignature = String(url.searchParams.get("opener_sig") || "").trim();
  const oauthNonce = String(url.searchParams.get("oauth_nonce") || "").trim();
  const publicId = String(url.searchParams.get("public_id") || "").trim();
  const shopDomain = String(url.searchParams.get("shop_domain") || "").trim();
  const deviceId = String(url.searchParams.get("device_id") || "").trim();
  const platform = String(url.searchParams.get("platform") || "shopify").trim();
  const locale = String(url.searchParams.get("locale") || "pt-BR").trim();
  const tryonSessionId = String(url.searchParams.get("tryon_session_id") || "").trim();

  const cspNonce = crypto.randomBytes(16).toString("base64");
  const supabaseOrigin = new URL(SUPABASE_URL).origin;

  const baseHeaders = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${cspNonce}'; style-src 'unsafe-inline'; connect-src ${supabaseOrigin}; frame-ancestors 'none'; base-uri 'none'`,
  };

  const allowed = openerAllowed({
    origin: openerOrigin,
    shopDomain,
    nonce: oauthNonce,
    signature: openerSignature,
  });

  if (!allowed || !openerOrigin || !oauthNonce || oauthNonce.length < 16 || !publicId || !shopDomain || !deviceId) {
    return new Response(
      `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Omafit</title></head><body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;color:#111827"><p>Sessão de login inválida. Feche esta janela e tente novamente.</p></body></html>`,
      { status: 400, headers: baseHeaders }
    );
  }

  const configJson = JSON.stringify({
    supabaseUrl: SUPABASE_URL,
    openerOrigin,
    oauthNonce,
    publicId,
    shopDomain,
    deviceId,
    platform,
    locale,
    tryonSessionId,
  }).replace(/</g, "\\u003c");

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Conectando sua conta Omafit…</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #fff; color: #111827; }
    .box { text-align: center; padding: 24px; max-width: 340px; }
    .muted { color: #6b7280; font-size: 13px; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="box">
    <p id="status">Conectando sua conta Omafit…</p>
    <p class="muted" id="sub">Você pode fechar esta janela se ela não fechar automaticamente.</p>
  </div>
  <script nonce="${cspNonce}">
    (async function () {
      const cfg = ${configJson};
      const statusEl = document.getElementById('status');
      function postToOpener(payload) {
        if (window.opener && typeof window.opener.postMessage === 'function') {
          window.opener.postMessage(payload, cfg.openerOrigin);
        }
      }
      try {
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const search = new URLSearchParams(window.location.search);
        const accessToken = hash.get('access_token') || search.get('access_token') || '';
        const errDesc = hash.get('error_description') || search.get('error_description') || hash.get('error') || search.get('error') || '';
        if (errDesc || !accessToken) {
          throw new Error(errDesc || 'Token de acesso não recebido.');
        }

        const consents = [
          { scope: 'account_profile_storage', status: 'granted', consent_version: 'v1', platform: cfg.platform, source: 'widget' }
        ];

        const resp = await fetch(cfg.supabaseUrl + '/functions/v1/shopper-account', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'oauth-exchange',
            access_token: accessToken,
            shop_domain: cfg.shopDomain,
            public_id: cfg.publicId,
            device_id: cfg.deviceId,
            platform: cfg.platform,
            locale: cfg.locale,
            tryon_session_id: cfg.tryonSessionId || null,
            consents: consents
          })
        });
        const data = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !data.session_token) {
          throw new Error(data.error || 'Falha ao concluir login.');
        }

        postToOpener({
          type: 'omafit-shopper-oauth-complete',
          oauth_nonce: cfg.oauthNonce,
          session_token: data.session_token,
          shopper: data.shopper
        });
        statusEl.textContent = 'Conta conectada!';
        setTimeout(function () { window.close(); }, 180);
      } catch (err) {
        statusEl.textContent = 'Não foi possível concluir o login.';
        postToOpener({
          type: 'omafit-shopper-oauth-error',
          oauth_nonce: cfg.oauthNonce,
          error: err && err.message ? err.message : 'oauth_error'
        });
      }
    })();
  </script>
</body>
</html>`;

  return new Response(html, { status: 200, headers: baseHeaders });
};
