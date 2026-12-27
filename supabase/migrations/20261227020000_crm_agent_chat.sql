-- Omafit Sales CRM — Partner-to-Agent Chat (crm_agent_messages)
-- Strict admin-only (partners/sócios) RLS; service_role bypasses RLS for MCP tools.

CREATE TABLE IF NOT EXISTS public.crm_agent_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_key text NOT NULL
    CHECK (agent_key IN ('ronald', 'dexter', 'all')),
  sender_type text NOT NULL
    CHECK (sender_type IN ('partner', 'agent')),
  sender_user_id uuid REFERENCES public.crm_users(id) ON DELETE SET NULL,
  sender_name text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'acknowledged', 'replied')),
  is_pinned boolean NOT NULL DEFAULT false,
  reply_to_id uuid REFERENCES public.crm_agent_messages(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_crm_agent_messages_agent_created
  ON public.crm_agent_messages (agent_key, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_crm_agent_messages_pending
  ON public.crm_agent_messages (agent_key, status, created_at ASC)
  WHERE sender_type = 'partner' AND status IN ('pending', 'acknowledged');

CREATE INDEX IF NOT EXISTS idx_crm_agent_messages_pinned
  ON public.crm_agent_messages (agent_key, created_at DESC)
  WHERE is_pinned = true;

CREATE INDEX IF NOT EXISTS idx_crm_agent_messages_reply_to
  ON public.crm_agent_messages (reply_to_id)
  WHERE reply_to_id IS NOT NULL;

DROP TRIGGER IF EXISTS crm_agent_messages_updated_at_trg ON public.crm_agent_messages;
CREATE TRIGGER crm_agent_messages_updated_at_trg
  BEFORE UPDATE ON public.crm_agent_messages
  FOR EACH ROW EXECUTE FUNCTION public.crm_set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security (RLS) — Strictly admin (sócios) only
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_agent_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.crm_agent_messages FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_agent_messages TO authenticated;

DROP POLICY IF EXISTS crm_agent_messages_admin_all ON public.crm_agent_messages;
CREATE POLICY crm_agent_messages_admin_all ON public.crm_agent_messages
  FOR ALL TO authenticated
  USING (public.crm_is_admin())
  WITH CHECK (public.crm_is_admin());
