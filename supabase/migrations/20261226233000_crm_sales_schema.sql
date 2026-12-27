-- PR-1 (crm-backend-mcp): Omafit Sales CRM schema.
-- Dedicated crm_* tables, fully isolated from shopper/merchant tables.
-- Strict RLS: anon and non-crm_users (e.g. shoppers) have zero access;
-- admin sees everything; representative/agency see only their own portfolio.
-- Idempotent where practical (IF NOT EXISTS / DROP POLICY IF EXISTS).

-- gen_random_uuid() is built into Postgres 13+ (no extension required).

-- ---------------------------------------------------------------------------
-- Helpers: normalization + region derivation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_normalize_domain(p_domain text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v text;
BEGIN
  IF p_domain IS NULL THEN RETURN NULL; END IF;
  v := lower(btrim(p_domain));
  v := regexp_replace(v, '^[a-z][a-z0-9+.-]*://', '');
  v := regexp_replace(v, '^[^@/]*@', '');
  v := split_part(v, '/', 1);
  v := split_part(v, '?', 1);
  v := split_part(v, '#', 1);
  v := split_part(v, ':', 1);
  v := regexp_replace(v, '^(www\.)+', '');
  v := regexp_replace(v, '\.$', '');
  IF v = '' THEN RETURN NULL; END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_normalize_cnpj(p_cnpj text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_cnpj IS NULL OR regexp_replace(p_cnpj, '\D', '', 'g') = '' THEN NULL
    ELSE regexp_replace(p_cnpj, '\D', '', 'g')
  END;
$$;

CREATE OR REPLACE FUNCTION public.crm_region_from_uf(p_uf text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE upper(btrim(coalesce(p_uf, '')))
    WHEN 'AC' THEN 'Norte' WHEN 'AP' THEN 'Norte' WHEN 'AM' THEN 'Norte'
    WHEN 'PA' THEN 'Norte' WHEN 'RO' THEN 'Norte' WHEN 'RR' THEN 'Norte' WHEN 'TO' THEN 'Norte'
    WHEN 'AL' THEN 'Nordeste' WHEN 'BA' THEN 'Nordeste' WHEN 'CE' THEN 'Nordeste'
    WHEN 'MA' THEN 'Nordeste' WHEN 'PB' THEN 'Nordeste' WHEN 'PE' THEN 'Nordeste'
    WHEN 'PI' THEN 'Nordeste' WHEN 'RN' THEN 'Nordeste' WHEN 'SE' THEN 'Nordeste'
    WHEN 'DF' THEN 'Centro-Oeste' WHEN 'GO' THEN 'Centro-Oeste'
    WHEN 'MT' THEN 'Centro-Oeste' WHEN 'MS' THEN 'Centro-Oeste'
    WHEN 'ES' THEN 'Sudeste' WHEN 'MG' THEN 'Sudeste' WHEN 'RJ' THEN 'Sudeste' WHEN 'SP' THEN 'Sudeste'
    WHEN 'PR' THEN 'Sul' WHEN 'RS' THEN 'Sul' WHEN 'SC' THEN 'Sul'
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION public.crm_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. crm_users
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email text UNIQUE NOT NULL,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'representative', 'agency')),
  region text,
  active boolean NOT NULL DEFAULT true,
  invited_by uuid REFERENCES public.crm_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 2. crm_accounts
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  domain text UNIQUE NOT NULL,
  cnpj text UNIQUE,
  platform text NOT NULL DEFAULT 'other' CHECK (platform IN ('shopify', 'nuvemshop', 'vtex', 'other')),
  decision_maker_name text,
  decision_maker_email text,
  decision_maker_phone text,
  city text,
  state_uf text,
  region text CHECK (region IS NULL OR region IN ('Norte', 'Nordeste', 'Centro-Oeste', 'Sudeste', 'Sul')),
  channel text NOT NULL DEFAULT 'direct' CHECK (channel IN ('direct', 'representative', 'agency')),
  owner_user_id uuid REFERENCES public.crm_users(id) ON DELETE SET NULL,
  protected_until timestamptz,
  opt_out boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_accounts_cnpj_digits CHECK (cnpj IS NULL OR cnpj ~ '^[0-9]{14}$')
);

