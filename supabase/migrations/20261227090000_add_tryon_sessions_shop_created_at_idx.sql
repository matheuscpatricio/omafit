-- Composite index for per-store analytics, heatmaps, and sales recovery queries.
CREATE INDEX IF NOT EXISTS idx_tryon_sessions_shop_name_created_at
  ON public.tryon_sessions (shop_name, created_at DESC);
