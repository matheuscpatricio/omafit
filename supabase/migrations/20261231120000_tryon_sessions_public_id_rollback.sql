BEGIN;

DROP TABLE IF EXISTS public.tryon_session_public_id_rollout;
DROP INDEX IF EXISTS public.idx_tryon_sessions_public_id;
ALTER TABLE public.tryon_sessions DROP COLUMN IF EXISTS public_id;

COMMIT;
