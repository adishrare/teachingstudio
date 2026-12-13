/** First sign-in for students: roll numbers → mailed link → one-time code → password. */
import { getSupabaseClient } from "./supabase";

export interface AccessResult {
  ok: boolean;
  reason?: string;
  message?: string;
  hint?: string;
  sentTo?: string;
  email?: string;
}

async function call(body: Record<string, unknown>): Promise<AccessResult> {
  const sb = getSupabaseClient();
  if (!sb) return { ok: false, reason: "offline", message: "Wingfold Edu is not connected to its database in this preview." };
  const { data, error } = await sb.functions.invoke("student-access", { body });
  if (data && typeof data === "object") return data as AccessResult;
  // The function answers every expected problem with a message; this is a failure to reach it at all.
  void error;
  return { ok: false, reason: "error", message: "We could not reach Wingfold Edu just now. Please try again in a few minutes." };
}

export const startStudentAccess = (v: { instituteRollNo: string; universityRollNo: string; email: string }) => call({ action: "start", ...v });
export const verifyStudentLink = (token: string) => call({ action: "verify", token });

/** Asks Supabase to mail the 6-digit sign-in code to the registered email. */
export async function sendStudentCode(email: string): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return "Wingfold Edu is not connected to its database in this preview.";
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (!error) return null;
  return error.status === 429 ? "Too many codes were asked for. Please wait a few minutes and try again." : "We could not send the code just now. Please try again.";
}
