-- Reverte a associação do e-mail capturado com a sessão do provador.
-- Não aplicar sem aprovação explícita.

BEGIN;

DROP INDEX IF EXISTS public.widget_email_leads_tryon_session_uidx;

ALTER TABLE public.widget_email_leads
  DROP COLUMN IF EXISTS tryon_session_id;

COMMIT;
