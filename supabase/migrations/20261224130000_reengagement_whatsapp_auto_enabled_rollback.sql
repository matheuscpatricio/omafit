ALTER TABLE public.reengagement_settings
  DROP CONSTRAINT IF EXISTS reengagement_settings_abandonment_window_minutes_check;

ALTER TABLE public.reengagement_settings
  DROP COLUMN IF EXISTS abandonment_window_minutes,
  DROP COLUMN IF EXISTS whatsapp_auto_enabled;
