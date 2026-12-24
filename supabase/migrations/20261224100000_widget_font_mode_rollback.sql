ALTER TABLE public.widget_configurations
  DROP CONSTRAINT IF EXISTS widget_configurations_font_mode_check;

ALTER TABLE public.widget_configurations
  DROP COLUMN IF EXISTS font_mode;
