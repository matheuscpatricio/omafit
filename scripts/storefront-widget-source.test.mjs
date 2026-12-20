/* eslint-env node */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const sync = fs.readFileSync(path.join(root, "scripts/sync-storefront-widget.mjs"), "utf8");
assert.equal(sync.includes("git clone"), false);
assert.equal(sync.includes("omafit-widget.git"), false);
assert.match(sync, /storefront-widget/);

const vite = fs.readFileSync(path.join(root, "scripts/storefront-widget.vite.config.mjs"), "utf8");
assert.match(vite, /storefront-widget/);
assert.equal(vite.includes("OMAFIT_WIDGET_DIR"), false);

const entry = fs.readFileSync(path.join(root, "storefront-widget/entry.tsx"), "utf8");
assert.match(entry, /@omafit-widget\/components\/WidgetPage/);
assert.match(entry, /@omafit-widget\/components\/ShoeARWidgetPage/);
assert.match(entry, /@omafit-widget\/index\.css/);

for (const rel of [
  "storefront-widget/src/components/WidgetPage.tsx",
  "storefront-widget/src/components/ShoeARWidgetPage.tsx",
  "storefront-widget/src/index.css",
  "storefront-widget/src/workers/mediapipe.worker.ts",
  "storefront-widget/tailwind.config.js",
  "storefront-widget/postcss.config.js",
  "storefront-widget/package.json",
]) {
  assert.equal(fs.existsSync(path.join(root, rel)), true, rel);
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, "scripts/storefront-widget.manifest.json"), "utf8"));
assert.equal(manifest.source, "storefront-widget");
assert.equal(manifest.vendoredFromCommit, "6b8f690a8af0eb7376560d97b8819e1b8693535c");

console.log("storefront widget source ok");
