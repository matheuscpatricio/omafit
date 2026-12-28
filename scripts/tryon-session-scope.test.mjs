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

const prep = fs.readFileSync(new URL("../storefront-widget/src/services/tryonImagePrep.ts", import.meta.url), "utf8");
assert.match(prep, /public_id: options\.publicId/);

const widget = fs.readFileSync(new URL("../storefront-widget/src/components/TryOnWidget.tsx", import.meta.url), "utf8");
assert.match(widget, /tryon-status/);
assert.match(widget, /public_id=/);

console.log("tryon-session-scope.test.mjs: OK");
