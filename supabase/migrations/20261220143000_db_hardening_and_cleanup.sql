/*
  DB organization, RLS/RPC hardening, duplicate index cleanup, and FK indexing.
  Approved 2026-12-20 (A1-A4, B1, B2). sovier_* tables intentionally untouched (B3).
*/

-- A1: Enable RLS on Wix credential/store tables (service_role access only)
ALTER TABLE public.wix_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wix_stores ENABLE ROW LEVEL SECURITY;

-- A2: Restrict cleanup_expired_tryon_photos() RPC to service_role
REVOKE ALL ON FUNCTION public.cleanup_expired_tryon_photos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_tryon_photos() TO service_role;

-- A3: Drop overly broad authenticated SELECT policies on internal finance/partner tables
-- (size_charts_anon_read and shopify_shops_anon_plan_read are kept read-only for storefront widgets)
DROP POLICY IF EXISTS "Allow read all financial records" ON public.financial_records;
DROP POLICY IF EXISTS "Authenticated users can view partnerships" ON public.partnerships;

-- A4: Fix mutable search_path, security_definer_view, auth_rls_initplan, and missing FK indexes
ALTER FUNCTION public.ar_eyewear_assets_set_updated_at() SET search_path = public;

ALTER VIEW public.partners_stores_unified SET (security_invoker = true);
REVOKE ALL ON TABLE public.partners_stores_unified FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.partners_stores_unified TO service_role;

DROP POLICY IF EXISTS "Users can view own order analytics" ON public.order_analytics_omafit;
CREATE POLICY "Users can view own order analytics"
  ON public.order_analytics_omafit
  FOR SELECT
  TO authenticated
  USING (
    shop_domain IN (
      SELECT shopify_stores.store_url
      FROM public.shopify_stores
      WHERE shopify_stores.user_id = (SELECT auth.uid())
    )
  );

CREATE INDEX IF NOT EXISTS idx_size_charts_collection_id
  ON public.size_charts (collection_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_automation_rules_default_utility_template_id
  ON public.whatsapp_automation_rules (default_utility_template_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_campaign_recipients_profile_id
  ON public.whatsapp_campaign_recipients (profile_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_campaigns_segment_id
  ON public.whatsapp_campaigns (segment_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_campaigns_template_id
  ON public.whatsapp_campaigns (template_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_message_billing_events_recipient_id
  ON public.whatsapp_message_billing_events (recipient_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_message_deliveries_recipient_id
  ON public.whatsapp_message_deliveries (recipient_id);

-- B1: Drop temporary backup table (251 rows backed up off-DB before drop)
DROP TABLE IF EXISTS public.size_charts_backup_45a8f0_pre_restore;

-- B2: Drop verified duplicate/redundant indexes
DROP INDEX IF EXISTS public.idx_shopify_shops_shop_domain_unique;
DROP INDEX IF EXISTS public.idx_shopify_shops_shop_domain;
DROP INDEX IF EXISTS public.idx_size_charts_shop_handle_gender;
DROP INDEX IF EXISTS public.idx_widget_configurations_shop_domain_tryon;
DROP INDEX IF EXISTS public.idx_widget_configurations_shop_domain;

-- Enable pg_cron and pg_net for native hourly photo cleanup scheduling
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
