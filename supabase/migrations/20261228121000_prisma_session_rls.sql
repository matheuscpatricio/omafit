-- Prisma Session guarda tokens OAuth da Shopify. Se a tabela estiver em public,
-- a API REST não deve lê-la. O app continua usando a conexão direta do Prisma.
BEGIN;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['Session', 'WidgetSuggestionPairStat', 'WidgetStoreProfile']
  LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', tbl);
    END IF;
  END LOOP;
END $$;

COMMIT;
