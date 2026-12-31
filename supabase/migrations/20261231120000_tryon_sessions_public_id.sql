-- Bind try-on sessions to the widget that created them (omafit #113).
--
-- tryon-status now requires the caller to send the widget public_id and compares it
-- with the public_id stored on the session. public.tryon_sessions had no public_id
-- column, so this migration adds it.
--
-- Deploy order: apply this migration BEFORE deploying the updated tryon and
-- tryon-status Edge Functions. The updated tryon writes public_id on insert, and
-- tryon-status selects the column.
--
-- Backfill: session_analytics.tryon_session_id is a unique FK to tryon_sessions.id,
-- and session_analytics.public_id records the widget that started the session.
-- Sessions with no analytics row, or whose analytics row has no public_id, stay
-- NULL. tryon-status treats those legacy rows as readable by any caller that
-- sends a public_id (the same exposure they had before #113), while sessions
-- created after this migration must match.

ALTER TABLE public.tryon_sessions
  ADD COLUMN IF NOT EXISTS public_id text;

UPDATE public.tryon_sessions AS s
SET public_id = btrim(a.public_id)
FROM public.session_analytics AS a
WHERE a.tryon_session_id = s.id
  AND s.public_id IS NULL
  AND NULLIF(btrim(a.public_id), '') IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tryon_sessions_public_id
  ON public.tryon_sessions (public_id)
  WHERE public_id IS NOT NULL;

-- Marks when widget binding started. tryon-status uses it so that a NULL
-- public_id is tolerated only for sessions created before this migration.
CREATE TABLE IF NOT EXISTS public.tryon_session_public_id_rollout (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enforced_from timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.tryon_session_public_id_rollout (id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.tryon_session_public_id_rollout ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.tryon_session_public_id_rollout FROM anon, authenticated;
