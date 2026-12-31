DROP INDEX IF EXISTS public.reengagement_sends_abandoned_auto_uniq;

DELETE FROM public.reengagement_sends WHERE status = 'pending';

ALTER TABLE public.reengagement_sends
  DROP CONSTRAINT IF EXISTS reengagement_sends_status_check;

ALTER TABLE public.reengagement_sends
  ADD CONSTRAINT reengagement_sends_status_check
  CHECK (status IN ('sent', 'failed', 'delivered', 'read'));
