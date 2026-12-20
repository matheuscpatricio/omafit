-- Rollback for 20261220190000_shopper_accounts_consents.sql

DROP POLICY IF EXISTS "user_measurements_shopper_select_own" ON public.user_measurements;
DROP POLICY IF EXISTS "shopper_consents_insert_own" ON public.shopper_consents;
DROP POLICY IF EXISTS "shopper_consents_select_own" ON public.shopper_consents;
DROP POLICY IF EXISTS "shopper_devices_select_own" ON public.shopper_devices;
DROP POLICY IF EXISTS "shoppers_select_own" ON public.shoppers;

DROP TRIGGER IF EXISTS trg_shopper_consents_append_only ON public.shopper_consents;
DROP FUNCTION IF EXISTS public.prevent_shopper_consents_mutation();

DROP INDEX IF EXISTS public.tryon_sessions_shopper_id_idx;
ALTER TABLE public.tryon_sessions DROP COLUMN IF EXISTS shopper_id;

DROP INDEX IF EXISTS public.user_measurements_shopper_id_idx;
ALTER TABLE public.user_measurements DROP COLUMN IF EXISTS shopper_id;
ALTER TABLE public.user_measurements DROP COLUMN IF EXISTS shop_domain;

DROP INDEX IF EXISTS public.shopper_shop_profiles_shopper_id_idx;
ALTER TABLE public.shopper_shop_profiles DROP COLUMN IF EXISTS shopper_id;

DROP TABLE IF EXISTS public.shopper_consents;
DROP TABLE IF EXISTS public.shopper_devices;
DROP TABLE IF EXISTS public.shoppers;
