/* eslint-env node */
import assert from "node:assert/strict";
import fs from "node:fs";

const sql = fs.readFileSync(
  new URL("../supabase/migrations/20261205120000_per_shop_rls.sql", import.meta.url),
  "utf8",
);
const withoutComments = sql
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");

assert.match(withoutComments, /ENABLE ROW LEVEL SECURITY/);
assert.match(withoutComments, /REVOKE ALL ON FUNCTION/);
assert.match(withoutComments, /get_widget_public_id_by_shop/);
assert.match(withoutComments, /GRANT SELECT \(id, public_id, shop_domain, is_active\)/);
assert.doesNotMatch(withoutComments, /USING \(true\)/i);
assert.doesNotMatch(withoutComments, /WITH CHECK \(true\)/i);
assert.match(withoutComments, /widget-logos/);
assert.doesNotMatch(withoutComments, /FOR INSERT TO anon/i);
assert.doesNotMatch(withoutComments, /FOR UPDATE TO anon/i);
assert.doesNotMatch(withoutComments, /FOR DELETE TO anon/i);

const rollback = fs.readFileSync(
  new URL("../supabase/migrations/20261205120000_per_shop_rls_rollback.sql", import.meta.url),
  "utf8",
);
assert.match(rollback, /ROLLBACK/);
assert.match(rollback, /_rollback_all/);

console.log("rls migration sql ok");
