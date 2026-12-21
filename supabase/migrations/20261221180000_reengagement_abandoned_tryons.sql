-- PR-E: Abandoned try-ons recovery, per-shop reengagement settings, manual/auto send log, and one-click unsubscribes
-- Idempotent migration; rollback in 20261221180000_reengagement_abandoned_tryons_rollback.sql
-- Privacy rule: no photo or photo URL columns are stored in any new table.

BEGIN;

-- 1. Extend order_analytics_omafit with hashed customer contact + nullable shopper_id for order <-> try-on matching
ALTER TABLE IF EXISTS public.order_analytics_omafit
  ADD COLUMN IF NOT EXISTS customer_email_hash text;

ALTER TABLE IF EXISTS public.order_analytics_omafit
  ADD COLUMN IF NOT EXISTS customer_phone_hash text;

ALTER TABLE IF EXISTS public.order_analytics_omafit
  ADD COLUMN IF NOT EXISTS shopper_id uuid REFERENCES public.shoppers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS order_analytics_omafit_shop_email_hash_idx
  ON public.order_analytics_omafit (shop_domain, customer_email_hash)
  WHERE customer_email_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS order_analytics_omafit_shop_phone_hash_idx
  ON public.order_analytics_omafit (shop_domain, customer_phone_hash)
  WHERE customer_phone_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS order_analytics_omafit_shop_shopper_idx
  ON public.order_analytics_omafit (shop_domain, shopper_id)
  WHERE shopper_id IS NOT NULL;

-- 2. Per-shop reengagement settings (window, coupon, default messages, frequency caps)
CREATE TABLE IF NOT EXISTS public.reengagement_settings (
  shop_domain text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  abandonment_window_hours integer NOT NULL DEFAULT 24 CHECK (abandonment_window_hours IN (1, 24, 72)),
  coupon_code text,
  email_subject text,
  email_message text,
  whatsapp_message text,
  max_per_7d integer NOT NULL DEFAULT 1 CHECK (max_per_7d >= 1 AND max_per_7d <= 3),
  max_per_30d integer NOT NULL DEFAULT 3 CHECK (max_per_30d >= 1 AND max_per_30d <= 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Abandoned try-ons per shop (masked contacts only; no photo URLs)
CREATE TABLE IF NOT EXISTS public.abandoned_tryons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_domain text NOT NULL,
  tryon_session_id uuid REFERENCES public.tryon_sessions(id) ON DELETE SET NULL,
  shopper_id uuid REFERENCES public.shoppers(id) ON DELETE SET NULL,
  contact_email_hash text,
  contact_phone_hash text,
  email_masked text,
  phone_masked text,
  product_id text,
  product_title text,
  product_handle text,
  product_url text,
  recommended_size text,
  tryon_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'abandoned' CHECK (status IN ('abandoned', 'recovered', 'unsubscribed')),
  recovered_order_id text,
  recovered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS abandoned_tryons_shop_session_uq
  ON public.abandoned_tryons (shop_domain, tryon_session_id)
  WHERE tryon_session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS abandoned_tryons_shop_status_tryon_idx
  ON public.abandoned_tryons (shop_domain, status, tryon_at DESC);

CREATE INDEX IF NOT EXISTS abandoned_tryons_shop_shopper_idx
  ON public.abandoned_tryons (shop_domain, shopper_id)
  WHERE shopper_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS abandoned_tryons_shop_email_hash_idx
  ON public.abandoned_tryons (shop_domain, contact_email_hash)
  WHERE contact_email_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS abandoned_tryons_shop_phone_hash_idx
  ON public.abandoned_tryons (shop_domain, contact_phone_hash)
  WHERE contact_phone_hash IS NOT NULL;

-- 4. Send log (manual and auto sends across email and whatsapp)
CREATE TABLE IF NOT EXISTS public.reengagement_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_domain text NOT NULL,
  abandoned_tryon_id uuid NOT NULL REFERENCES public.abandoned_tryons(id) ON DELETE CASCADE,
  shopper_id uuid REFERENCES public.shoppers(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  mode text NOT NULL CHECK (mode IN ('manual', 'auto')),
  template text,
  message_preview text,
  coupon_code text,
  status text NOT NULL CHECK (status IN ('sent', 'failed', 'delivered', 'read')),
  error_detail text,
  provider_message_id text,
  sent_at timestamptz NOT NULL DEFAULT now(),
  sent_by text
);

CREATE INDEX IF NOT EXISTS reengagement_sends_shop_abandoned_idx
  ON public.reengagement_sends (shop_domain, abandoned_tryon_id, channel, sent_at DESC);

CREATE INDEX IF NOT EXISTS reengagement_sends_shop_shopper_idx
  ON public.reengagement_sends (shop_domain, shopper_id, channel, sent_at DESC)
  WHERE shopper_id IS NOT NULL;

-- 5. One-click unsubscribes (per-shop or global, per-channel or all)
CREATE TABLE IF NOT EXISTS public.reengagement_unsubscribes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shopper_id uuid REFERENCES public.shoppers(id) ON DELETE CASCADE,
  contact_email_hash text,
  contact_phone_hash text,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'all')),
  scope text NOT NULL CHECK (scope IN ('shop', 'global')),
  shop_domain text,
  source text NOT NULL DEFAULT 'one_click',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reengagement_unsubscribes_scope_shop_chk CHECK (
    (scope = 'global' AND shop_domain IS NULL)
    OR (scope = 'shop' AND shop_domain IS NOT NULL AND length(trim(shop_domain)) > 0)
  )
);

CREATE INDEX IF NOT EXISTS reengagement_unsubscribes_shopper_idx
  ON public.reengagement_unsubscribes (shopper_id, scope, shop_domain, channel);

CREATE INDEX IF NOT EXISTS reengagement_unsubscribes_email_hash_idx
  ON public.reengagement_unsubscribes (contact_email_hash, scope, shop_domain, channel)
  WHERE contact_email_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS reengagement_unsubscribes_phone_hash_idx
  ON public.reengagement_unsubscribes (contact_phone_hash, scope, shop_domain, channel)
  WHERE contact_phone_hash IS NOT NULL;

-- 6. Row Level Security: server (service_role) only for merchant tables; zero anon access
ALTER TABLE public.reengagement_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.abandoned_tryons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reengagement_sends ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reengagement_unsubscribes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.reengagement_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.abandoned_tryons FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reengagement_sends FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.reengagement_unsubscribes FROM PUBLIC, anon, authenticated;

-- Authenticated shoppers may inspect their own unsubscribe records
GRANT SELECT ON TABLE public.reengagement_unsubscribes TO authenticated;

DROP POLICY IF EXISTS "reengagement_unsubscribes_select_own" ON public.reengagement_unsubscribes;
CREATE POLICY "reengagement_unsubscribes_select_own"
  ON public.reengagement_unsubscribes
  FOR SELECT
  TO authenticated
  USING (
    shopper_id IS NOT NULL
    AND shopper_id IN (
      SELECT s.id
      FROM public.shoppers s
      WHERE s.auth_user_id = (SELECT auth.uid())
        AND s.deleted_at IS NULL
    )
  );

COMMIT;
