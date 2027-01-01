/**
 * Stands in for src/lib/supabase.ts inside the extension: the same library code runs, but against the
 * sign-in lent by the website, with nothing stored and nothing refreshed here.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;
export function useSession(url: string, anonKey: string, accessToken: string) {
  client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}
export const isSupabaseConfigured = true;
export const getSupabaseClient = (): SupabaseClient | null => client;
export const GOOGLE_SIGNIN_SCOPES = "openid email profile";
