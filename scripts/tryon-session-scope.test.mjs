/* eslint-env node */
import assert from "node:assert/strict";
import fs from "node:fs";

const upload = fs.readFileSync(new URL("../supabase/functions/tryon-upload-url/index.ts", import.meta.url), "utf8");
assert.match(upload, /signPublicId/);
assert.match(upload, /public_id is required/);

const status = fs.readFileSync(new URL("../supabase/functions/tryon-status/index.ts", import.meta.url), "utf8");
assert.match(status, /searchParams.get\('public_id'\)/);
assert.match(status, /sessionData\.public_id/);

const tryon = fs.readFileSync(new URL("../supabase/functions/tryon/index.ts", import.meta.url), "utf8");
assert.match(tryon, /scopeKey: widgetKeyShopDomain \|\| public_id/);
assert.equal(tryon.includes("createSignedUrl(cachedOutputUrl, 86400)"), false);
assert.match(tryon, /createSignedUrl\(cachedOutputUrl, 1800\)/);

// Both tryon_sessions inserts (cache hit and normal) persist the widget public_id.
const sessionInserts = tryon.match(/\.from\('tryon_sessions'\)\s*\.insert\(/g) || [];
assert.ok(sessionInserts.length >= 2, "expected the cache-hit and normal tryon_sessions inserts");
assert.match(tryon, /fashn_prediction_id: cacheRequestId,\s*dedupe_key: dedupeKey,\s*public_id,/);
assert.match(tryon, /processing_start_time: sessionStartTime,\s*public_id,/);

// tryon-status tolerates a NULL public_id only for legacy sessions that predate the migration.
assert.match(status, /session_analytics/);
assert.match(status, /tryon_session_public_id_rollout/);
assert.match(status, /sessionCreatedAt < enforcedFrom/);

const migration = fs.readFileSync(
  new URL("../supabase/migrations/20261231120000_tryon_sessions_public_id.sql", import.meta.url),
  "utf8",
);
assert.match(migration, /ADD COLUMN IF NOT EXISTS public_id text/);
assert.match(migration, /idx_tryon_sessions_public_id/);
assert.match(migration, /a\.tryon_session_id = s\.id/);
assert.match(migration, /tryon_session_public_id_rollout/);

const prep = fs.readFileSync(new URL("../storefront-widget/src/services/tryonImagePrep.ts", import.meta.url), "utf8");
assert.match(prep, /public_id: options\.publicId/);

const widget = fs.readFileSync(new URL("../storefront-widget/src/components/TryOnWidget.tsx", import.meta.url), "utf8");
assert.match(widget, /tryon-status/);
assert.match(widget, /public_id=/);

console.log("tryon-session-scope.test.mjs: OK");
