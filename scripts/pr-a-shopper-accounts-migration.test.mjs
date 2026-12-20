import assert from 'node:assert/strict';
import fs from 'node:fs';

const upSql = fs.readFileSync(
  new URL('../supabase/migrations/20261220190000_shopper_accounts_consents.sql', import.meta.url),
  'utf8'
);
const downSql = fs.readFileSync(
  new URL('../supabase/migrations/20261220190000_shopper_accounts_consents_rollback.sql', import.meta.url),
  'utf8'
);

// Idempotency & core tables
for (const tbl of ['shoppers', 'shopper_devices', 'shopper_consents']) {
  assert.match(upSql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`));
  assert.match(upSql, new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`));
  assert.match(downSql, new RegExp(`DROP TABLE IF EXISTS public\\.${tbl};`));
}

// Existing table extensions (no duplicate profile table)
assert.match(upSql, /ALTER TABLE public\.shopper_shop_profiles\s+ADD COLUMN IF NOT EXISTS shopper_id/s);
assert.match(upSql, /ALTER TABLE public\.user_measurements\s+ADD COLUMN IF NOT EXISTS shopper_id/s);
assert.match(upSql, /ALTER TABLE public\.tryon_sessions\s+ADD COLUMN IF NOT EXISTS shopper_id/s);

// Append-only consents guard
assert.match(upSql, /REVOKE UPDATE, DELETE ON public\.shopper_consents FROM authenticated/);
assert.match(upSql, /BEFORE UPDATE OR DELETE ON public\.shopper_consents/);
assert.match(upSql, /SET search_path = public/);

// Initplan-safe RLS ((SELECT auth.uid()))
assert.match(upSql, /\(SELECT auth\.uid\(\)\)/);
assert.doesNotMatch(upSql, /=\s*auth\.uid\(\)/);

// Privacy: no photo URL column in any new table
assert.doesNotMatch(upSql, /photo_url|image_url|model_image|result_image/i);

// Versioned shopper-profile Edge Function present
const spIndex = fs.readFileSync(
  new URL('../supabase/functions/shopper-profile/index.ts', import.meta.url),
  'utf8'
);
assert.match(spIndex, /Deno\.serve/);

// No duplicate index on shoppers.auth_user_id (UNIQUE already creates one)
assert.doesNotMatch(upSql, /shoppers_auth_user_id_idx/);

// UPDATE refused even for service_role; only DELETE allowed for privileged roles
assert.match(upSql, /IF TG_OP = 'DELETE' AND \(current_user IN \('postgres', 'supabase_admin'\) OR jwt_role = 'service_role'\)/);
assert.doesNotMatch(upSql, /RETURN NEW;/);

console.log('pr-a-shopper-accounts-migration.test.mjs: OK');
