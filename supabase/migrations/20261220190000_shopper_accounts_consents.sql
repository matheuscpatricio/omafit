-- PR-A: End-user Omafit accounts, device links, and append-only consents
-- Idempotent migration; rollback in 20261220190000_shopper_accounts_consents_rollback.sql
-- Privacy rule: no photo or photo URL columns are stored in any new table.

-- 1. End-user cross-store accounts
CREATE TABLE IF NOT EXISTS public.shoppers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  email_verified_at timestamptz,
  phone_e164_encrypted text,
  phone_masked text,
  locale text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS shoppers_active_email_lower_uq
  ON public.shoppers (lower(email))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS shoppers_auth_user_id_idx
  ON public.shoppers (auth_user_id)
  WHERE auth_user_id IS NOT NULL;

-- 2. Link anonymous per-store device profiles to a verified shopper account
CREATE TABLE IF NOT EXISTS public.shopper_devices (
  shopper_id uuid NOT NULL REFERENCES public.shoppers(id) ON DELETE CASCADE,
  shop_domain text NOT NULL,
  device_id text NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_domain, device_id)
);

CREATE INDEX IF NOT EXISTS shopper_devices_shopper_id_idx
  ON public.shopper_devices (shopper_id);

-- 3. Append-only granular consents (account storage, agentic sharing, per-store reengagement)
CREATE TABLE IF NOT EXISTS public.shopper_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shopper_id uuid NOT NULL REFERENCES public.shoppers(id) ON DELETE CASCADE,
  scope text NOT NULL CHECK (scope IN (
    'account_profile_storage',
    'agentic_measurements_share',
    'merchant_reengagement_email',
    'merchant_reengagement_whatsapp'
  )),
  status text NOT NULL CHECK (status IN ('granted', 'revoked')),
  consent_version text NOT NULL,
  shop_domain text,
  platform text CHECK (platform IS NULL OR platform IN ('shopify', 'nuvemshop', 'vtex', 'omafit')),
  source text NOT NULL,
  ip_hash text,
  user_agent_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shopper_consents_lookup_idx
  ON public.shopper_consents (shopper_id, scope, shop_domain, created_at DESC);

-- Append-only guard: refuse UPDATE/DELETE on shopper_consents unless service_role/postgres
CREATE OR REPLACE FUNCTION public.prevent_shopper_consents_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF current_user IN ('postgres', 'supabase_admin') OR jwt_role = 'service_role' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'shopper_consents is append-only; insert a new revoked row instead';
END;
$$;

DROP TRIGGER IF EXISTS trg_shopper_consents_append_only ON public.shopper_consents;
CREATE TRIGGER trg_shopper_consents_append_only
  BEFORE UPDATE OR DELETE ON public.shopper_consents
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_shopper_consents_mutation();

-- 4. Extend existing tables instead of duplicating them
ALTER TABLE public.shopper_shop_profiles
  ADD COLUMN IF NOT EXISTS shopper_id uuid REFERENCES public.shoppers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS shopper_shop_profiles_shopper_id_idx
  ON public.shopper_shop_profiles (shopper_id)
  WHERE shopper_id IS NOT NULL;

ALTER TABLE public.user_measurements
  ADD COLUMN IF NOT EXISTS shopper_id uuid REFERENCES public.shoppers(id) ON DELETE SET NULL;

ALTER TABLE public.user_measurements
  ADD COLUMN IF NOT EXISTS shop_domain text;

CREATE INDEX IF NOT EXISTS user_measurements_shopper_id_idx
  ON public.user_measurements (shopper_id)
  WHERE shopper_id IS NOT NULL;

ALTER TABLE public.tryon_sessions
  ADD COLUMN IF NOT EXISTS shopper_id uuid REFERENCES public.shoppers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS tryon_sessions_shopper_id_idx
  ON public.tryon_sessions (shopper_id)
  WHERE shopper_id IS NOT NULL;

-- 5. Row Level Security
ALTER TABLE public.shoppers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shopper_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shopper_consents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.shoppers FROM anon;
REVOKE ALL ON public.shopper_devices FROM anon;
REVOKE ALL ON public.shopper_consents FROM anon;

REVOKE UPDATE, DELETE ON public.shopper_consents FROM authenticated;
GRANT SELECT, INSERT ON public.shopper_consents TO authenticated;
GRANT SELECT ON public.shoppers TO authenticated;
GRANT SELECT ON public.shopper_devices TO authenticated;

DROP POLICY IF EXISTS "shoppers_select_own" ON public.shoppers;
CREATE POLICY "shoppers_select_own"
  ON public.shoppers
  FOR SELECT
  TO authenticated
  USING (auth_user_id = (SELECT auth.uid()) AND deleted_at IS NULL);

DROP POLICY IF EXISTS "shopper_devices_select_own" ON public.shopper_devices;
CREATE POLICY "shopper_devices_select_own"
  ON public.shopper_devices
  FOR SELECT
  TO authenticated
  USING (
    shopper_id IN (
      SELECT s.id
      FROM public.shoppers s
      WHERE s.auth_user_id = (SELECT auth.uid())
        AND s.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS "shopper_consents_select_own" ON public.shopper_consents;
CREATE POLICY "shopper_consents_select_own"
  ON public.shopper_consents
  FOR SELECT
  TO authenticated
  USING (
    shopper_id IN (
      SELECT s.id
      FROM public.shoppers s
      WHERE s.auth_user_id = (SELECT auth.uid())
        AND s.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS "shopper_consents_insert_own" ON public.shopper_consents;
CREATE POLICY "shopper_consents_insert_own"
  ON public.shopper_consents
  FOR INSERT
  TO authenticated
  WITH CHECK (
    shopper_id IN (
      SELECT s.id
      FROM public.shoppers s
      WHERE s.auth_user_id = (SELECT auth.uid())
        AND s.deleted_at IS NULL
    )
  );

DROP POLICY IF EXISTS "user_measurements_shopper_select_own" ON public.user_measurements;
CREATE POLICY "user_measurements_shopper_select_own"
  ON public.user_measurements
  FOR SELECT
  TO authenticated
  USING (
    shopper_id IS NOT NULL
    AND shopper_id IN (
      SELECT s.id
      FROM public.shoppers s
      WHERE s.auth_user_id = (SELECT auth.uid())
        AND s.deleted_at IS NULL
    )
  );
