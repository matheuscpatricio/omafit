export interface OAuthAuthorizeViewParams {
  clientName: string;
  clientId: string;
  redirectUri: string;
  state: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  csrfToken: string;
  supabaseUrl?: string;
  googleLoginUrl?: string;
  appleLoginUrl?: string;
  authenticatedShopperEmailMasked?: string | null;
  errorMessage?: string | null;
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const SHARED_STYLES = `
  :root {
    --bg: #f6f0e2;
    --surface: #ffffff;
    --ink: #16100a;
    --muted: #5c5248;
    --border: #e5dccb;
    --accent: #d96845;
    --accent-hover: #c25533;
    --safe-bg: #f2f7f1;
    --safe-ink: #1f5c2e;
    --error-bg: #fdf2f0;
    --error-ink: #9b2c1c;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    background: var(--bg);
    color: var(--ink);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px 16px;
    line-height: 1.5;
  }
  .card {
    width: 100%;
    max-width: 440px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 28px 24px;
    box-shadow: 0 12px 32px rgba(22, 16, 10, 0.08);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 18px;
  }
  .brand-mark {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: var(--ink);
    color: var(--bg);
    font-weight: 700;
    font-size: 16px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .brand-name { font-weight: 700; font-size: 17px; letter-spacing: -0.02em; }
  h1 { margin: 0 0 8px; font-size: 21px; line-height: 1.25; }
  .subtitle { margin: 0 0 20px; color: var(--muted); font-size: 14px; }
  .error {
    background: var(--error-bg);
    color: var(--error-ink);
    border: 1px solid #f2c6be;
    border-radius: 10px;
    padding: 10px 12px;
    font-size: 13px;
    margin-bottom: 16px;
  }
  .oauth-stack { display: grid; gap: 10px; margin-bottom: 16px; }
  .btn {
    width: 100%;
    border-radius: 10px;
    padding: 11px 14px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid var(--border);
    background: #fff;
    color: var(--ink);
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
  }
  .btn:hover { background: #faf7f0; }
  .btn-primary {
    background: var(--ink);
    color: #fff;
    border-color: var(--ink);
  }
  .btn-primary:hover { background: #2c2116; }
  .btn-accent {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
  }
  .btn-accent:hover { background: var(--accent-hover); }
  .divider {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--muted);
    font-size: 12px;
    margin: 16px 0;
  }
  .divider::before, .divider::after {
    content: "";
    flex: 1;
    height: 1px;
    background: var(--border);
  }
  label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 5px; }
  input[type="email"], input[type="password"] {
    width: 100%;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--border);
    font-size: 14px;
    margin-bottom: 12px;
  }
  .scope-box {
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 14px;
    margin-bottom: 16px;
    background: #fcfaf5;
  }
  .scope-title { font-size: 13px; font-weight: 700; margin: 0 0 8px; }
  .scope-list { margin: 0; padding-left: 18px; font-size: 13px; color: var(--muted); }
  .scope-list li { margin-bottom: 6px; }
  .privacy-pill {
    background: var(--safe-bg);
    color: var(--safe-ink);
    border-radius: 10px;
    padding: 10px 12px;
    font-size: 12.5px;
    margin-bottom: 18px;
  }
  .actions { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .footer {
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--border);
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--muted);
  }
  .footer a { color: var(--muted); text-decoration: underline; }
`;

function renderHiddenOAuthFields(p: OAuthAuthorizeViewParams): string {
  return [
    ["client_id", p.clientId],
    ["redirect_uri", p.redirectUri],
    ["state", p.state],
    ["scope", p.scope],
    ["code_challenge", p.codeChallenge],
    ["code_challenge_method", p.codeChallengeMethod],
    ["csrf_token", p.csrfToken],
  ]
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}" />`)
    .join("\n");
}

/**
 * Renders the OAuth 2.1 Login & Consent screen for /oauth/authorize.
 * Supports Google, Apple, and non-MFA Email/Password login (required for OpenAI/Meta review demo accounts).
 */
