-- Zero-downtime deduplication cache key on tryon_sessions.
-- Safe to deploy before or after the Edge Function update: the Edge Function
-- tolerates a missing column and falls back gracefully.

ALTER TABLE public.tryon_sessions
  ADD COLUMN IF NOT EXISTS dedupe_key text;

-- Note: run CREATE INDEX CONCURRENTLY outside a transaction block when applying
-- manually via psql/Supabase SQL editor.
CREATE INDEX IF NOT EXISTS idx_tryon_sessions_dedupe_completed
  ON public.tryon_sessions (dedupe_key, created_at DESC)
  WHERE dedupe_key IS NOT NULL
    AND fashn_status = 'completed'
    AND result_image IS NOT NULL;
