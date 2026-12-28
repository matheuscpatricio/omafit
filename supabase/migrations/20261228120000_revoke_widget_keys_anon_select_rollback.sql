BEGIN;

GRANT SELECT (id, public_id, shop_domain, is_active) ON TABLE public.widget_keys TO anon;

DROP POLICY IF EXISTS "widget_keys_anon_active_read" ON public.widget_keys;
CREATE POLICY "widget_keys_anon_active_read"
  ON public.widget_keys
  FOR SELECT TO anon
  USING (is_active IS TRUE);

COMMIT;
