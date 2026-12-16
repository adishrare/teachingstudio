/** "Ask my course" (AK-1 to AK-6): client side of migration 069 and the ask-course Edge Function. */
import { getSupabaseClient } from "./supabase";

export interface AskStatus { ok: boolean; enabled: boolean; offUntil: string | null; available: boolean; left: number }
export interface AskReply { ok: boolean; refused?: string; message?: string; covered?: boolean; answer?: string; sources?: { n: number; title: string; type: string }[] }
export interface TopAsk { ok: boolean; total: number; notCovered: number; refused: number; questions: { question: string; count: number; covered: boolean }[]; words: { word: string; count: number }[] }

export async function askStatus(courseId: string): Promise<AskStatus | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc("ask_course_status", { p_course: courseId });
  const r = data as AskStatus | null;
  return !error && r && r.ok ? r : null;
}
export async function askCourse(courseId: string, question: string): Promise<AskReply> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Not connected to the database in this preview.");
  const { data, error } = await sb.functions.invoke("ask-course", { body: { courseId, question } });
  if (error) {
    let code = "";
    try { const ctx = (error as { context?: Response }).context; if (ctx && typeof ctx.json === "function") code = ((await ctx.json()) as { error?: string }).error ?? ""; } catch { /* ignore */ }
    if (!code && /failed to send a request|not found|404/i.test(error.message)) code = "function_unreachable";
    throw new Error(code === "ai_not_enabled" ? "Ask my course is not switched on yet." : code === "function_unreachable" ? "Ask my course is not available yet." : "The answer could not be fetched. Please try again in a moment.");
  }
  return data as AskReply;
}
export async function saveAskSettings(courseId: string, enabled: boolean, offUntil: Date | null) {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Not connected to the database in this preview.");
  const { data, error } = await sb.rpc("ask_course_settings_save", { p_course: courseId, p_enabled: enabled, p_off_until: offUntil ? offUntil.toISOString() : null });
  if (error || !(data as { ok?: boolean } | null)?.ok) throw new Error("Only the course teacher can change this.");
}
export async function topAsked(courseId: string, days = 7): Promise<TopAsk | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc("ask_top_questions", { p_course: courseId, p_days: days });
  const r = data as TopAsk | null;
  return !error && r && r.ok ? r : null;
}
