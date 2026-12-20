import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export function parseStorageRef(ref: string | null | undefined): { bucket: string; path: string } | null {
  const value = String(ref || "").trim();
  if (!value.startsWith("storage://")) return null;
  const rest = value.slice("storage://".length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const bucket = rest.slice(0, slash).trim();
  const path = rest.slice(slash + 1).trim();
  if (!bucket || !path) return null;
  return { bucket, path };
}

/** Remove objetos do Storage a partir de referências storage:// */
export async function purgeStorageRefs(
  supabase: SupabaseClient,
  refs: Array<string | null | undefined>,
): Promise<number> {
  const byBucket = new Map<string, Set<string>>();
  for (const ref of refs) {
    const parsed = parseStorageRef(ref);
    if (!parsed) continue;
    if (!byBucket.has(parsed.bucket)) byBucket.set(parsed.bucket, new Set());
    byBucket.get(parsed.bucket)!.add(parsed.path);
  }

  let removed = 0;
  for (const [bucket, pathSet] of byBucket) {
    const paths = [...pathSet];
    for (let i = 0; i < paths.length; i += 100) {
      const chunk = paths.slice(i, i + 100);
      const { error } = await supabase.storage.from(bucket).remove(chunk);
      if (!error) removed += chunk.length;
      else console.warn("[storage-purge] remove failed", bucket, error.message);
    }
  }
  return removed;
}
