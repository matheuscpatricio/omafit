-- Allow merchants to independently enable/disable email and WhatsApp capture in the widget,
-- and allow WhatsApp-only shopper records (email nullable) when email capture is disabled.
ALTER TABLE public.reengagement_settings
  ADD COLUMN IF NOT EXISTS capture_email_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS capture_whatsapp_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE public.shoppers
  ALTER COLUMN email DROP NOT NULL;
