-- Add dedicated toggle for automatic Meta WhatsApp Cloud API sales recovery
-- and minute-level abandonment window (starting at 5 minutes).
ALTER TABLE public.reengagement_settings
  ADD COLUMN IF NOT EXISTS whatsapp_auto_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS abandonment_window_minutes integer NOT NULL DEFAULT 60;

UPDATE public.reengagement_settings
SET abandonment_window_minutes = CASE
  WHEN abandonment_window_hours * 60 IN (5, 15, 30, 60, 120, 360, 1440)
    THEN abandonment_window_hours * 60
  ELSE 1440
END
WHERE abandonment_window_minutes = 60
  AND abandonment_window_hours IS NOT NULL
  AND abandonment_window_hours <> 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'reengagement_settings_abandonment_window_minutes_check'
  ) THEN
    ALTER TABLE public.reengagement_settings
      ADD CONSTRAINT reengagement_settings_abandonment_window_minutes_check
      CHECK (abandonment_window_minutes = ANY (ARRAY[5, 15, 30, 60, 120, 360, 1440]));
  END IF;
END $$;
