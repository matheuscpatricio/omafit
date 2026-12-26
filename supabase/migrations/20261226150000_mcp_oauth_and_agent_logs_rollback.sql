-- Rollback for 20261226150000_mcp_oauth_and_agent_logs.sql
DROP POLICY IF EXISTS "agent_access_log_select_own" ON public.agent_access_log;
DROP TABLE IF EXISTS public.agent_access_log;
DROP TABLE IF EXISTS public.oauth_tokens;
DROP TABLE IF EXISTS public.oauth_authorization_codes;
DROP TABLE IF EXISTS public.oauth_clients;
