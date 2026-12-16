/** Shared question banks (QB-1 to QB-5): client side of migration 071. */
import { getSupabaseClient } from "./supabase";
import { createId, type QuestionItem, type WorkspaceState } from "./store";
import type { BloomLevel } from "./assessment-framework";

export interface SharedQ {
  id: string; scope: "institute" | "all"; origin: "own" | "previous_paper"; paperRef: string; courseCode: string; courseName: string; topic: string; coStatement: string;
  text: string; options: string[]; correctIndex: number; explanation: string; bloom: number; verb: string; created_at: string; withdrawn: boolean;
  mine: boolean; author: string | null; anonymous: boolean; imports: number; imported: boolean;
}
export interface BankSearch { code: string; query: string; bloom: number | null; scope: "" | "institute" | "all"; mine: boolean }

const rpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<T | null> => {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc(fn, args);
  return error ? null : (data as T);
};
export async function searchBank(s: BankSearch): Promise<{ items: SharedQ[]; member: boolean } | null> {
  const r = await rpc<{ ok: boolean; items: SharedQ[]; member: boolean }>("qb_search", { p_query: s.query, p_code: s.code, p_bloom: s.bloom, p_scope: s.scope, p_mine: s.mine });
  return r && r.ok && Array.isArray(r.items) ? { items: r.items, member: r.member } : null;
}
export async function publishQuestions(ids: string[], scope: "institute" | "all", anonymous: boolean, origin: "own" | "previous_paper", paperRef: string) {
  const r = await rpc<{ ok: boolean; published?: number; alreadyShared?: number; error?: string }>("qb_publish", { p_ids: ids, p_scope: scope, p_anonymous: anonymous, p_origin: origin, p_paper_ref: paperRef });
  return r ?? { ok: false, error: "failed" };
}
export const withdrawQuestion = async (id: string) => Boolean((await rpc<{ ok: boolean }>("qb_withdraw", { p_id: id }))?.ok);

/** Takes a shared question into the teacher's own course as a DRAFT, tagged to the CO the teacher chooses. The teacher reviews and approves it there. */
export async function importQuestion(state: WorkspaceState, id: string, courseId: string, coId: string, topicId?: string): Promise<{ state: WorkspaceState } | { error: string }> {
  const r = await rpc<{ ok: boolean; text: string; options: [string, string, string, string]; correctIndex: number; explanation: string; bloom: number; verb: string; sourceRef: string }>("qb_import", { p_id: id });
  if (!r || !r.ok) return { error: "That question is no longer available." };
  if (!state.courses.some((c) => c.id === courseId) || !state.courseOutcomes.some((o) => o.id === coId && o.courseId === courseId)) return { error: "Choose your course and outcome first." };
  const q: QuestionItem = {
    id: createId(), courseId, coId, topicId, text: r.text, options: r.options, correctIndex: r.correctIndex, explanation: r.explanation ?? "",
    bloomLevel: Math.min(6, Math.max(1, r.bloom)) as BloomLevel, verb: r.verb ?? "", marks: 1, timeSec: 30, sourceRef: r.sourceRef, status: "draft", createdBy: "teacher",
  };
  return { state: { ...state, questions: [...state.questions, q] } };
}
export const publishMessage = (r: { ok: boolean; published?: number; alreadyShared?: number; error?: string }) =>
  r.ok ? `${r.published} question${r.published === 1 ? "" : "s"} shared${r.alreadyShared ? `, ${r.alreadyShared} already shared` : ""}.`
  : r.error === "paper_ref" ? "Say which paper they come from (for example MAKAUT 2024)." : r.error === "count" ? "Choose between 1 and 100 questions." : "That did not work. Please try again.";