CREATE OR REPLACE FUNCTION public.crm_accounts_normalize()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.domain := public.crm_normalize_domain(NEW.domain);
  IF NEW.domain IS NULL THEN
    RAISE EXCEPTION 'crm_accounts.domain is required' USING ERRCODE = '23502';
  END IF;
  NEW.cnpj := public.crm_normalize_cnpj(NEW.cnpj);
  IF NEW.state_uf IS NOT NULL THEN
    NEW.state_uf := upper(btrim(NEW.state_uf));
  END IF;
  -- Region is always derived from the UF when a UF is present.
  IF NEW.state_uf IS NOT NULL AND public.crm_region_from_uf(NEW.state_uf) IS NOT NULL THEN
    NEW.region := public.crm_region_from_uf(NEW.state_uf);
  END IF;
  IF NEW.decision_maker_email IS NOT NULL THEN
    NEW.decision_maker_email := lower(btrim(NEW.decision_maker_email));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_accounts_normalize_trg ON public.crm_accounts;
CREATE TRIGGER crm_accounts_normalize_trg
  BEFORE INSERT OR UPDATE ON public.crm_accounts
  FOR EACH ROW EXECUTE FUNCTION public.crm_accounts_normalize();

-- ---------------------------------------------------------------------------
-- 3. crm_deals
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.crm_accounts(id) ON DELETE CASCADE,
  owner_user_id uuid REFERENCES public.crm_users(id) ON DELETE SET NULL,
  stage text NOT NULL DEFAULT 'mapped' CHECK (stage IN ('mapped', 'qualified', 'diagnosis_roi', 'meeting_booked', 'pilot', 'negotiation', 'won', 'lost')),
  qualified_by text CHECK (qualified_by IN ('agent', 'human')),
  estimated_mrr_brl numeric(12,2),
  preliminary_diagnosis text,
  roi_assumptions jsonb,
  roi_result jsonb,
  cal_booking_id text,
  google_event_id text,
  meet_url text,
  meeting_scheduled_at timestamptz,
  loss_reason text,
  stage_entered_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 4. crm_deal_stage_history
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_deal_stage_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.crm_deals(id) ON DELETE CASCADE,
  from_stage text,
  to_stage text NOT NULL,
  changed_by_type text NOT NULL CHECK (changed_by_type IN ('agent', 'human', 'system')),
  changed_by_user_id uuid REFERENCES public.crm_users(id) ON DELETE SET NULL,
  entered_at timestamptz NOT NULL DEFAULT now(),
  exited_at timestamptz
);

-- Stage history is maintained by the database so every path (REST, MCP, SQL)
-- produces consistent entry/exit timestamps for analytics.
CREATE OR REPLACE FUNCTION public.crm_deals_stage_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type text := coalesce(nullif(current_setting('crm.changed_by_type', true), ''), 'system');
  v_user text := nullif(current_setting('crm.changed_by_user_id', true), '');
BEGIN
  IF v_type NOT IN ('agent', 'human', 'system') THEN
    v_type := 'system';
  END IF;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.crm_deal_stage_history (deal_id, from_stage, to_stage, changed_by_type, changed_by_user_id, entered_at)
    VALUES (NEW.id, NULL, NEW.stage, v_type, v_user::uuid, NEW.stage_entered_at);
  ELSIF NEW.stage IS DISTINCT FROM OLD.stage THEN
    UPDATE public.crm_deal_stage_history
      SET exited_at = now()
      WHERE deal_id = NEW.id AND exited_at IS NULL;
    NEW.stage_entered_at := now();
    INSERT INTO public.crm_deal_stage_history (deal_id, from_stage, to_stage, changed_by_type, changed_by_user_id, entered_at)
    VALUES (NEW.id, OLD.stage, NEW.stage, v_type, v_user::uuid, NEW.stage_entered_at);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_deals_stage_history_ins_trg ON public.crm_deals;
CREATE TRIGGER crm_deals_stage_history_ins_trg
  AFTER INSERT ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_deals_stage_history();

DROP TRIGGER IF EXISTS crm_deals_stage_history_upd_trg ON public.crm_deals;
CREATE TRIGGER crm_deals_stage_history_upd_trg
  BEFORE UPDATE ON public.crm_deals
  FOR EACH ROW EXECUTE FUNCTION public.crm_deals_stage_history();

