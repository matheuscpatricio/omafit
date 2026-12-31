-- Schedule automatic WhatsApp abandoned-try-on recovery every 5 minutes via pg_cron + pg_net.
-- Reads X-Omafit-Cron-Secret from Supabase Vault (secret name: omafit_reengagement_cron_secret).
-- No secret is stored in SQL or in the repository.
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.invoke_reengagement_auto_dispatch(target_url text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, extensions, public
AS $$
DECLARE
  cron_secret text;
  request_id bigint;
BEGIN
  SELECT decrypted_secret
    INTO cron_secret
    FROM vault.decrypted_secrets
   WHERE name = 'omafit_reengagement_cron_secret'
   LIMIT 1;

  IF cron_secret IS NULL OR btrim(cron_secret) = '' THEN
    RAISE WARNING '[reengagement-cron] Vault secret omafit_reengagement_cron_secret is missing; skipping dispatch to %', target_url;
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := target_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Omafit-Cron-Secret', btrim(cron_secret)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  )
  INTO request_id;

  RETURN request_id;
END;
$$;

REVOKE ALL ON FUNCTION private.invoke_reengagement_auto_dispatch(text) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'reengagement-auto-dispatch-shopify') THEN
    PERFORM cron.unschedule('reengagement-auto-dispatch-shopify');
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'reengagement-auto-dispatch-nuvemshop') THEN
    PERFORM cron.unschedule('reengagement-auto-dispatch-nuvemshop');
  END IF;
END;
$$;

SELECT cron.schedule(
  'reengagement-auto-dispatch-shopify',
  '*/5 * * * *',
  $$SELECT private.invoke_reengagement_auto_dispatch('https://omafit-production.up.railway.app/api/reengagement/auto-dispatch');$$
);

SELECT cron.schedule(
  'reengagement-auto-dispatch-nuvemshop',
  '*/5 * * * *',
  $$SELECT private.invoke_reengagement_auto_dispatch('https://omafit-nuvem-production.up.railway.app/api/reengagement/auto-dispatch');$$
);
