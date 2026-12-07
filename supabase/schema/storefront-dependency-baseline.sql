-- NÃO APLICAR como migration.
-- NÃO mover este arquivo para supabase/migrations/.
-- O CLI (`supabase db push`) gravaria o arquivo no histórico e alguém
-- poderia tratar isto como o schema a criar. Não é.
--
-- Este script não cria, não altera e não apaga nada. Pode ser colado no
-- SQL Editor só para ver se os objetos que o app Shopify já usa existem.
-- Rodar de novo não muda o banco. Se um nome aparecer em "ausente",
-- não recrie a função daqui: o corpo dela não está no git.

DO $$
DECLARE
  expected_tables text[] := ARRAY[
    'shopify_shops',
    'widget_keys',
    'widget_configurations',
    'size_charts',
    'tryon_sessions',
    'session_analytics',
    'user_measurements',
    'subscriptions'
  ];
  expected_functions text[] := ARRAY[
    'get_widget_public_id_by_shop',
    'get_shop_widget_flags'
  ];
  name text;
  missing text := '';
BEGIN
  FOREACH name IN ARRAY expected_tables LOOP
    IF to_regclass('public.' || name) IS NULL THEN
      missing := missing || ' table public.' || name || ';';
    END IF;
  END LOOP;

  FOREACH name IN ARRAY expected_functions LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = name
    ) THEN
      missing := missing || ' function public.' || name || ';';
    END IF;
  END LOOP;

  IF missing = '' THEN
    RAISE NOTICE 'baseline: tabelas e RPCs esperadas pelo app Shopify estão presentes. Nada foi alterado.';
  ELSE
    RAISE NOTICE 'baseline: ausente (nada foi criado): %', missing;
  END IF;
END $$;
