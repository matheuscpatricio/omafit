/* eslint-env node */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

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

const require = createRequire(import.meta.url);
const ts = require("typescript");

function load(file, context, exports = {}) {
  const src = fs.readFileSync(new URL(file, import.meta.url), "utf8");
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports };
  const fn = vm.runInNewContext("(function(require, module, exports) {\n" + js + "\n})", context);
  fn((name) => {
    if (name.startsWith("jsr:@supabase/functions-js")) return {};
    if (name.includes("supabase-js")) return { createClient: () => context.db };
    if (name.endsWith("tryon-transition-log.ts")) return load("../supabase/functions/_shared/tryon-transition-log.ts", context);
    if (name.endsWith("supabase-storage-sign.ts")) return { signSupabaseStorageObjectUrlIfNeeded: async (_s, v) => v };
    if (name.endsWith("tryon-provider.ts")) return {};
    throw new Error("Unexpected import " + name);
  }, mod, mod.exports);
  return mod.exports;
}

function setup(session) {
  const warnings = [];
  const state = { handler: null, signed: 0, attached: false, queries: [] };
  const context = {
    URL, Response, Request, console: {
      log() {}, error() {},
      warn(message) { warnings.push(JSON.parse(String(message))); },
    },
    crypto: webcrypto,
    Date,
    Deno: { env: { get: () => "test" }, serve(h) { state.handler = h; } },
    db: {
      from(table) {
        const filters = {};
        const q = {
          select() { return q; },
          eq(k, v) { filters[k] = v; return q; },
          or(v) { filters.or = v; return q; },
          gte(k, v) { filters['gte_' + k] = v; return q; },
          limit(n) { filters.limit = n; return q; },
          then(resolve, reject) {
            state.queries.push({ table, ...filters });
            return Promise.resolve({ data: state.attached ? [{ id: "attached" }] : [], error: null }).then(resolve, reject);
          },
          async maybeSingle() {
            if (table === "tryon_sessions") return { data: session, error: null };
            if (table === "session_analytics") return { data: null, error: null };
            if (table === "tryon_session_public_id_rollout") return { data: { enforced_from: "2026-12-31T00:00:00Z" }, error: null };
            if (table === "widget_keys") {
              const active = filters.public_id === "wgt_pub_owner" || filters.public_id === "wgt_pub_other";
              return { data: active ? { id: "w", status: "active" } : null, error: null };
            }
            throw new Error("Unexpected table " + table);
          },
        };
        return q;
      },
      storage: {
        from() {
          return {
            async createSignedUrl() { state.signed++; return { data: { signedUrl: "https://example.test/signed" }, error: null }; },
            async createSignedUploadUrl() { return { data: { token: "token" }, error: null }; },
          };
        },
      },
    },
  };
  return { context, state, warnings };
}

const prediction = "abcdef12-3456-7890-abcd-ef1234567890";
const session = {
  id: "session", product_id: "product", fashn_status: "completed",
  result_image: "https://example.test/result", public_id: "wgt_pub_owner",
  created_at: "2027-01-01T00:00:00Z",
};
const headers = {
  referer: "https://shop.example.test/private/path?email=person@example.test",
  "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36",
};

async function statusCall(query, row = session, extraHeaders = headers) {
  const t = setup(row);
  load("../supabase/functions/tryon-status/index.ts", t.context);
  const res = await t.state.handler(new Request("https://example.test/functions/v1/tryon-status/" + prediction + query, { headers: extraHeaders }));
  return { res, body: await res.json(), warnings: t.warnings };
}

{
  const ok = await statusCall("?public_id=wgt_pub_owner");
  assert.equal(ok.res.status, 200);
  assert.equal(ok.warnings.length, 0);
  const mismatch = await statusCall("?public_id=wgt_pub_other");
  assert.equal(mismatch.res.status, 404);
  assert.equal(mismatch.warnings.length, 0);

  for (const query of ["", "?public_id=", "?public_id=%20%20"]) {
    const legacy = await statusCall(query);
    assert.equal(legacy.res.status, 200);
    assert.deepEqual(legacy.body.output, ["https://example.test/result"]);
    assert.deepEqual(legacy.warnings, [{
      event: "tryon_status_missing_public_id",
      prediction_id_prefix: "abcdef",
      origin: "https://shop.example.test",
      user_agent_family: "Chrome",
    }]);
    assert.equal(JSON.stringify(legacy.warnings).includes(prediction), false);
  }

  const missing = await statusCall("", null);
  assert.equal(missing.res.status, 404);
  const unbound = await statusCall("?public_id=wgt_pub_owner", { ...session, public_id: null });
  assert.equal(unbound.res.status, 404);
  const withOrigin = await statusCall("", session, { origin: "https://origin.example.test" });
  assert.equal(withOrigin.warnings[0].origin, "https://origin.example.test");
  assert.equal(withOrigin.warnings[0].user_agent_family, "unknown");
}

