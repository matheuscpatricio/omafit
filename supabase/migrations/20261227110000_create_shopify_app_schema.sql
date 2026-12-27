-- Dedicated non-PostgREST schema for Shopify app Prisma tables (Session, WidgetSuggestionPairStat, WidgetStoreProfile).
-- Keeping Session outside public prevents PostgREST anon/authenticated exposure of Shopify OAuth tokens.
CREATE SCHEMA IF NOT EXISTS shopify_app;
