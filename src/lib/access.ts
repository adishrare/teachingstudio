/** Asks the "access-check" function whether this teacher's account may use Wingfold Edu (decided in Wingfold Control). */
import { getSupabaseClient } from "./supabase";

export interface AccessState {
  allowed: boolean;
  reason: string;
  message: string;
}

const OPEN: AccessState = { allowed: true, reason: "unchecked", message: "" };

/** Never throws: if the check cannot be made, the teacher is let in (a short outage must not lock people out). */
export async function checkAccess(): Promise<AccessState> {
  const sb = getSupabaseClient();
  if (!sb) return OPEN;
  try {
    const { data, error } = await sb.functions.invoke("access-check", { body: {} });
    if (data && typeof data === "object" && "allowed" in data) return data as AccessState;
    const ctx = (error as { context?: Response } | null)?.context;
    if (ctx && ctx.status === 401) return { allowed: false, reason: "signed_out", message: "Your sign-in has expired. Please sign in again." };
    return OPEN;
  } catch {
    return OPEN;
  }
}