-- ---------------------------------------------------------------------------
-- 5. crm_interactions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_interactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.crm_accounts(id) ON DELETE CASCADE,
  deal_id uuid REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  author_type text NOT NULL CHECK (author_type IN ('agent', 'human')),
  author_user_id uuid REFERENCES public.crm_users(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'call', 'meeting', 'note')),
  direction text NOT NULL DEFAULT 'outbound' CHECK (direction IN ('inbound', 'outbound', 'internal')),
  subject text,
  content text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 6. crm_outreach_queue
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_outreach_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.crm_accounts(id) ON DELETE CASCADE,
  deal_id uuid REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp')),
  recipient text NOT NULL,
  subject text,
  message_body text NOT NULL,
  template_name text,
  status text NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'rejected', 'sent', 'failed')),
  created_by_type text NOT NULL DEFAULT 'agent' CHECK (created_by_type IN ('agent', 'human')),
  reviewed_by uuid REFERENCES public.crm_users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  sent_at timestamptz,
  provider_message_id text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 7. crm_opt_outs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_opt_outs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain text,
  email text,
  phone_e164 text,
  reason text,
  source text NOT NULL DEFAULT 'manual',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT crm_opt_outs_identifier_present CHECK (
    coalesce(btrim(domain), '') <> '' OR coalesce(btrim(email), '') <> '' OR coalesce(btrim(phone_e164), '') <> ''
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS crm_opt_outs_domain_uq ON public.crm_opt_outs (lower(domain)) WHERE domain IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_opt_outs_email_uq ON public.crm_opt_outs (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS crm_opt_outs_phone_uq ON public.crm_opt_outs (phone_e164) WHERE phone_e164 IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 8. crm_calendar_connections
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.crm_calendar_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  crm_user_id uuid UNIQUE NOT NULL REFERENCES public.crm_users(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'google' CHECK (provider IN ('google')),
  calendar_email text NOT NULL,
  calendar_id text NOT NULL DEFAULT 'primary',
  encrypted_access_token text NOT NULL,
  encrypted_refresh_token text NOT NULL,
  token_expires_at timestamptz,
  business_hours jsonb NOT NULL DEFAULT '{"timezone":"America/Sao_Paulo","days":[1,2,3,4,5],"start":"09:00","end":"18:00","slotMinutes":30}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_users', 'crm_accounts', 'crm_deals', 'crm_outreach_queue', 'crm_calendar_connections']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_updated_at_trg', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.crm_set_updated_at()', t || '_updated_at_trg', t);
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- DB-level opt-out guard: blocks drafting/approving outreach to opted-out leads
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_outreach_opt_out_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_acc public.crm_accounts%ROWTYPE;
  v_recipient text := lower(btrim(NEW.recipient));
  v_phone text := regexp_replace(NEW.recipient, '\D', '', 'g');
BEGIN
  IF NEW.status IN ('rejected', 'failed') THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_acc FROM public.crm_accounts WHERE id = NEW.account_id;
  IF FOUND AND v_acc.opt_out THEN
    RAISE EXCEPTION 'OPTED_OUT: account opted out of outreach' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.crm_opt_outs o
    WHERE (o.domain IS NOT NULL AND FOUND AND lower(o.domain) = lower(v_acc.domain))
       OR (o.email IS NOT NULL AND lower(o.email) = v_recipient)
       OR (o.email IS NOT NULL AND FOUND AND v_acc.decision_maker_email IS NOT NULL AND lower(o.email) = lower(v_acc.decision_maker_email))
       OR (o.phone_e164 IS NOT NULL AND v_phone <> '' AND regexp_replace(o.phone_e164, '\D', '', 'g') = v_phone)
       OR (o.phone_e164 IS NOT NULL AND FOUND AND v_acc.decision_maker_phone IS NOT NULL
           AND regexp_replace(o.phone_e164, '\D', '', 'g') = regexp_replace(v_acc.decision_maker_phone, '\D', '', 'g'))
  ) THEN
    RAISE EXCEPTION 'OPTED_OUT: recipient is on the opt-out list' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_outreach_opt_out_guard_trg ON public.crm_outreach_queue;
