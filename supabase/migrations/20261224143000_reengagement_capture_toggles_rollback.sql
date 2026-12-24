ALTER TABLE public.reengagement_settings
  DROP COLUMN IF EXISTS capture_whatsapp_enabled,
  DROP COLUMN IF EXISTS capture_email_enabled;
-- Note: shoppers.email is kept nullable on rollback to avoid failing if phone-only rows already exist.
