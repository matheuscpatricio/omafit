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
  "_shared/tryon-provider.ts",
  "_shared/supabase-storage-sign.ts",
]) {
  assert.equal(fs.existsSync(path.join(root, "supabase/functions", name)), true, name);
}

const doc = fs.readFileSync(path.join(root, "docs/supabase/STOREFRONT_EDGE_FUNCTIONS.md"), "utf8");
assert.match(doc, /shopper-profile/);
assert.match(doc, /BILLING_INTERNAL_SECRET/);
assert.match(doc, /OMAFIT_EDGE_SECRET/);

console.log("storefront edge functions ok");
