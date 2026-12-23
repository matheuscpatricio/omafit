import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  deriveCurrentConsentStates,
  generateOpaqueSessionToken,
  hmacSha256Hex,
  isDisposableEmailDomain,
  maskEmail,
  NEUTRAL_OTP_RESPONSE,
  normalizeShopperEmail,
  OTP_RATE_LIMIT_MAX,
  OTP_RATE_LIMIT_WINDOW_MS,
  sha256Hex,
} from '../supabase/functions/_shared/shopper-account-utils.ts';

// 1. Email normalization & disposable domain blocking
assert.equal(normalizeShopperEmail('  User.Name@Example.COM '), 'user.name@example.com');
assert.equal(normalizeShopperEmail('not-an-email'), null);
assert.equal(isDisposableEmailDomain('foo@mailinator.com'), true);
assert.equal(isDisposableEmailDomain('foo@gmail.com'), false);
assert.equal(maskEmail('matheus@gmail.com'), 'ma***@gmail.com');

// 2. Opaque token & hashing
const tok1 = generateOpaqueSessionToken();
const tok2 = generateOpaqueSessionToken();
assert.match(tok1, /^omf_ses_[A-Za-z0-9_-]{40,}$/);
assert.notEqual(tok1, tok2);
const h1 = await sha256Hex(tok1);
assert.equal(h1.length, 64);
const ipHash = await hmacSha256Hex('secret', '127.0.0.1');
assert.equal(ipHash.length, 64);
assert.notEqual(ipHash, '127.0.0.1');

// 3. Rate limit constants & neutral OTP response
assert.equal(OTP_RATE_LIMIT_MAX, 5);
assert.equal(OTP_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000);
assert.equal(NEUTRAL_OTP_RESPONSE.ok, true);
assert.equal(NEUTRAL_OTP_RESPONSE.status, 'pending_verification');

// 4. Granular consent derivation (latest append-only row per scope + shop_domain)
const derived = deriveCurrentConsentStates([
  {
    scope: 'account_profile_storage',
    status: 'granted',
    consent_version: 'v1',
    shop_domain: null,
    created_at: '2026-12-20T10:00:00Z',
  },
  {
    scope: 'agentic_measurements_share',
    status: 'granted',
    consent_version: 'v1',
    shop_domain: null,
    created_at: '2026-12-20T10:01:00Z',
  },
  {
    scope: 'agentic_measurements_share',
    status: 'revoked',
    consent_version: 'v1',
    shop_domain: null,
    created_at: '2026-12-20T10:05:00Z',
  },
]);
const byScope = Object.fromEntries(derived.map((d) => [d.scope, d.status]));
assert.equal(byScope.account_profile_storage, 'granted');
assert.equal(byScope.agentic_measurements_share, 'revoked');

// 5. Migration SQL & rollback checks
const upSql = fs.readFileSync(
  new URL('../supabase/migrations/20261220200000_shopper_auth_sessions_and_rls_fix.sql', import.meta.url),
  'utf8'
);
const downSql = fs.readFileSync(
  new URL('../supabase/migrations/20261220200000_shopper_auth_sessions_and_rls_fix_rollback.sql', import.meta.url),
  'utf8'
);

assert.match(upSql, /DROP POLICY IF EXISTS "Authenticated users can view measurements from own sessions"/);
assert.match(upSql, /DROP POLICY IF EXISTS "user_measurements_shopper_select_own"/);
assert.match(upSql, /CREATE POLICY "user_measurements_select_own"/);
assert.match(upSql, /CREATE TABLE IF NOT EXISTS public\.shopper_sessions/);
assert.match(upSql, /CREATE TABLE IF NOT EXISTS public\.shopper_otp_rate_limits/);
assert.match(upSql, /ALTER TABLE public\.shopper_sessions ENABLE ROW LEVEL SECURITY/);
assert.match(upSql, /ALTER TABLE public\.shopper_otp_rate_limits ENABLE ROW LEVEL SECURITY/);
assert.doesNotMatch(upSql, /=\s*auth\.uid\(\)/);
assert.match(downSql, /DROP TABLE IF EXISTS public\.shopper_sessions;/);
assert.match(downSql, /DROP TABLE IF EXISTS public\.shopper_otp_rate_limits;/);

// 6. Edge Function security contract checks
const fnSrc = fs.readFileSync(
  new URL('../supabase/functions/shopper-account/index.ts', import.meta.url),
  'utf8'
);
assert.match(fnSrc, /NEUTRAL_OTP_RESPONSE/);
assert.match(fnSrc, /rate_limit_exceeded/);
assert.match(fnSrc, /generateOpaqueSessionToken/);
assert.doesNotMatch(fnSrc, /access_token:\s*verifyData\.session/);

// 7. Google One Tap / FedCM inline OAuth contract checks
assert.match(fnSrc, /GOOGLE_OAUTH_CLIENT_ID/);
assert.match(fnSrc, /googleClientId/);
assert.match(fnSrc, /action === "oauth-id-token"/);
assert.match(fnSrc, /signInWithIdToken/);
assert.match(fnSrc, /extractGoogleShopperFirstName/);
assert.match(fnSrc, /upsertVerifiedShopperAndCreateSession/);
assert.doesNotMatch(fnSrc, /signInData.session.access_token/);

const widgetLoaderSrc = fs.readFileSync(
  new URL('../extensions/omafit-theme/assets/omafit-widget.js', import.meta.url),
  'utf8'
);
assert.match(widgetLoaderSrc, /identity-credentials-get/);

// 8. Railway /oauth/google-fedcm bridge route contract checks
const fedcmRouteSrc = fs.readFileSync(
  new URL('../app/routes/oauth.google-fedcm.jsx', import.meta.url),
  'utf8'
);
assert.match(fedcmRouteSrc, /export const loader = async/);
assert.match(fedcmRouteSrc, /"Content-Type":\s*"text\/html; charset=utf-8"/);
assert.doesNotMatch(fedcmRouteSrc, /X-Frame-Options/i);
assert.match(fedcmRouteSrc, /frame-ancestors \*/);
assert.match(fedcmRouteSrc, /https:\/\/accounts\.google\.com\/gsi\/client/);
assert.match(fedcmRouteSrc, /use_fedcm_for_prompt:\s*true/);
assert.match(fedcmRouteSrc, /omafit-google-fedcm-start/);
assert.match(fedcmRouteSrc, /omafit-google-fedcm-result/);
assert.match(fedcmRouteSrc, /omafit-google-fedcm-displayed/);

console.log('pr-b-shopper-account.test.mjs: OK');
