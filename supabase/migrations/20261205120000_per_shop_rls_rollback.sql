-- ROLLBACK do RLS por loja. Só rode se o provador ou o admin quebrar depois
-- da migração 20261205120000_per_shop_rls.sql.
-- Isto reabre leitura e escrita anônima. É temporário. Avise antes de deixar assim.

BEGIN;

DROP POLICY IF EXISTS "widget_configurations_anon_read" ON public.widget_configurations;
DROP POLICY IF EXISTS "size_charts_anon_read" ON public.size_charts;
DROP POLICY IF EXISTS "shopify_shops_anon_plan_read" ON public.shopify_shops;
DROP POLICY IF EXISTS "widget_keys_anon_active_read" ON public.widget_keys;
DROP POLICY IF EXISTS "Public read access for widget-logos" ON storage.objects;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'session_analytics', 'tryon_sessions', 'user_measurements', 'shopify_shops',
    'widget_keys', 'widget_configurations', 'size_charts'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO anon, authenticated', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_rollback_all', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO anon, authenticated USING (true) WITH CHECK (true)',
      tbl || '_rollback_all',
      tbl
    );
  END LOOP;
END $$;

DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC, anon, authenticated', fn.sig);
  END LOOP;
END $$;

CREATE POLICY "Public read access for widget-logos"
  ON storage.objects FOR SELECT TO public
  USING (bucket_id = 'Video banner' AND (storage.foldername(name))[1] = 'widget-logos');

CREATE POLICY "Public upload access for widget-logos"
  ON storage.objects FOR INSERT TO public
  WITH CHECK (bucket_id = 'Video banner' AND (storage.foldername(name))[1] = 'widget-logos');

CREATE POLICY "Public update access for widget-logos"
  ON storage.objects FOR UPDATE TO public
  USING (bucket_id = 'Video banner' AND (storage.foldername(name))[1] = 'widget-logos')
  WITH CHECK (bucket_id = 'Video banner' AND (storage.foldername(name))[1] = 'widget-logos');

COMMIT;
