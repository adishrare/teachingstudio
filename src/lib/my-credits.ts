/** The signed-in person's own AI credits, from the "my-credits" function (which asks Wingfold Control). */
import { getSupabaseClient } from "./supabase";

export interface MyCredits {
  known: boolean;
  plan?: string | null;
  balance?: { total: number; monthly: number; monthlyAllowance: number; signup: number; purchased: number };
  usedThisMonth?: number;
  periodStart?: string;
  actions?: { action: string; credits: number; times: number }[];
  recent?: { at: string; action: string; credits: number; kind: "spend" | "refund" | "grant" }[];
}

export const ACTION_LABEL: Record<string, string> = {
  syllabus_ai: "Syllabus with AI", questions_ai: "Question set with AI", ca_questions: "Continuous assessment questions", practice_gen: "Practice questions",
  class_notes: "Class notes", assignment_ai: "Assignment help", ask_course: "Ask the course", other: "Other AI use",
};
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? a.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Never throws: with no database, or when the function is not set up yet, the answer is simply "not known" and nothing is shown. */
export async function loadMyCredits(): Promise<MyCredits> {
  const sb = getSupabaseClient();
  if (!sb) return { known: false };
  try {
    const { data } = await sb.functions.invoke("my-credits", { body: {} });
    return data && typeof data === "object" && (data as MyCredits).known ? (data as MyCredits) : { known: false };
  } catch {
    return { known: false };
  }
}
