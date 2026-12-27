-- Omafit Sales CRM — Store Mapping Queue (crm_mapping_batches, crm_mapping_items)
-- Isolated to crm_* tables with strict RLS and atomic agent claim RPC.

CREATE TABLE IF NOT EXISTS public.crm_mapping_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  owner_user_id uuid NOT NULL REFERENCES public.crm_users(id) ON DELETE RESTRICT,
  created_by_user_id uuid NOT NULL REFERENCES public.crm_users(id) ON DELETE RESTRICT,
  region text,
  notes text,
  auto_queue_outreach boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.crm_mapping_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.crm_mapping_batches(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES public.crm_users(id) ON DELETE RESTRICT,
  raw_input text NOT NULL,
  store_name text,
  domain text,
  website_url text,
  instagram_handle text,
  notes text,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'mapped', 'duplicate_protected', 'opted_out', 'error')),
  account_id uuid REFERENCES public.crm_accounts(id) ON DELETE SET NULL,
  deal_id uuid REFERENCES public.crm_deals(id) ON DELETE SET NULL,
  outreach_id uuid REFERENCES public.crm_outreach_queue(id) ON DELETE SET NULL,
  claimed_by text,
  claimed_at timestamptz,
  completed_at timestamptz,
  result_summary text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_crm_mapping_batches_owner_created
  ON public.crm_mapping_batches (owner_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_crm_mapping_items_batch_created
  ON public.crm_mapping_items (batch_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_crm_mapping_items_queue
  ON public.crm_mapping_items (status, created_at ASC)
  WHERE status IN ('queued', 'processing');

CREATE INDEX IF NOT EXISTS idx_crm_mapping_items_owner_status
  ON public.crm_mapping_items (owner_user_id, status);

CREATE INDEX IF NOT EXISTS idx_crm_mapping_items_domain
  ON public.crm_mapping_items (domain)
  WHERE domain IS NOT NULL;

DROP TRIGGER IF EXISTS crm_mapping_batches_updated_at_trg ON public.crm_mapping_batches;
CREATE TRIGGER crm_mapping_batches_updated_at_trg
  BEFORE UPDATE ON public.crm_mapping_batches
  FOR EACH ROW EXECUTE FUNCTION public.crm_set_updated_at();

DROP TRIGGER IF EXISTS crm_mapping_items_updated_at_trg ON public.crm_mapping_items;
CREATE TRIGGER crm_mapping_items_updated_at_trg
  BEFORE UPDATE ON public.crm_mapping_items
  FOR EACH ROW EXECUTE FUNCTION public.crm_set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security (RLS)
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_mapping_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_mapping_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_mapping_batches, public.crm_mapping_items FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_mapping_batches, public.crm_mapping_items TO authenticated;

-- crm_mapping_batches: admin sees/manages all; rep sees/creates only their own batches
DROP POLICY IF EXISTS crm_mapping_batches_admin_all ON public.crm_mapping_batches;
CREATE POLICY crm_mapping_batches_admin_all ON public.crm_mapping_batches
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());

DROP POLICY IF EXISTS crm_mapping_batches_owner_select ON public.crm_mapping_batches;
CREATE POLICY crm_mapping_batches_owner_select ON public.crm_mapping_batches
  FOR SELECT TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND owner_user_id = public.crm_current_user_id());

DROP POLICY IF EXISTS crm_mapping_batches_owner_insert ON public.crm_mapping_batches;
CREATE POLICY crm_mapping_batches_owner_insert ON public.crm_mapping_batches
  FOR INSERT TO authenticated
  WITH CHECK (
    public.crm_current_user_id() IS NOT NULL
    AND owner_user_id = public.crm_current_user_id()
    AND created_by_user_id = public.crm_current_user_id()
  );

DROP POLICY IF EXISTS crm_mapping_batches_owner_update ON public.crm_mapping_batches;
CREATE POLICY crm_mapping_batches_owner_update ON public.crm_mapping_batches
  FOR UPDATE TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND owner_user_id = public.crm_current_user_id())
  WITH CHECK (owner_user_id = public.crm_current_user_id());

-- crm_mapping_items: admin sees/manages all; rep sees/creates only their own items
DROP POLICY IF EXISTS crm_mapping_items_admin_all ON public.crm_mapping_items;
CREATE POLICY crm_mapping_items_admin_all ON public.crm_mapping_items
  FOR ALL TO authenticated
  USING (public.crm_is_admin()) WITH CHECK (public.crm_is_admin());

DROP POLICY IF EXISTS crm_mapping_items_owner_select ON public.crm_mapping_items;
CREATE POLICY crm_mapping_items_owner_select ON public.crm_mapping_items
  FOR SELECT TO authenticated
  USING (public.crm_current_user_id() IS NOT NULL AND owner_user_id = public.crm_current_user_id());

DROP POLICY IF EXISTS crm_mapping_items_owner_insert ON public.crm_mapping_items;
CREATE POLICY crm_mapping_items_owner_insert ON public.crm_mapping_items
  FOR INSERT TO authenticated
  WITH CHECK (public.crm_current_user_id() IS NOT NULL AND owner_user_id = public.crm_current_user_id());

-- ---------------------------------------------------------------------------
-- Atomic claim RPC for commercial MCP agents (service_role only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_claim_mapping_item(
  p_item_id uuid DEFAULT NULL,
  p_batch_id uuid DEFAULT NULL,
  p_owner_user_id uuid DEFAULT NULL,
  p_claimed_by text DEFAULT 'agent'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.crm_mapping_items;
  v_target_id uuid;
BEGIN
  IF p_item_id IS NOT NULL THEN
    UPDATE public.crm_mapping_items
    SET status = 'processing',
        claimed_by = coalesce(nullif(trim(p_claimed_by), ''), 'agent'),
        claimed_at = now(),
        updated_at = now()
    WHERE id = p_item_id
      AND status = 'queued'
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    RETURN to_jsonb(v_row);
  END IF;

  SELECT id INTO v_target_id
  FROM public.crm_mapping_items
  WHERE status = 'queued'
    AND (p_batch_id IS NULL OR batch_id = p_batch_id)
    AND (p_owner_user_id IS NULL OR owner_user_id = p_owner_user_id)
  ORDER BY created_at ASC, id ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF v_target_id IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE public.crm_mapping_items
  SET status = 'processing',
      claimed_by = coalesce(nullif(trim(p_claimed_by), ''), 'agent'),
      claimed_at = now(),
      updated_at = now()
  WHERE id = v_target_id
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.crm_claim_mapping_item(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_claim_mapping_item(uuid, uuid, uuid, text) TO service_role;
