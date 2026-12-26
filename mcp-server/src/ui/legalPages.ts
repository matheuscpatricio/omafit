const LEGAL_STYLES = `
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    background: #f6f0e2;
    color: #16100a;
    line-height: 1.65;
    padding: 32px 16px;
  }
  article {
    max-width: 760px;
    margin: 0 auto;
    background: #fff;
    border: 1px solid #e5dccb;
    border-radius: 16px;
    padding: 32px 28px;
  }
  h1 { margin-top: 0; font-size: 26px; }
  h2 { margin-top: 26px; font-size: 18px; }
  p, li { color: #3a322a; font-size: 15px; }
  .meta { color: #6e6357; font-size: 13px; margin-bottom: 22px; }
  a { color: #c25533; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { border: 1px solid #e5dccb; padding: 8px 10px; text-align: left; vertical-align: top; font-size: 14px; color: #3a322a; }
  th { background: #f6f0e2; }
`;

export function renderPrivacyPolicyPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Omafit MCP — Privacy Policy</title>
  <style>${LEGAL_STYLES}</style>
</head>
<body>
  <article>
    <h1>Omafit Privacy Policy (MCP &amp; AI Assistant Connector)</h1>
    <p class="meta">Effective date: December 26, 2026 · Controller: Omafit (omafit.co) · Contact: <a href="mailto:contato@omafit.co">contato@omafit.co</a></p>

    <h2>1. Categories of Personal Data We Collect</h2>
    <p>When you use the Omafit MCP connector with an AI assistant (such as ChatGPT or Muse), we process the following categories of personal data:</p>
    <ul>
      <li><strong>Account and authentication data:</strong> your account email address and authentication profile (for example, when you sign in with email/password, Google, or Apple), used to identify you and authorize the connection.</li>
      <li><strong>Body measurements:</strong> height, weight, chest, waist, hips, shoulder, inseam, and foot length, either saved by you or estimated from a photo you choose to submit.</li>
      <li><strong>Fit preferences and fit feedback:</strong> your preferred garment fit (tight, regular, or loose), sizing calibration bias, and feedback you submit about how a recommended size fit.</li>
      <li><strong>Photos for measurement estimation (optional):</strong> a photo you submit through a compatible AI chat client or our one-time <code>/measure</code> capture link. Photos are processed only in memory and discarded immediately (see Section 5).</li>
      <li><strong>Consent records:</strong> whether you granted or revoked <code>agentic_measurements_share</code>, with timestamp, consent version, and hashed IP address and user agent.</li>
      <li><strong>OAuth 2.1 authorization data:</strong> the connected client identifier, granted scopes, and hashed single-use PKCE authorization codes and access/refresh tokens.</li>
      <li><strong>Operational and security logs:</strong> tool name, timestamp, client identifier, outcome, and an internal shopper identifier, with no email, phone number, or photos.</li>
    </ul>

    <h2>2. Purposes of Use</h2>
    <ul>
      <li>Authenticate you and let you authorize an AI assistant to access your Omafit fit data.</li>
      <li>Recommend clothing and footwear sizes and explain those recommendations inside the AI assistant you chose.</li>
      <li>Estimate body measurements from an optional photo, or from height and weight you enter manually.</li>
      <li>Improve sizing calibration based on your fit preferences and feedback.</li>
      <li>Record and enforce your consent, and keep the service secure by preventing abuse and troubleshooting errors.</li>
      <li>Comply with legal obligations and respond to your data subject requests.</li>
    </ul>
    <p>We do not sell your personal data, and we never use submitted photos or your measurements to train AI models.</p>

    <h2>3. What Is Shared With Connected AI Assistants &amp; What Is NEVER Shared</h2>
    <p>When you authorize an AI assistant to connect to your Omafit account via OAuth 2.1, Omafit shares <strong>only</strong> the minimum fit data required to recommend sizes: body measurements you chose to save, your preferred garment fit and sizing calibration bias, and computed size recommendations and fit explanations.</p>
    <p>Omafit <strong>never</strong> exposes your photos, virtual try-on images, email address, phone number, home address, or payment credentials to any AI assistant or third-party MCP client.</p>
    <p>If you choose to submit a photo for body measurement estimation (either via a compatible AI chat client or our one-time <code>/measure</code> capture link), the image is processed <strong>strictly in memory</strong> to extract numeric measurements in centimeters and <strong>deleted immediately</strong>. We never store, share, or use submitted photos for model training, and manual height/weight entry always remains available as an optional alternative.</p>

    <h2>4. Categories of Recipients</h2>
    <ul>
      <li><strong>Supabase</strong> — database, authentication, and storage provider that hosts your Omafit account, measurements, consent records, OAuth records, and access logs on our behalf.</li>
      <li><strong>Railway</strong> — hosting provider that runs the Omafit MCP server (<code>mcp.omafit.co</code>).</li>
      <li><strong>The AI assistant client you choose to connect</strong> (for example, ChatGPT or Muse) — receives only the minimum fit data described in Section 3, and only while your consent is active. That assistant's own privacy policy governs how it handles the data it receives.</li>
      <li><strong>Authorities</strong> — only when required by applicable law.</li>
    </ul>
    <p>Service providers process data only to provide their services to Omafit.</p>

    <h2>5. Data Retention</h2>
    <p>We keep personal data only for as long as needed for the purposes above. The retention period for each category is:</p>
    <table>
      <thead>
        <tr><th>Data category</th><th>Retention period</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>Photos submitted via <code>/measure/:token</code> or <code>estimate_measurements_from_photo</code></td>
          <td><strong>0 seconds of storage.</strong> Processed strictly in memory and discarded immediately after measurement estimation. Photos are never written to disk, database, or object storage. Only the resulting numeric measurements (in cm) are saved.</td>
        </tr>
        <tr>
          <td>One-time <code>/measure</code> capture links</td>
          <td>Single-use and expire after 10 minutes.</td>
        </tr>
        <tr>
          <td>Saved body measurements, fit preferences, and fit feedback</td>
          <td>Retained only while your Omafit account remains active and your <code>agentic_measurements_share</code> consent is granted. Deleted when you delete your account or revoke consent, or upon request to <a href="mailto:contato@omafit.co">contato@omafit.co</a>.</td>
        </tr>
        <tr>
          <td>Account email and authentication profile</td>
          <td>Retained while your account is active, and deleted within 30 days of an account deletion request.</td>
        </tr>
        <tr>
          <td>OAuth 2.1 PKCE authorization codes</td>
          <td>Single-use and expire after 5 minutes.</td>
        </tr>
        <tr>
          <td>OAuth 2.1 access tokens</td>
          <td>Expire after 15 minutes, or immediately upon revocation.</td>
        </tr>
        <tr>
          <td>OAuth 2.1 refresh tokens</td>
          <td>Expire after 30 days, or immediately upon revocation (including when you disconnect the assistant or revoke consent).</td>
        </tr>
        <tr>
          <td>Operational and security logs (no direct identifiers; internal or hashed identifiers only)</td>
          <td>Retained for up to 90 days for abuse prevention and troubleshooting, then purged.</td>
        </tr>
      </tbody>
    </table>

    <h2>6. Explicit Consent &amp; Instant Revocation</h2>
    <p>Access is governed by your explicit <code>agentic_measurements_share</code> consent. Every MCP tool call verifies in real time that your consent is still active. You can revoke access at any time from your connected assistant's settings or by emailing <a href="mailto:contato@omafit.co">contato@omafit.co</a>, and revocation takes effect immediately.</p>

    <h2>7. Your Controls and Rights</h2>
    <p>You are in control of your data. At any time you can:</p>
    <ul>
      <li><strong>Revoke</strong> an AI assistant's access or your <code>agentic_measurements_share</code> consent, which takes effect immediately.</li>
      <li><strong>Access</strong> or export a copy of your personal data.</li>
      <li><strong>Correct</strong> your measurements or fit preferences.</li>
      <li><strong>Delete</strong> your account and personal data.</li>
      <li>Choose not to submit a photo and enter height and weight manually instead.</li>
    </ul>
    <p>To exercise any of these rights, email <a href="mailto:contato@omafit.co">contato@omafit.co</a>. We handle requests under LGPD (Brazil) and GDPR (EU/UK).</p>

    <h2>8. Contact</h2>
    <p>Questions or data subject requests: <a href="mailto:contato@omafit.co">contato@omafit.co</a> · <a href="/terms">Terms of Service</a></p>
  </article>
