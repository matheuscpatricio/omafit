-- Add dedicated toggle for automatic Meta WhatsApp Cloud API sales recovery.
ALTER TABLE public.reengagement_settings
  ADD COLUMN IF NOT EXISTS whatsapp_auto_enabled boolean NOT NULL DEFAULT false;