async function uploadCall(body, attached = false) {
  const t = setup(session);
  t.state.attached = attached;
  load("../supabase/functions/tryon-upload-url/index.ts", t.context);
  const res = await t.state.handler(new Request("https://example.test/functions/v1/tryon-upload-url", {
    method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  return { res, warnings: t.warnings, signed: t.state.signed, queries: JSON.parse(JSON.stringify(t.state.queries)) };
}

{
  const path = "tryon-models/123456789-abcdef.jpg";
  const ok = await uploadCall({ path, public_id: "wgt_pub_owner" });
  assert.equal(ok.res.status, 200);
  assert.equal(ok.warnings.length, 0);

  const invalid = await uploadCall({ path, public_id: "wgt_pub_unknown" });
  assert.equal(invalid.res.status, 403);
  assert.equal(invalid.signed, 0);

  const legacy = await uploadCall({ path });
  assert.equal(legacy.res.status, 200);
  assert.deepEqual(legacy.warnings, [{
    event: "tryon_upload_url_missing_public_id",
    image_folder: "tryon-models",
    image_id_prefix: "123456",
    origin: "https://shop.example.test",
    user_agent_family: "Chrome",
  }]);

  const attached = await uploadCall({ path }, true);
  assert.equal(attached.res.status, 403);
  assert.equal(attached.signed, 0);

  const badPath = await uploadCall({ path: "../private.jpg" });
  assert.equal(badPath.res.status, 500);
  assert.equal(badPath.signed, 0);

  const newUpload = await uploadCall({ mimeType: "image/jpeg" });
  assert.equal(newUpload.res.status, 400);
  const authorizedUpload = await uploadCall({ mimeType: "image/jpeg", public_id: "wgt_pub_owner" });
  assert.equal(authorizedUpload.res.status, 200);
}

{
  const timed = "tryon-models/1798459600523-abcdef.jpg";
  const filter = (path) => "model_image.ilike.%" + path + "%,result_image.ilike.%" + path + "%";
  for (const public_id of ["wgt_pub_owner", undefined]) {
    const body = public_id ? { path: timed, public_id } : { path: timed };
    const ok = await uploadCall(body);
    assert.equal(ok.res.status, 200);
    assert.deepEqual(ok.queries, [{
      table: "tryon_sessions",
      or: filter(timed),
      limit: 1,
      gte_created_at: new Date(1798459600523 - 60 * 60 * 1000).toISOString(),
    }]);
    assert.equal(ok.warnings.length, public_id ? 0 : 1);

    const attached = await uploadCall(body, true);
    assert.equal(attached.res.status, 403);
    assert.equal(attached.signed, 0);
  }

  for (const path of ["tryon-models/legacy-photo.jpg", "tryon-models/123456789-abcdef.jpg", "tryon-models/17984596005234-abcdef.jpg"]) {
    const legacy = await uploadCall({ path, public_id: "wgt_pub_owner" });
    assert.equal(legacy.res.status, 200);
    assert.deepEqual(legacy.queries, [{ table: "tryon_sessions", or: filter(path), limit: 1 }]);
    assert.equal((await uploadCall({ path, public_id: "wgt_pub_owner" }, true)).res.status, 403);
  }

  const invalid = await uploadCall({ path: timed, public_id: "wgt_pub_unknown" });
  assert.equal(invalid.res.status, 403);
  assert.deepEqual(invalid.queries, []);

  const garment = await uploadCall({ path: "tryon-garments/1798459600523-abcdef.jpg", public_id: "wgt_pub_owner" });
  assert.equal(garment.res.status, 200);
  assert.deepEqual(garment.queries, []);
}

console.log("tryon-session-scope.test.mjs: OK");
