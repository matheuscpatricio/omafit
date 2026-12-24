import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

const DEFAULT_CHUNK_SIZE = 500;

/** Upsert em lotes para campanhas com dezenas de milhares de destinatários. */
export async function upsertCampaignRecipientsBatched(
  supabase: SupabaseClient,
  rows: Record<string, unknown>[],
  chunkSize = DEFAULT_CHUNK_SIZE,
): Promise<number> {
  if (!rows.length) return 0;
  const size = Math.max(50, chunkSize);
  for (let offset = 0; offset < rows.length; offset += size) {
    const chunk = rows.slice(offset, offset + size);
    const { error } = await supabase
      .from("whatsapp_campaign_recipients")
      .upsert(chunk, { onConflict: "campaign_id,profile_id", ignoreDuplicates: true });
    if (error) throw error;
  }
  return rows.length;
}