</body>
</html>`;
}

export function renderTermsOfServicePage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Omafit MCP — Terms of Service</title>
  <style>${LEGAL_STYLES}</style>
</head>
<body>
  <article>
    <h1>Omafit Terms of Service (MCP &amp; AI Assistant Connector)</h1>
    <p class="meta">Effective date: December 26, 2026 · Service: https://mcp.omafit.co · Contact: <a href="mailto:contato@omafit.co">contato@omafit.co</a></p>

    <h2>1. Purpose of the Service</h2>
    <p>The Omafit MCP connector allows authenticated shoppers to use their saved Omafit measurements inside compatible AI assistants to receive clothing and footwear size recommendations across Omafit partner stores and external online stores.</p>

    <h2>2. Sizing Recommendations</h2>
    <p>Size recommendations are algorithmic estimates based on the measurements you provide and the merchant's size chart. Garment cut, fabric stretch, and manufacturing tolerances vary by brand, so final purchase decisions remain yours.</p>

    <h2>3. Acceptable Use</h2>
    <p>You agree to use the connector only for personal shopping and sizing assistance, not to scrape merchant data, bypass OAuth authentication, or submit abusive or automated bulk traffic.</p>

    <h2>4. Account &amp; Consent Control</h2>
    <p>You may disconnect any AI assistant or revoke <code>agentic_measurements_share</code> consent at any time. For details on how we protect your data, see our <a href="/privacy">Privacy Policy</a>.</p>

    <h2>5. Contact</h2>
    <p>Support &amp; legal inquiries: <a href="mailto:contato@omafit.co">contato@omafit.co</a></p>
  </article>
</body>
</html>`;
}
