-- Remove as tabelas de Klaviyo e de e-mails capturados.
-- Apaga as conexões e os e-mails guardados. Não aplicar sem aprovação explícita.

BEGIN;

DROP TABLE IF EXISTS public.widget_email_leads;
DROP TABLE IF EXISTS public.shop_klaviyo_connections;

COMMIT;
