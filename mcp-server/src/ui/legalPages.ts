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

    <h2>1. What Data Is Shared With Connected AI Assistants</h2>
    <p>When you authorize an AI assistant (such as ChatGPT or Muse) to connect to your Omafit account via OAuth 2.1, Omafit shares <strong>only</strong> the minimum fit data required to recommend clothing and footwear sizes:</p>
    <ul>
      <li>Body measurements you chose to save (height, weight, chest, waist, hips, shoulder, inseam, foot length)</li>
      <li>Your preferred garment fit (tight, regular, or loose) and sizing calibration bias</li>
      <li>Computed size recommendations and fit explanations</li>
    </ul>

    <h2>2. What Is NEVER Shared &amp; Immediate Photo Disposal</h2>
    <p>Omafit <strong>never</strong> exposes your photos, virtual try-on images, email address, phone number, home address, or payment credentials to any AI assistant or third-party MCP client.</p>
    <p>If you choose to submit a photo for body measurement estimation (either via a compatible AI chat client or our one-time <code>/measure</code> capture link), the image is processed <strong>strictly in memory</strong> to extract numeric measurements in centimeters and <strong>deleted immediately</strong>. We never store, share, or use submitted photos for model training, and manual height/weight entry always remains available as an optional alternative.</p>

    <h2>3. Explicit Consent &amp; Instant Revocation</h2>
    <p>Access is governed by your explicit <code>agentic_measurements_share</code> consent. Every MCP tool call verifies in real time that your consent is still active. You can revoke access at any time from your connected assistant's settings or by emailing <a href="mailto:contato@omafit.co">contato@omafit.co</a>, and revocation takes effect immediately.</p>

    <h2>4. Audit Logging &amp; Retention</h2>
    <p>We keep a minimal access log (tool name, timestamp, client identifier, and status) with zero PII or photos for security and abuse prevention. You may request export or deletion of your Omafit account data at any time under LGPD (Brazil) and GDPR (EU/UK).</p>

    <h2>5. Contact</h2>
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
