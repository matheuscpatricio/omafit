-- Rollback for 20261220200000_shopper_auth_sessions_and_rls_fix.sql

DROP TABLE IF EXISTS public.shopper_otp_rate_limits;
DROP TABLE IF EXISTS public.shopper_sessions;

DROP POLICY IF EXISTS "user_measurements_select_own" ON public.user_measurements;

CREATE POLICY "Authenticated users can view measurements from own sessions"
  ON public.user_measurements
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.tryon_sessions
      WHERE tryon_sessions.id = user_measurements.tryon_session_id
        AND (
          tryon_sessions.user_id = (SELECT auth.uid())
          OR (
            tryon_sessions.user_id IS NULL
            AND EXISTS (
              SELECT 1
              FROM public.products
              WHERE (products.id)::text = tryon_sessions.product_id
                AND products.user_id = (SELECT auth.uid())
            )
          )
        )
    )
  );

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
