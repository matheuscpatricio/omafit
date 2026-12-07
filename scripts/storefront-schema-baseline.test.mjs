/* eslint-env node */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sqlPath = path.join(root, "supabase/schema/storefront-dependency-baseline.sql");
const sql = fs.readFileSync(sqlPath, "utf8");

assert.equal(fs.existsSync(path.join(root, "supabase/migrations/storefront-dependency-baseline.sql")), false);
assert.match(sql, /NÃO APLICAR como migration/);
assert.match(sql, /shopify_shops/);
assert.match(sql, /widget_keys/);
assert.match(sql, /widget_configurations/);
assert.match(sql, /size_charts/);
assert.match(sql, /tryon_sessions/);
assert.match(sql, /session_analytics/);
assert.match(sql, /user_measurements/);
assert.match(sql, /subscriptions/);
assert.match(sql, /get_widget_public_id_by_shop/);
assert.match(sql, /get_shop_widget_flags/);
assert.equal(/\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\b/i.test(sql), false);

const doc = fs.readFileSync(path.join(root, "docs/supabase/STOREFRONT_SCHEMA_BASELINE.md"), "utf8");
assert.match(doc, /não está em nenhum dos dois repositórios/i);

console.log("storefront schema baseline ok");
