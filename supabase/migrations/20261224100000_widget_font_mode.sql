-- Adiciona opção de fonte do widget:
--   'store'  -> herda/detecta a fonte da loja (comportamento padrão atual)
--   'omafit' -> aplica a fonte padrão Omafit (Plus Jakarta Sans)
ALTER TABLE public.widget_configurations
  ADD COLUMN IF NOT EXISTS font_mode text NOT NULL DEFAULT 'store';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'widget_configurations_font_mode_check'
      AND conrelid = 'public.widget_configurations'::regclass
  ) THEN
    ALTER TABLE public.widget_configurations
      ADD CONSTRAINT widget_configurations_font_mode_check
      CHECK (font_mode IN ('store', 'omafit'));
  END IF;
END $$;
