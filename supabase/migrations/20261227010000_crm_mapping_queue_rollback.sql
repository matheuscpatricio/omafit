-- Rollback for 20261227010000_crm_mapping_queue.sql
DROP FUNCTION IF EXISTS public.crm_claim_mapping_item(uuid, uuid, uuid, text);
DROP TABLE IF EXISTS public.crm_mapping_items;
DROP TABLE IF EXISTS public.crm_mapping_batches;
