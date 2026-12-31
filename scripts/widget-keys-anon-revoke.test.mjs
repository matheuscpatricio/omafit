/* eslint-env node */
import assert from "node:assert/strict";
import fs from "node:fs";

const sql = fs.readFileSync(
  new URL("../supabase/migrations/20261228120000_revoke_widget_keys_anon_select.sql", import.meta.url),
  "utf8",
);
assert.match(sql, /REVOKE ALL ON TABLE public\.widget_keys FROM PUBLIC, anon, authenticated/);
assert.match(sql, /DROP POLICY IF EXISTS "widget_keys_anon_active_read"/);
assert.doesNotMatch(sql, /GRANT SELECT/);

const widget = fs.readFileSync(
  new URL("../extensions/omafit-theme/assets/omafit-widget.js", import.meta.url),
  "utf8",
);
assert.match(widget, /rpc\/get_widget_public_id_by_shop/);
assert.doesNotMatch(widget, /rest\/v1\/widget_keys\?/);

console.log("widget-keys-anon-revoke.test.mjs: OK");