CREATE TRIGGER crm_outreach_opt_out_guard_trg
  BEFORE INSERT OR UPDATE OF status, recipient, account_id ON public.crm_outreach_queue
  FOR EACH ROW EXECUTE FUNCTION public.crm_outreach_opt_out_guard();

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS crm_accounts_owner_user_id_idx ON public.crm_accounts (owner_user_id);
CREATE INDEX IF NOT EXISTS crm_accounts_region_idx ON public.crm_accounts (region);
CREATE INDEX IF NOT EXISTS crm_accounts_state_uf_idx ON public.crm_accounts (state_uf);
CREATE INDEX IF NOT EXISTS crm_accounts_channel_idx ON public.crm_accounts (channel);
CREATE INDEX IF NOT EXISTS crm_deals_stage_idx ON public.crm_deals (stage);
CREATE INDEX IF NOT EXISTS crm_deals_owner_user_id_idx ON public.crm_deals (owner_user_id);
CREATE INDEX IF NOT EXISTS crm_deals_account_id_idx ON public.crm_deals (account_id);
CREATE INDEX IF NOT EXISTS crm_deal_stage_history_deal_entered_idx ON public.crm_deal_stage_history (deal_id, entered_at);
CREATE INDEX IF NOT EXISTS crm_interactions_account_idx ON public.crm_interactions (account_id, created_at);
CREATE INDEX IF NOT EXISTS crm_interactions_deal_idx ON public.crm_interactions (deal_id, created_at);
CREATE INDEX IF NOT EXISTS crm_outreach_queue_status_idx ON public.crm_outreach_queue (status);
CREATE INDEX IF NOT EXISTS crm_outreach_queue_account_idx ON public.crm_outreach_queue (account_id);

-- ---------------------------------------------------------------------------
-- RLS helper functions
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.crm_users
  WHERE auth_user_id = auth.uid() AND active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.crm_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.crm_users
    WHERE auth_user_id = auth.uid() AND active = true AND role = 'admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.crm_owns_account(p_account_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.crm_accounts a
    WHERE a.id = p_account_id
      AND a.owner_user_id IS NOT NULL
      AND a.owner_user_id = public.crm_current_user_id()
  );
$$;

CREATE OR REPLACE FUNCTION public.crm_owns_deal(p_deal_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.crm_deals d
    WHERE d.id = p_deal_id
      AND (
        (d.owner_user_id IS NOT NULL AND d.owner_user_id = public.crm_current_user_id())
        OR public.crm_owns_account(d.account_id)
      )
  );
$$;

REVOKE ALL ON FUNCTION public.crm_current_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_owns_account(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_owns_deal(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.crm_current_user_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_owns_account(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.crm_owns_deal(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enable RLS on all 8 tables
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_deal_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_outreach_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_opt_outs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_calendar_connections ENABLE ROW LEVEL SECURITY;

-- anon gets nothing at all.
REVOKE ALL ON public.crm_users, public.crm_accounts, public.crm_deals, public.crm_deal_stage_history,
  public.crm_interactions, public.crm_outreach_queue, public.crm_opt_outs, public.crm_calendar_connections FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_users, public.crm_accounts, public.crm_deals, public.crm_deal_stage_history,
  public.crm_interactions, public.crm_outreach_queue, public.crm_opt_outs, public.crm_calendar_connections TO authenticated;

-- crm_users: admin all; others only their own row (read-only for non-admins)
DROP POLICY IF EXISTS crm_users_admin_all ON public.crm_users;
CREATE POLICY crm_users_admin_all ON public.crm_users
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());
DROP POLICY IF EXISTS crm_users_self_select ON public.crm_users;
CREATE POLICY crm_users_self_select ON public.crm_users
  FOR SELECT TO authenticated
  USING (id = public.crm_current_user_id());

-- crm_accounts
DROP POLICY IF EXISTS crm_accounts_admin_all ON public.crm_accounts;
CREATE POLICY crm_accounts_admin_all ON public.crm_accounts
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());
DROP POLICY IF EXISTS crm_accounts_owner_select ON public.crm_accounts;
CREATE POLICY crm_accounts_owner_select ON public.crm_accounts
  FOR SELECT TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND owner_user_id = public.crm_current_user_id());
DROP POLICY IF EXISTS crm_accounts_owner_insert ON public.crm_accounts;
CREATE POLICY crm_accounts_owner_insert ON public.crm_accounts
  FOR INSERT TO authenticated
  WITH CHECK (public.crm_current_user_id() IS NOT NULL AND owner_user_id = public.crm_current_user_id());
DROP POLICY IF EXISTS crm_accounts_owner_update ON public.crm_accounts;
CREATE POLICY crm_accounts_owner_update ON public.crm_accounts
  FOR UPDATE TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND owner_user_id = public.crm_current_user_id())
  WITH CHECK (owner_user_id = public.crm_current_user_id());

