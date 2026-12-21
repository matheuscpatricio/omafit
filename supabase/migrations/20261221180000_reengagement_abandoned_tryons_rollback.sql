-- Rollback for PR-E (20261221180000_reengagement_abandoned_tryons.sql)

BEGIN;

DROP POLICY IF EXISTS "reengagement_unsubscribes_select_own" ON public.reengagement_unsubscribes;

DROP TABLE IF EXISTS public.reengagement_sends;
DROP TABLE IF EXISTS public.reengagement_unsubscribes;
DROP TABLE IF EXISTS public.abandoned_tryons;
DROP TABLE IF EXISTS public.reengagement_settings;

DROP INDEX IF EXISTS public.order_analytics_omafit_shop_email_hash_idx;
DROP INDEX IF EXISTS public.order_analytics_omafit_shop_phone_hash_idx;
DROP INDEX IF EXISTS public.order_analytics_omafit_shop_shopper_idx;

ALTER TABLE IF EXISTS public.order_analytics_omafit
  DROP COLUMN IF EXISTS shopper_id,
  DROP COLUMN IF EXISTS customer_phone_hash,
  DROP COLUMN IF EXISTS customer_email_hash;

COMMIT;
