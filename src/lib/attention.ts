/** Students who need attention and the teacher remedial inbox (DA-24 to DA-28): client side of migration 063 and the attention-draft function. */
import { getSupabaseClient } from "./supabase";

export type CaseCategory = "single" | "special" | "attendance";
export type CaseStatus = "proposed" | "approved" | "closed" | "dismissed";
export const CATEGORY_LABEL: Record<CaseCategory, string> = { single: "One subject needs help", special: "Needs special attention", attendance: "Low attendance" };
export const CASE_STATUS_LABEL: Record<CaseStatus, string> = { proposed: "To review", approved: "Approved", closed: "Closed", dismissed: "Dismissed" };

export interface CaseSubject { courseId: string; code: string; name: string; type: string; teacherId?: string; percentile: number | null; attendance: number | null; tests: number | null; assignments: number | null; weak: boolean }
export interface RemedialRequestRow { id: string; courseId: string; code: string; teacher: string; note: string; status: "sent" | "accepted" | "declined"; reply: string; respondedAt: string | null; sentAt: string }
export interface AttentionCase {
  id: string; roll: string; name: string; category: CaseCategory; status: CaseStatus; plan: string; aiUsed: boolean; mentor: boolean; counselling: boolean; closedReason: string;
  baseline: number | null; createdAt: string;
  evidence: { combined: number | null; attendance: number | null; slowSubjects: number; lowAttendance: boolean; subjects: CaseSubject[] };
  now: { combined: number | null; attendance: number | null; slowSubjects: number } | null;
  requests: RemedialRequestRow[];
}
export interface AttentionDraft { plan: string; notes: { code: string; note: string }[]; mentor: boolean; counselling: boolean }
export interface InboxItem { id: string; courseId: string; code: string; course: string; student: string; roll: string; note: string; status: "sent" | "accepted" | "declined"; reply: string; sentAt: string; respondedAt: string | null; evidence: Omit<CaseSubject, "courseId" | "teacherId"> | null }

const DENIED: Record<string, string> = { signin: "Please sign in again.", not_admin: "This account has no administrator access.", two_step: "Two-step verification is needed first.", department: "You do not administer that department." };
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Wingfold Edu is not connected to its database in this preview.");
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  const d = data as { denied?: string } | null;
  if (d && typeof d === "object" && !Array.isArray(d) && typeof d.denied === "string") throw new Error(DENIED[d.denied] ?? "Not allowed.");
  return data as T;
}

export const refreshAttention = (dept: string, year: string) => rpc<{ ok: boolean; new?: number; recovered?: number; error?: string }>("adm_attention_refresh", { p_dept: dept, p_year: year });
export async function attentionCases(dept: string, year: string): Promise<AttentionCase[]> {
  const r = await rpc<unknown>("adm_attention", { p_dept: dept, p_year: year });
  return Array.isArray(r) ? (r as AttentionCase[]) : [];
}
export async function approveCase(id: string, plan: string, requests: { courseId: string; note: string }[], mentor: boolean, counselling: boolean, aiUsed: boolean) {
  const r = await rpc<{ ok: boolean; requests?: number; error?: string }>("adm_attention_approve", { p_case: id, p_plan: plan, p_requests: requests, p_mentor: mentor, p_counselling: counselling, p_ai_used: aiUsed });
  if (!r.ok) throw new Error(r.error === "closed" ? "This case is already closed." : "The plan could not be saved.");
  return r.requests ?? 0;
}
export async function closeCase(id: string, reason: string, dismiss: boolean) {
  const r = await rpc<{ ok: boolean }>("adm_attention_close", { p_case: id, p_reason: reason, p_dismiss: dismiss });
  if (!r.ok) throw new Error("This case is already closed.");
}
/** Ask for an AI draft: the function itself fetches the pseudonymised evidence, so no personal data leaves the browser. */
export async function draftAttention(caseId: string): Promise<AttentionDraft> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Wingfold Edu is not connected to its database in this preview.");
  const { data, error } = await sb.functions.invoke("attention-draft", { body: { caseId } });
  if (error) {
    let code = "";
    try { const ctx = (error as { context?: Response }).context; if (ctx && typeof ctx.json === "function") code = ((await ctx.json()) as { error?: string }).error ?? ""; } catch { /* ignore */ }
    if (!code && /failed to send a request|not found|404/i.test(error.message)) code = "function_unreachable";
    throw new Error(code === "ai_not_enabled" ? "AI drafting is switched off until the Groq data-use check is confirmed. Write the plan yourself." : code === "function_unreachable" ? "The attention-draft function is not deployed yet. Write the plan yourself for now." : code === "admins_only" ? "Only administrators of the department can use AI drafting." : "The AI service did not answer. Write the plan yourself or try later.");
  }
  const r = data as { ok?: boolean; draft?: AttentionDraft };
  if (!r?.ok || !r.draft) throw new Error("The AI service did not answer. Write the plan yourself or try later.");
  return r.draft;
}

export async function myRemedialRequests(): Promise<InboxItem[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];
  const { data, error } = await sb.rpc("my_remedial_requests");
  return !error && Array.isArray(data) ? (data as InboxItem[]) : [];
}
export async function respondRemedial(id: string, accept: boolean, reply: string) {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Not connected.");
  const { data, error } = await sb.rpc("remedial_respond", { p_request: id, p_decision: accept ? "accept" : "decline", p_reply: reply });
  if (error) throw new Error(error.message);
  const r = data as { ok?: boolean; error?: string };
  if (!r?.ok) throw new Error(r?.error === "reason" ? "Please give a reason when you decline." : r?.error === "answered" ? "This request was already answered." : "This request could not be answered.");
}
