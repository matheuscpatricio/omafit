-- Associa cada e-mail capturado a uma sessão do provador.
-- No máximo um e-mail por sessão.
-- Não aplicar sem aprovação explícita.

BEGIN;

ALTER TABLE public.widget_email_leads
  ADD COLUMN IF NOT EXISTS tryon_session_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS widget_email_leads_tryon_session_uidx
  ON public.widget_email_leads (tryon_session_id)
  WHERE tryon_session_id IS NOT NULL;

COMMIT;
