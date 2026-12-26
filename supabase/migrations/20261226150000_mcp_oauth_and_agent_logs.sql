-- PR-1 (mcp-oauth-infra): OAuth 2.1 + PKCE + DCR tables and agent access audit log for Remote MCP
-- Idempotent migration; rollback in 20261226150000_mcp_oauth_and_agent_logs_rollback.sql
-- Privacy rule: zero PII, email, phone, or photo columns in any OAuth or agent audit table.

-- 1. OAuth 2.1 Dynamic Client Registration (RFC 7591) & registered clients
CREATE TABLE IF NOT EXISTS public.oauth_clients (
  client_id text PRIMARY KEY,
  client_secret_hash text,
  client_name text NOT NULL,
  redirect_uris text[] NOT NULL CHECK (cardinality(redirect_uris) >= 1),
  grant_types text[] NOT NULL DEFAULT ARRAY['authorization_code', 'refresh_token'],
  response_types text[] NOT NULL DEFAULT ARRAY['code'],
  token_endpoint_auth_method text NOT NULL DEFAULT 'none'
    CHECK (token_endpoint_auth_method IN ('none', 'client_secret_post', 'client_secret_basic')),
  scope text NOT NULL DEFAULT 'measurements:read measurements:write',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS oauth_clients_active_idx
  ON public.oauth_clients (is_active)
  WHERE is_active = true;

-- 2. Single-use PKCE S256 authorization codes (stored hashed only)
CREATE TABLE IF NOT EXISTS public.oauth_authorization_codes (
  code_hash text PRIMARY KEY,
  client_id text NOT NULL REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  shopper_id uuid NOT NULL REFERENCES public.shoppers(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  scope text NOT NULL,
  code_challenge text NOT NULL,
  code_challenge_method text NOT NULL DEFAULT 'S256'
    CHECK (code_challenge_method = 'S256'),
  resource text,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS oauth_authorization_codes_expires_idx
  ON public.oauth_authorization_codes (expires_at);

CREATE INDEX IF NOT EXISTS oauth_authorization_codes_shopper_idx
  ON public.oauth_authorization_codes (shopper_id);

-- 3. OAuth 2.1 access and refresh tokens (stored as SHA-256 hashes only)
CREATE TABLE IF NOT EXISTS public.oauth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  token_type text NOT NULL CHECK (token_type IN ('access', 'refresh')),
  family_id uuid NOT NULL DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  shopper_id uuid NOT NULL REFERENCES public.shoppers(id) ON DELETE CASCADE,
  scope text NOT NULL,
  resource text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE INDEX IF NOT EXISTS oauth_tokens_shopper_active_idx
  ON public.oauth_tokens (shopper_id, token_type)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS oauth_tokens_family_idx
  ON public.oauth_tokens (family_id);

CREATE INDEX IF NOT EXISTS oauth_tokens_expires_idx
  ON public.oauth_tokens (expires_at);

-- 4. Append-only audit log for every agent MCP tool call / auth decision (zero PII/photos)
CREATE TABLE IF NOT EXISTS public.agent_access_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shopper_id uuid REFERENCES public.shoppers(id) ON DELETE CASCADE,
  client_id text,
  token_id uuid REFERENCES public.oauth_tokens(id) ON DELETE SET NULL,
  tool_name text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('allowed', 'consent_denied', 'unauthorized', 'error')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_access_log_shopper_created_idx
  ON public.agent_access_log (shopper_id, created_at DESC)
  WHERE shopper_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS agent_access_log_client_created_idx
  ON public.agent_access_log (client_id, created_at DESC);

-- 5. Row Level Security: server-only for OAuth tables; read-own for shopper audit transparency
ALTER TABLE public.oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_authorization_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_access_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.oauth_clients FROM anon, authenticated;
REVOKE ALL ON public.oauth_authorization_codes FROM anon, authenticated;
REVOKE ALL ON public.oauth_tokens FROM anon, authenticated;
REVOKE ALL ON public.agent_access_log FROM anon, authenticated;

GRANT SELECT ON public.agent_access_log TO authenticated;

DROP POLICY IF EXISTS "agent_access_log_select_own" ON public.agent_access_log;
CREATE POLICY "agent_access_log_select_own"
  ON public.agent_access_log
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
