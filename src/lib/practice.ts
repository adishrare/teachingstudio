/** Student wallet and practice (decided 2026-12-16): client side of migration 070 and the practice-gen Edge Function. Practice only; never marks. */
import { getSupabaseClient } from "./supabase";

export interface Wallet { ok: boolean; free: number; earned: number; purchased: number; freeMonthly: number; earnCap: number }
export interface PracticeTarget { coId: string; code: string; statement: string; answers?: number; accuracy?: number }
export interface Targets { ok: boolean; cos: PracticeTarget[]; allCos: PracticeTarget[]; practiceOn: boolean }
export interface PracticeQ { text: string; options: string[]; correct?: number; explanation?: string; co: string; bloom: number }
export interface PracticeSet { ok: boolean; id: string; source: "bank" | "ai"; submitted: boolean; score: number | null; answers: number[] | null; questions: PracticeQ[]; total?: number }
export interface Pack { code: string; label: string; questions: number; price: number }
export interface HistoryRow { id: string; source: "bank" | "ai"; score: number | null; total: number; submitted: boolean; at: string }
export interface OrderRow { id: string; pack: string; questions: number; price: number; status: "pending" | "paid" | "cancelled"; at: string }

const MESSAGES: Record<string, string> = {
  ai_not_enabled: "Fresh AI questions are not switched on yet. Questions from your teacher's approved bank are free.",
  credits: "You do not have enough practice credits for that many fresh questions.",
  daily: "You have reached today's limit for fresh questions. Try again tomorrow.",
  off: "Your teacher has switched practice off for this course.",
  none: "There are no approved questions for that choice yet.",
  limit: "You have started many free sets today. Try again tomorrow.",
  no_outcomes: "This course has no outcomes yet, so questions cannot be made.",
  ai_failed: "The questions could not be made. No credits were taken. Please try again.",
};
export const practiceMessage = (code: string) => MESSAGES[code] ?? "That did not work. Please try again.";

const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> => {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc(fn, args);
  return error ? null : (data as T);
};
export const walletBalance = async () => { const r = await rpc<Wallet>("wallet_balance"); return r && r.ok ? r : null; };
export const practiceTargets = async (courseId: string) => { const r = await rpc<Targets>("practice_targets", { p_course: courseId }); return r && r.ok && Array.isArray(r.allCos) ? r : null; };
export const practiceHistory = async (courseId: string) => { const r = await rpc<HistoryRow[]>("practice_history", { p_course: courseId }); return Array.isArray(r) ? r : []; };
export const walletPacks = async () => { const r = await rpc<Pack[]>("wallet_packs"); return Array.isArray(r) ? r : []; };
export const walletOrders = async () => { const r = await rpc<OrderRow[]>("wallet_my_orders"); return Array.isArray(r) ? r : []; };
export async function startBankPractice(courseId: string, cos: string[], n: number): Promise<{ id?: string; error?: string }> {
  const r = await rpc<{ ok: boolean; id?: string; error?: string }>("practice_start_bank", { p_course: courseId, p_cos: cos, p_n: n });
  return r?.ok ? { id: r.id } : { error: r?.error ?? "failed" };
}
export async function startAiPractice(courseId: string, cos: string[], n: number): Promise<{ id?: string; error?: string }> {
  const sb = getSupabaseClient();
  if (!sb) return { error: "failed" };
  const { data, error } = await sb.functions.invoke("practice-gen", { body: { courseId, cos, n } });
  if (error) {
    let code = "";
    try { const ctx = (error as { context?: Response }).context; if (ctx && typeof ctx.json === "function") code = ((await ctx.json()) as { error?: string }).error ?? ""; } catch { /* ignore */ }
    return { error: code || (/failed to send a request|not found|404/i.test(error.message) ? "ai_not_enabled" : "ai_failed") };
  }
  const r = data as { ok: boolean; id?: string; error?: string } | null;
  return r?.ok ? { id: r.id } : { error: r?.error ?? "ai_failed" };
}
export const getPracticeSet = async (id: string) => { const r = await rpc<PracticeSet>("practice_get", { p_set: id }); return r && r.ok ? r : null; };
export async function submitPractice(id: string, answers: number[]) { const r = await rpc<PracticeSet>("practice_submit", { p_set: id, p_answers: answers }); return r && r.ok ? r : null; }
export async function orderPack(code: string): Promise<{ ok: boolean; error?: string }> { return (await rpc<{ ok: boolean; error?: string }>("wallet_order_create", { p_pack: code })) ?? { ok: false, error: "failed" }; }
export async function setPracticeEnabled(courseId: string, on: boolean) { const r = await rpc<{ ok: boolean }>("practice_course_save", { p_course: courseId, p_enabled: on }); if (!r?.ok) throw new Error("Only the course teacher can change this."); }
