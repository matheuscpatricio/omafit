/* eslint-env node */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fn = (...parts) => fs.readFileSync(path.join(root, "supabase/functions", ...parts), "utf8");

const helper = fn("_shared/report-shopify-usage.ts");
assert.match(helper, /x-omafit-billing-secret/);
assert.match(helper, /BILLING_INTERNAL_SECRET/);
assert.match(helper, /https:\/\/omafit-production\.up\.railway\.app/);
assert.equal(helper.includes("trycloudflare"), false);
assert.equal(helper.includes("OMAFIT_EDGE_SECRET"), true);

for (const file of [
  ["tryon", "index.ts"],
  ["track-footwear-tryon", "index.ts"],
]) {
  const source = fn(...file);
  assert.match(source, /reportShopifyTryOnUsage/);
  assert.equal(source.includes("trycloudflare"), false);
  assert.match(source, /catch \(billingError\)/);
}

for (const name of [
  "tryon/index.ts",
  "tryon/mediapipe-helper.ts",
  "tryon-status/index.ts",
  "tryon-upload-url/index.ts",
  "validate-size/index.ts",
  "track-footwear-tryon/index.ts",
  "validate-footwear-chat/index.ts",
  "fit-feedback/index.ts",
  "cleanup-tryon-photos/index.ts",
  "_shared/tryon-provider.ts",
  "_shared/supabase-storage-sign.ts",
]) {
  assert.equal(fs.existsSync(path.join(root, "supabase/functions", name)), true, name);
}

assert.match(fn("_shared/supabase-storage-sign.ts"), /SIGNED_URL_TTL_SECONDS = 1800/);
assert.match(fn("tryon", "index.ts"), /createSignedUrl\(fileName, 1800\)/);
assert.match(fn("tryon", "index.ts"), /shopper-\$\{crypto\.randomUUID\(\)\}/);
assert.equal(fn("tryon", "index.ts").includes("x-forwarded-for"), false);
assert.match(fn("tryon-upload-url", "index.ts"), /createSignedUrl\(body\.path, 1800\)/);
assert.match(fn("validate-size", "index.ts"), /0\.85|entre/);
assert.match(fn("validate-footwear-chat", "index.ts"), /recommendation_mode/);
assert.equal(fn("validate-footwear-chat", "index.ts").includes("recommended_size: 'BR 39'"), false);
assert.match(fn("fit-feedback", "index.ts"), /fit_result must be small, good or large/);
assert.match(fn("cleanup-tryon-photos", "index.ts"), /cleanup_expired_tryon_photos/);
assert.match(fn("cleanup-tryon-photos", "index.ts"), /\.remove\(/);
assert.match(fn("cleanup-tryon-photos", "index.ts"), /self-hosted-results/);
assert.match(fn("tryon-upload-url", "index.ts"), /already attached to a session/);
const retentionSql = fs.readFileSync(
  path.join(root, "supabase/migrations/20261208130000_tryon_photo_retention_48h.sql"),
  "utf8",
);
assert.match(retentionSql, /SET public = false/);
assert.equal(retentionSql.includes("DELETE FROM storage.objects"), false);

const doc = fs.readFileSync(path.join(root, "docs/supabase/STOREFRONT_EDGE_FUNCTIONS.md"), "utf8");
assert.match(doc, /shopper-profile/);
assert.match(doc, /BILLING_INTERNAL_SECRET/);
assert.match(doc, /OMAFIT_EDGE_SECRET/);

assert.match(fn("cleanup-tryon-photos", "index.ts"), /CLEANUP_CRON_SECRET/);
assert.match(fn("cleanup-tryon-photos", "index.ts"), /timingSafeEqual/);
assert.match(fn("fit-feedback", "index.ts"), /Unknown or inactive shop/);
assert.match(fn("fit-feedback", "index.ts"), /Session does not belong to shop/);

console.log("storefront edge functions ok");
