/**
 * Stands in for src/lib/supabase.ts inside the extension: the same library code runs, but against the
 * extension's OWN sign-in. The session is kept in the extension's private storage (web pages cannot read it),
 * renewed by the extension while it is open, and removed when the person signs out.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const api: any = (globalThis as any).browser ?? (globalThis as any).chrome;
const area = () => api.storage.local;
const storage = {
  getItem: async (k: string): Promise<string | null> => ((await area().get(k))[k] as string | undefined) ?? null,
  setItem: async (k: string, v: string): Promise<void> => { await area().set({ [k]: v }); },
  removeItem: async (k: string): Promise<void> => { await area().remove(k); },
};

let client: SupabaseClient | null = null;
export function initClient(url: string, anonKey: string): SupabaseClient {
  client = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storage, storageKey: "wingfold-extension-auth" },
  });
  return client;
}
export const isSupabaseConfigured = true;
export const getSupabaseClient = (): SupabaseClient | null => client;
export const GOOGLE_SIGNIN_SCOPES = "openid email profile";
