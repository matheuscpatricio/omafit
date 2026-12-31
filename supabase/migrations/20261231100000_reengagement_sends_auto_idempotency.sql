-- Allow 'pending' status for atomic claim-before-send in automatic WhatsApp recovery,
-- and enforce at most one non-failed automatic recovery send per abandoned_tryon_id.
ALTER TABLE public.reengagement_sends
  DROP CONSTRAINT IF EXISTS reengagement_sends_status_check;

ALTER TABLE public.reengagement_sends
  ADD CONSTRAINT reengagement_sends_status_check
  CHECK (status IN ('pending', 'sent', 'failed', 'delivered', 'read'));

CREATE UNIQUE INDEX IF NOT EXISTS reengagement_sends_abandoned_auto_uniq
  ON public.reengagement_sends (abandoned_tryon_id)
  WHERE mode = 'auto' AND status IN ('pending', 'sent', 'delivered', 'read');