-- crm_deals
DROP POLICY IF EXISTS crm_deals_admin_all ON public.crm_deals;
CREATE POLICY crm_deals_admin_all ON public.crm_deals
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());
DROP POLICY IF EXISTS crm_deals_owner_select ON public.crm_deals;
CREATE POLICY crm_deals_owner_select ON public.crm_deals
  FOR SELECT TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND (owner_user_id = public.crm_current_user_id() OR public.crm_owns_account(account_id)));
DROP POLICY IF EXISTS crm_deals_owner_insert ON public.crm_deals;
CREATE POLICY crm_deals_owner_insert ON public.crm_deals
  FOR INSERT TO authenticated
  WITH CHECK (public.crm_current_user_id() IS NOT NULL AND public.crm_owns_account(account_id)
    AND (owner_user_id IS NULL OR owner_user_id = public.crm_current_user_id()));
DROP POLICY IF EXISTS crm_deals_owner_update ON public.crm_deals;
CREATE POLICY crm_deals_owner_update ON public.crm_deals
  FOR UPDATE TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND (owner_user_id = public.crm_current_user_id() OR public.crm_owns_account(account_id)))
  WITH CHECK (public.crm_owns_account(account_id) AND (owner_user_id IS NULL OR owner_user_id = public.crm_current_user_id()));

-- crm_deal_stage_history (read for owners; writes happen via trigger / service role)
DROP POLICY IF EXISTS crm_deal_stage_history_admin_all ON public.crm_deal_stage_history;
CREATE POLICY crm_deal_stage_history_admin_all ON public.crm_deal_stage_history
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());
DROP POLICY IF EXISTS crm_deal_stage_history_owner_select ON public.crm_deal_stage_history;
CREATE POLICY crm_deal_stage_history_owner_select ON public.crm_deal_stage_history
  FOR SELECT TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND public.crm_owns_deal(deal_id));

-- crm_interactions
DROP POLICY IF EXISTS crm_interactions_admin_all ON public.crm_interactions;
CREATE POLICY crm_interactions_admin_all ON public.crm_interactions
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());
DROP POLICY IF EXISTS crm_interactions_owner_select ON public.crm_interactions;
CREATE POLICY crm_interactions_owner_select ON public.crm_interactions
  FOR SELECT TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND public.crm_owns_account(account_id));
DROP POLICY IF EXISTS crm_interactions_owner_insert ON public.crm_interactions;
CREATE POLICY crm_interactions_owner_insert ON public.crm_interactions
  FOR INSERT TO authenticated
  WITH CHECK (public.crm_current_user_id() IS NOT NULL AND public.crm_owns_account(account_id));

-- crm_outreach_queue: admin-only review queue
DROP POLICY IF EXISTS crm_outreach_queue_admin_all ON public.crm_outreach_queue;
CREATE POLICY crm_outreach_queue_admin_all ON public.crm_outreach_queue
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());

-- crm_opt_outs: admin manages; active crm users may read (needed to respect opt-outs)
DROP POLICY IF EXISTS crm_opt_outs_admin_all ON public.crm_opt_outs;
CREATE POLICY crm_opt_outs_admin_all ON public.crm_opt_outs
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());
DROP POLICY IF EXISTS crm_opt_outs_crm_select ON public.crm_opt_outs;
CREATE POLICY crm_opt_outs_crm_select ON public.crm_opt_outs
  FOR SELECT TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL);

-- crm_calendar_connections: admin all; each user only their own row.
-- Token columns are never exposed through the REST API.
DROP POLICY IF EXISTS crm_calendar_connections_admin_all ON public.crm_calendar_connections;
CREATE POLICY crm_calendar_connections_admin_all ON public.crm_calendar_connections
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());
DROP POLICY IF EXISTS crm_calendar_connections_self_all ON public.crm_calendar_connections;
CREATE POLICY crm_calendar_connections_self_all ON public.crm_calendar_connections
  FOR ALL TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND crm_user_id = public.crm_current_user_id())
  WITH CHECK (crm_user_id = public.crm_current_user_id());

