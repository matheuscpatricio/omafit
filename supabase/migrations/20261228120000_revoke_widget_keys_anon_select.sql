-- A vitrine resolve o public_id pela RPC get_widget_public_id_by_shop.
-- A chave anon não precisa listar widget_keys.
BEGIN;

DROP POLICY IF EXISTS "widget_keys_anon_active_read" ON public.widget_keys;
REVOKE ALL ON TABLE public.widget_keys FROM PUBLIC, anon, authenticated;

COMMIT;
