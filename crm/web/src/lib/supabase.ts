import { createClient, type SupabaseClient } from "@supabase/supabase-js";

declare global {
  interface Window {
    __OMAFIT_CRM_CONFIG__?: {
      supabaseUrl?: string | null;
      supabaseAnonKey?: string | null;
    };
  }
}

const runtimeConfig =
  typeof window !== "undefined" ? window.__OMAFIT_CRM_CONFIG__ : undefined;

const supabaseUrl =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ||
  runtimeConfig?.supabaseUrl ||
  undefined;

const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ||
  runtimeConfig?.supabaseAnonKey ||
  undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