-- ---------------------------------------------------------------------------
-- RPCs so the backend (service role) can attribute stage history to agent/human.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_insert_deal(p_row jsonb, p_actor_type text DEFAULT 'system', p_actor_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.crm_deals;
BEGIN
  PERFORM set_config('crm.changed_by_type', coalesce(p_actor_type, 'system'), true);
  PERFORM set_config('crm.changed_by_user_id', coalesce(p_actor_user_id::text, ''), true);
  -- Explicit column list with defaults: jsonb_populate_record would turn missing keys into NULLs.
  INSERT INTO public.crm_deals (
    account_id, owner_user_id, stage, qualified_by, estimated_mrr_brl, preliminary_diagnosis,
    roi_assumptions, roi_result, cal_booking_id, google_event_id, meet_url, meeting_scheduled_at, loss_reason
  ) VALUES (
    (p_row->>'account_id')::uuid,
    (p_row->>'owner_user_id')::uuid,
    coalesce(p_row->>'stage', 'mapped'),
    p_row->>'qualified_by',
    (p_row->>'estimated_mrr_brl')::numeric,
    p_row->>'preliminary_diagnosis',
    p_row->'roi_assumptions',
    p_row->'roi_result',
    p_row->>'cal_booking_id',
    p_row->>'google_event_id',
    p_row->>'meet_url',
    (p_row->>'meeting_scheduled_at')::timestamptz,
    p_row->>'loss_reason'
  )
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_update_deal(p_id uuid, p_patch jsonb, p_actor_type text DEFAULT 'system', p_actor_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.crm_deals;
  v_patch jsonb := p_patch - 'id' - 'created_at' - 'stage_entered_at';
BEGIN
  PERFORM set_config('crm.changed_by_type', coalesce(p_actor_type, 'system'), true);
  PERFORM set_config('crm.changed_by_user_id', coalesce(p_actor_user_id::text, ''), true);
  UPDATE public.crm_deals d SET
    account_id = CASE WHEN v_patch ? 'account_id' THEN (v_patch->>'account_id')::uuid ELSE d.account_id END,
    owner_user_id = CASE WHEN v_patch ? 'owner_user_id' THEN (v_patch->>'owner_user_id')::uuid ELSE d.owner_user_id END,
    stage = CASE WHEN v_patch ? 'stage' THEN v_patch->>'stage' ELSE d.stage END,
    qualified_by = CASE WHEN v_patch ? 'qualified_by' THEN v_patch->>'qualified_by' ELSE d.qualified_by END,
    estimated_mrr_brl = CASE WHEN v_patch ? 'estimated_mrr_brl' THEN (v_patch->>'estimated_mrr_brl')::numeric ELSE d.estimated_mrr_brl END,
    preliminary_diagnosis = CASE WHEN v_patch ? 'preliminary_diagnosis' THEN v_patch->>'preliminary_diagnosis' ELSE d.preliminary_diagnosis END,
    roi_assumptions = CASE WHEN v_patch ? 'roi_assumptions' THEN v_patch->'roi_assumptions' ELSE d.roi_assumptions END,
    roi_result = CASE WHEN v_patch ? 'roi_result' THEN v_patch->'roi_result' ELSE d.roi_result END,
    cal_booking_id = CASE WHEN v_patch ? 'cal_booking_id' THEN v_patch->>'cal_booking_id' ELSE d.cal_booking_id END,
    google_event_id = CASE WHEN v_patch ? 'google_event_id' THEN v_patch->>'google_event_id' ELSE d.google_event_id END,
    meet_url = CASE WHEN v_patch ? 'meet_url' THEN v_patch->>'meet_url' ELSE d.meet_url END,
    meeting_scheduled_at = CASE WHEN v_patch ? 'meeting_scheduled_at' THEN (v_patch->>'meeting_scheduled_at')::timestamptz ELSE d.meeting_scheduled_at END,
    loss_reason = CASE WHEN v_patch ? 'loss_reason' THEN v_patch->>'loss_reason' ELSE d.loss_reason END,
    updated_at = now()
  WHERE d.id = p_id
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_insert_deal(jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.crm_update_deal(uuid, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_insert_deal(jsonb, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.crm_update_deal(uuid, jsonb, text, uuid) TO service_role;

