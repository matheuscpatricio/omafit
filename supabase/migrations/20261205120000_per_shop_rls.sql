-- Omafit: RLS por loja. Idempotente. Rode uma vez no SQL Editor do projeto
-- apontado por SUPABASE_URL na Railway.
--
-- O servidor (service role) continua lendo e gravando. A chave anon do widget
-- só lê configuração pública, tabela de medidas da loja, plano/status e o
-- public_id. Não grava, e não lê a coluna widget_keys.key.
--
-- Se o provador quebrar depois disto, rode o arquivo de rollback ao lado
-- e me avise. O rollback reabre o buraco de propósito.

BEGIN;

ALTER TABLE IF EXISTS public.session_analytics ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.tryon_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.user_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.shopify_shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.widget_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.widget_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.size_charts ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.size_chart_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.ar_eyewear_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.widget_email_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.shop_klaviyo_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.whatsapp_message_billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.order_analytics_omafit ENABLE ROW LEVEL SECURITY;

-- Tira políticas abertas (USING true / WITH CHECK true) das tabelas de loja.
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname, tablename
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'session_analytics', 'tryon_sessions', 'user_measurements', 'shopify_shops',
        'widget_keys', 'widget_configurations', 'size_charts', 'size_chart_entries',
        'ar_eyewear_assets', 'widget_email_leads', 'shop_klaviyo_connections',
        'whatsapp_message_billing_events', 'order_analytics_omafit'
      )
      AND (
        COALESCE(qual, '') IN ('true', '(true)')
        OR COALESCE(with_check, '') IN ('true', '(true)')
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Allow public read on widget_keys" ON public.widget_keys;
DROP POLICY IF EXISTS "widget_keys_anon_active_read" ON public.widget_keys;
DROP POLICY IF EXISTS "widget_configurations_anon_read" ON public.widget_configurations;
DROP POLICY IF EXISTS "size_charts_anon_read" ON public.size_charts;
DROP POLICY IF EXISTS "shopify_shops_anon_plan_read" ON public.shopify_shops;

-- Leitura pública só do que a vitrine já mostra.
DO $$
BEGIN
  IF to_regclass('public.widget_configurations') IS NOT NULL THEN
    CREATE POLICY "widget_configurations_anon_read"
      ON public.widget_configurations
      FOR SELECT TO anon
      USING (shop_domain IS NOT NULL);
  END IF;
  IF to_regclass('public.size_charts') IS NOT NULL THEN
    CREATE POLICY "size_charts_anon_read"
      ON public.size_charts
      FOR SELECT TO anon
      USING (shop_domain IS NOT NULL);
  END IF;
  IF to_regclass('public.shopify_shops') IS NOT NULL THEN
    CREATE POLICY "shopify_shops_anon_plan_read"
      ON public.shopify_shops
      FOR SELECT TO anon
      USING (shop_domain IS NOT NULL);
  END IF;
  IF to_regclass('public.widget_keys') IS NOT NULL THEN
    CREATE POLICY "widget_keys_anon_active_read"
      ON public.widget_keys
      FOR SELECT TO anon
      USING (is_active IS TRUE);
  END IF;
END $$;

-- Colunas. A anon não recebe key, nem contadores de cobrança.
DO $$
BEGIN
  IF to_regclass('public.widget_keys') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.widget_keys FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT (id, public_id, shop_domain, is_active) ON TABLE public.widget_keys TO anon';
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'widget_keys' AND column_name = 'status'
    ) THEN
      EXECUTE 'GRANT SELECT (status) ON TABLE public.widget_keys TO anon';
    END IF;
  END IF;

  IF to_regclass('public.shopify_shops') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.shopify_shops FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT (shop_domain, plan, billing_status) ON TABLE public.shopify_shops TO anon';
  END IF;

  IF to_regclass('public.widget_configurations') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.widget_configurations FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT ON TABLE public.widget_configurations TO anon';
  END IF;

  IF to_regclass('public.size_charts') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.size_charts FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT SELECT ON TABLE public.size_charts TO anon';
  END IF;

  IF to_regclass('public.session_analytics') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.session_analytics FROM PUBLIC, anon, authenticated';
  END IF;
  IF to_regclass('public.tryon_sessions') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.tryon_sessions FROM PUBLIC, anon, authenticated';
  END IF;
  IF to_regclass('public.user_measurements') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.user_measurements FROM PUBLIC, anon, authenticated';
  END IF;
  IF to_regclass('public.widget_email_leads') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.widget_email_leads FROM PUBLIC, anon, authenticated';
  END IF;
  IF to_regclass('public.shop_klaviyo_connections') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.shop_klaviyo_connections FROM PUBLIC, anon, authenticated';
  END IF;
  IF to_regclass('public.ar_eyewear_assets') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON TABLE public.ar_eyewear_assets FROM PUBLIC, anon, authenticated';
  END IF;
END $$;

-- Funções SECURITY DEFINER saem de anon/public. As duas leituras da vitrine voltam.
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
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn.sig);
  END LOOP;

  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('get_widget_public_id_by_shop', 'get_shop_widget_flags')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', fn.sig);
  END LOOP;
END $$;

-- Storage: a vitrine lê o logo. Upload público sai. O app grava com service role.
DROP POLICY IF EXISTS "Public upload access for widget-logos" ON storage.objects;
DROP POLICY IF EXISTS "Public update access for widget-logos" ON storage.objects;
DROP POLICY IF EXISTS "Public delete access for widget-logos" ON storage.objects;
DROP POLICY IF EXISTS "Public Upload for widget-logos" ON storage.objects;
DROP POLICY IF EXISTS "Public read access for widget-logos" ON storage.objects;
DROP POLICY IF EXISTS "Public Access for widget-logos" ON storage.objects;

CREATE POLICY "Public read access for widget-logos"
  ON storage.objects
  FOR SELECT
  TO public
  USING (
    bucket_id = 'Video banner'
    AND (storage.foldername(name))[1] = 'widget-logos'
  );

COMMIT;
