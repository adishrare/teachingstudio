/** Password changes and student password resets, done by the "account" function so the server checks them. */
import { getSupabaseClient } from "./supabase";

export interface AccountResult {
  ok: boolean;
  reason?: string;
  message?: string;
  temporaryPassword?: string;
  email?: string;
  name?: string;
}

async function call(body: Record<string, unknown>): Promise<AccountResult> {
  const sb = getSupabaseClient();
  if (!sb) return { ok: false, reason: "offline", message: "Wingfold Edu is not connected to its database in this preview." };
  const { data, error } = await sb.functions.invoke("account", { body });
  if (data && typeof data === "object" && "ok" in data) return data as AccountResult;
  // A refused request (wrong password and so on) arrives as an error whose body holds the message.
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    const d = (await ctx.json().catch(() => null)) as AccountResult | null;
    if (d && typeof d === "object" && "ok" in d) return d;
  }
  return { ok: false, reason: "error", message: "We could not reach Wingfold Edu just now. Please try again in a few minutes." };
}

/** `current` is needed when the account already has a password. */
export async function changePassword(next: string, current?: string): Promise<AccountResult> {
  const r = await call({ action: "change_password", next, current });
  if (r.ok) await getSupabaseClient()?.auth.refreshSession();
  return r;
}

export const resetStudentPassword = (studentId: string) => call({ action: "reset_student_password", studentId });
