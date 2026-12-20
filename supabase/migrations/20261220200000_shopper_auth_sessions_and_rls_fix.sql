-- PR-B: Opaque storefront shopper sessions, OTP rate limits, and unified user_measurements SELECT policy
-- Idempotent migration; rollback in 20261220200000_shopper_auth_sessions_and_rls_fix_rollback.sql

-- 1. Unify SELECT RLS policies on public.user_measurements (eliminates multiple_permissive_policies WARN)
DROP POLICY IF EXISTS "Authenticated users can view measurements from own sessions" ON public.user_measurements;
DROP POLICY IF EXISTS "user_measurements_shopper_select_own" ON public.user_measurements;
DROP POLICY IF EXISTS "user_measurements_select_own" ON public.user_measurements;

CREATE POLICY "user_measurements_select_own"
  ON public.user_measurements
  FOR SELECT
  TO authenticated
  USING (
    (
      shopper_id IS NOT NULL
      AND shopper_id IN (
        SELECT s.id
        FROM public.shoppers s
        WHERE s.auth_user_id = (SELECT auth.uid())
          AND s.deleted_at IS NULL
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.tryon_sessions ts
      WHERE ts.id = user_measurements.tryon_session_id
        AND (
          ts.user_id = (SELECT auth.uid())
          OR (
            ts.user_id IS NULL
            AND EXISTS (
              SELECT 1
              FROM public.products p
              WHERE (p.id)::text = ts.product_id
                AND p.user_id = (SELECT auth.uid())
            )
          )
        )
    )
  );

-- 2. Short-lived opaque storefront session tokens (hash-only; never stores raw Supabase JWT in merchant storage)
CREATE TABLE IF NOT EXISTS public.shopper_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shopper_id uuid NOT NULL REFERENCES public.shoppers(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  shop_domain text NOT NULL,
  device_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shopper_sessions_shopper_id_idx
  ON public.shopper_sessions (shopper_id);

CREATE INDEX IF NOT EXISTS shopper_sessions_active_lookup_idx
  ON public.shopper_sessions (token_hash, expires_at)
  WHERE revoked_at IS NULL;

ALTER TABLE public.shopper_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shopper_sessions FROM anon, authenticated;

-- 3. Persistent OTP rate limit log (5 requests / 15 min per hashed IP or shop:device)
CREATE TABLE IF NOT EXISTS public.shopper_otp_rate_limits (
  id bigserial PRIMARY KEY,
  rate_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shopper_otp_rate_limits_key_created_idx
  ON public.shopper_otp_rate_limits (rate_key, created_at DESC);

ALTER TABLE public.shopper_otp_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shopper_otp_rate_limits FROM anon, authenticated;
