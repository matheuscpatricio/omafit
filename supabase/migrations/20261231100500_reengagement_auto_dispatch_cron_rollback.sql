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

DROP FUNCTION IF EXISTS private.invoke_reengagement_auto_dispatch(text);
