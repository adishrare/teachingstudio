import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export const isSupabaseConfigured =
  supabaseUrl.startsWith("https://") &&
  !supabaseUrl.includes("your-project-ref") &&
  supabaseAnonKey.length > 20;

let client: SupabaseClient | null = null;

// SEC-13: PKCE flow for browser sign-in; SEC-16: public anon key only.
export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        flowType: "pkce",
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    });
  }
  return client;
}

// SEC-15: Narrowest Google OAuth scopes required (never full Drive access at login).
export const GOOGLE_SIGNIN_SCOPES = "openid email profile";
