/* eslint-env node */
import assert from "node:assert/strict";
import fs from "node:fs";

const sql = fs.readFileSync(
  new URL("../supabase/migrations/20261228121000_prisma_session_rls.sql", import.meta.url),
  "utf8",
);
assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
assert.match(sql, /REVOKE ALL ON TABLE public\.%I FROM PUBLIC, anon, authenticated/);
assert.match(sql, /Session/);
assert.doesNotMatch(sql, /CREATE POLICY/);

console.log("prisma-session-rls.test.mjs: OK");