export function renderOAuthAuthorizePage(params: OAuthAuthorizeViewParams): string {
  const clientName = escapeHtml(params.clientName || "AI Assistant");
  const errorBlock = params.errorMessage
    ? `<div class="error" role="alert">${escapeHtml(params.errorMessage)}</div>`
    : "";

  const isAuthenticated = Boolean(params.authenticatedShopperEmailMasked);

  const bodySection = !isAuthenticated
    ? `
      <h1>Sign in to Omafit</h1>
      <p class="subtitle">Connect your Omafit fit profile to <strong>${clientName}</strong> so it can recommend your ideal clothing size.</p>
      ${errorBlock}
      <div class="oauth-stack">
        ${
          params.googleLoginUrl
            ? `<a class="btn" href="${escapeHtml(params.googleLoginUrl)}">Continue with Google</a>`
            : ""
        }
        ${
          params.appleLoginUrl
            ? `<a class="btn" href="${escapeHtml(params.appleLoginUrl)}">Continue with Apple</a>`
            : ""
        }
      </div>
      <div class="divider">or sign in with email</div>
      <form method="POST" action="/oauth/authorize/login">
        ${renderHiddenOAuthFields(params)}
        <label for="email">Email</label>
        <input id="email" name="email" type="email" autocomplete="email" required placeholder="you@example.com" />
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required placeholder="••••••••" />
        <button class="btn btn-primary" type="submit">Continue</button>
      </form>
    `
    : `
      <h1>Authorize ${clientName}</h1>
      <p class="subtitle">Signed in as <strong>${escapeHtml(params.authenticatedShopperEmailMasked!)}</strong>. Review what ${clientName} can access:</p>
      ${errorBlock}
      <div class="scope-box">
        <p class="scope-title">Permissions requested (agentic_measurements_share)</p>
        <ul class="scope-list">
          <li>Read your saved body measurements &amp; fit preference to recommend clothing sizes</li>
          <li>Save updated measurements or fit feedback when you ask</li>
        </ul>
      </div>
      <div class="privacy-pill">
        <strong>Privacy guaranteed:</strong> Omafit never shares your photos, email address, phone number, or payment details with ${clientName}. Any photo sent for measurement estimation is processed only in memory and deleted immediately (never stored or used for training). You can revoke access at any time.
      </div>
      <form method="POST" action="/oauth/authorize/consent">
        ${renderHiddenOAuthFields(params)}
        <div class="actions">
          <button class="btn" type="submit" name="decision" value="deny">Deny</button>
          <button class="btn btn-accent" type="submit" name="decision" value="approve">Allow access</button>
        </div>
      </form>
    `;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Omafit — Authorize ${clientName}</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true">O</span>
      <span class="brand-name">Omafit</span>
    </div>
    ${bodySection}
    <footer class="footer">
      <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
      <a href="/terms" target="_blank" rel="noopener">Terms of Service</a>
    </footer>
  </main>
</body>
</html>`;
}

/**
 * Persists an append-only 'granted' row in public.shopper_consents for scope 'agentic_measurements_share'
 * when the shopper clicks "Allow access" on the OAuth consent screen.
 */
export async function recordAgenticConsentGranted(params: {
  supabaseUrl: string;
  serviceRoleKey: string;
  shopperId: string;
  clientId?: string;
  source?: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchFn = params.fetchImpl ?? fetch;
  const baseUrl = params.supabaseUrl.replace(/\/+$/, "");

  const res = await fetchFn(`${baseUrl}/rest/v1/shopper_consents`, {
    method: "POST",
    headers: {
      apikey: params.serviceRoleKey,
      Authorization: `Bearer ${params.serviceRoleKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify({
      shopper_id: params.shopperId,
      scope: "agentic_measurements_share",
      status: "granted",
      consent_version: "mcp-v1",
      shop_domain: "mcp.omafit.co",
      platform: "mcp",
      source: params.source ?? (params.clientId ? `oauth:${params.clientId}` : "oauth_consent_ui"),
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Failed to record agentic_measurements_share consent (${res.status}): ${body.slice(0, 200)}`);
  }
}

import type { AuthorizePageParams } from "../types.js";

/**
 * Branded Omafit OAuth 2.1 login & consent screen wired into GET /oauth/authorize.
 * Supports Google/Apple Sign-In (when Supabase Auth URL is configured) and
 * email/password login (required for OpenAI/Meta reviewer demo accounts without MFA),
 * posting directly to POST /oauth/authorize with explicit agentic_measurements_share consent.
 */
export function renderBrandedAuthorizePage(params: AuthorizePageParams): string {
  const clientName = escapeHtml(params.clientName || "AI Assistant");
  const errorBlock = params.errorMessage
    ? `<div class="error" role="alert">${escapeHtml(params.errorMessage)}</div>`
    : "";

  const supabaseBase = params.supabaseUrl ? params.supabaseUrl.replace(/\/+$/, "") : "";
  const googleUrl = supabaseBase
    ? `${supabaseBase}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(params.redirectUri)}`
    : "";
  const appleUrl = supabaseBase
    ? `${supabaseBase}/auth/v1/authorize?provider=apple&redirect_to=${encodeURIComponent(params.redirectUri)}`
    : "";

  const socialButtons =
    googleUrl || appleUrl
      ? `
      <div class="oauth-stack">
        ${googleUrl ? `<a class="btn" href="${escapeHtml(googleUrl)}">Continue with Google</a>` : ""}
        ${appleUrl ? `<a class="btn" href="${escapeHtml(appleUrl)}">Continue with Apple</a>` : ""}
      </div>
      <div class="divider">or sign in with email</div>`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Omafit — Authorize ${clientName}</title>
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true">O</span>
      <span class="brand-name">Omafit</span>
    </div>
    <h1>Connect ${clientName} to Omafit</h1>
    <p class="subtitle">Sign in to share your saved body measurements and fit preference with <strong>${clientName}</strong> for clothing size recommendations.</p>
    ${errorBlock}
    ${socialButtons}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="resource" value="${escapeHtml(params.resource || "")}" />
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="email" required placeholder="you@example.com" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required placeholder="••••••••" />
      <div class="scope-box">
        <p class="scope-title">Permissions requested (agentic_measurements_share)</p>
        <ul class="scope-list">
          <li>Read your saved body measurements &amp; fit preference to recommend sizes</li>
          <li>Save updated measurements or fit feedback when you ask</li>
        </ul>
      </div>
      <div class="privacy-pill">
        <strong>Privacy guaranteed:</strong> Omafit never shares your photos, email address, phone number, or payment details with ${clientName}.
      </div>
      <label style="display:flex;gap:8px;align-items:flex-start;font-weight:500;font-size:13px;margin-bottom:16px;">
        <input type="checkbox" name="consent_agentic_share" value="true" required style="margin-top:3px;" />
        <span>I authorize Omafit to share my measurements with connected AI shopping assistants. I can revoke access at any time.</span>
      </label>
      <div class="actions">
        <button class="btn" type="submit" name="decision" value="deny" formnovalidate>Deny</button>
        <button class="btn btn-accent" type="submit" name="decision" value="approve">Allow access</button>
      </div>
    </form>
    <footer class="footer">
      <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>
      <a href="/terms" target="_blank" rel="noopener">Terms of Service</a>
    </footer>
  </main>
</body>
</html>`;
}
