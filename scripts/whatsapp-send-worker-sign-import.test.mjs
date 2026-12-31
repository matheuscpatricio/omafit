import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const indexPath = join(root, "supabase/functions/whatsapp-send-worker/index.ts");
const source = readFileSync(indexPath, "utf8").replace(/\r\n/g, "\n");

const helper = "signSupabaseStorageObjectUrlIfNeeded";
const calls = [...source.matchAll(new RegExp("\\b" + helper + "\\s*\\(", "g"))];
assert.ok(calls.length > 0, helper + " should still be called by whatsapp-send-worker");

const importRe = /import\s*\{([\s\S]*?)\}\s*from\s*["']([^"']+)["']/g;
let importedFrom = null;
for (const match of source.matchAll(importRe)) {
  const names = match[1].split(",").map((part) => part.trim().split(/\s+as\s+/).pop());
  if (names.includes(helper)) importedFrom = match[2];
}

assert.equal(
  importedFrom,
  "./_live_shared/supabase-storage-sign.ts",
  helper + " is called but not imported from ./_live_shared/supabase-storage-sign.ts",
);

const signModule = readFileSync(
  join(root, "supabase/functions/whatsapp-send-worker/_live_shared/supabase-storage-sign.ts"),
  "utf8",
);
assert.match(
  signModule,
  /export\s+async\s+function\s+signSupabaseStorageObjectUrlIfNeeded\b/,
  "live shared module must export " + helper,
);

console.log("whatsapp-send-worker imports " + helper + " from the live shared module");
