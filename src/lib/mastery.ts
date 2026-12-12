/**
 * Mastery check: client side. Teachers create the questions with the class note (Edge function);
 * students answer through database functions that never send the right answer before the answer.
 */
import { getSupabaseClient } from "./supabase";
import type { QuestionItem } from "./store";

export interface MasterySet {
  id: string;
  classNoteId: string | null;
  title: string;
  topicIds: string[];
  status: "generating" | "draft" | "ready" | "failed" | "off";
  passPercent: number;
  error: string | null;
  createdAt: string;
  /** Question ideas with a first version. */
  questions: number;
  started: number;
  passed: number;
  forced: number;
  /** "Name, Organisation" of the collaborator who added this check, if one did. */
  addedBy?: string | null;
}

export interface MasteryQuestionView {
  qid: string;
  text: string;
  options: string[];
  answered: null | { chosen: number; correct: boolean; correctIndex: number; explanation: string };
}

export interface MasteryView {
  attemptId: string;
  setId: string;
  title: string;
  status: "in_progress" | "passed" | "forced";
  round: number;
  passPercent: number;
  total: number;
  correctCount: number;
  firstRoundPass: boolean;
  activeSeconds: number;
  questions: MasteryQuestionView[];
}

export interface MasteryAnswerResult {
  correct: boolean;
  correctIndex: number;
  explanation: string;
  roundDone: boolean;
  status: MasteryView["status"];
  view: MasteryView;
}

export interface StudentMasterySet {
  id: string;
  title: string;
  topicIds: string[];
  passPercent: number;
  status: "not_started" | "in_progress" | "passed" | "forced";
  round: number;
  total: number;
  correctCount: number;
}

export interface TopicLock {
  reason: "mastery" | "class";
  setId: string;
  setTitle: string;
}

function client() {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("The Mastery check needs the app to be connected to its database.");
  return sb;
}

export const percent = (correct: number, total: number) => (total > 0 ? Math.round((correct * 100) / total) : 0);

// ---- teacher ------------------------------------------------------------------------------------

/** Writes (or rewrites) the 20 questions for an approved class note. */
export async function generateMastery(courseId: string, noteId: string, force = false): Promise<{ setId: string; questions?: number; reused?: boolean }> {
  const sb = client();
  const { data, error } = await sb.functions.invoke("class-notes", { body: { task: "mastery", courseId, noteId, force } });
  if (error) {
    let detail = "";
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        const p = (await ctx.json()) as { error?: string; detail?: string };
        detail = p.detail || p.error || "";
      }
    } catch {
      /* not JSON */
    }
    throw new Error(detail || error.message);
  }
  return data as { setId: string; questions?: number; reused?: boolean };
}

type SetRow = {
  id: string;
  class_note_id: string | null;
  title: string;
  topic_ids: string[];
  status: MasterySet["status"];
  pass_percent: number;
  error: string | null;
  created_at: string;
  added_by_label?: string | null;
};

export async function listMasterySets(courseId: string): Promise<MasterySet[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];
  const { data: sets, error } = await sb.from("mastery_sets").select("id,class_note_id,title,topic_ids,status,pass_percent,error,created_at,added_by_label").eq("course_id", courseId).order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  const rows = (sets ?? []) as SetRow[];
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [qs, at] = await Promise.all([
    sb.from("mastery_questions").select("set_id").eq("variant", 0).in("set_id", ids),
    sb.from("mastery_attempts").select("set_id,status").in("set_id", ids),
  ]);
  const count = (list: { set_id: string; status?: string }[] | null, id: string, status?: string) => (list ?? []).filter((x) => x.set_id === id && (!status || x.status === status)).length;
  return rows.map((r) => ({
    id: r.id,
    classNoteId: r.class_note_id,
    title: r.title,
    topicIds: r.topic_ids,
    status: r.status,
    passPercent: r.pass_percent,
    error: r.error,
    createdAt: r.created_at,
    addedBy: r.added_by_label ?? null,
    questions: count(qs.data as { set_id: string }[] | null, r.id),
    started: count(at.data as { set_id: string }[] | null, r.id),
    passed: count(at.data as { set_id: string; status: string }[] | null, r.id, "passed"),
    forced: count(at.data as { set_id: string; status: string }[] | null, r.id, "forced"),
  }));
}

export async function setMasteryStatus(id: string, status: "ready" | "off") {
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status, updated_at: now };
  // Releasing asks the students to take it: they see a notice on their dashboard.
  if (status === "ready") patch.released_at = now;
  const { error } = await client().from("mastery_sets").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export interface MasteryNotice {
  setId: string;
  title: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  releasedAt: string;
  status: "not_started" | "in_progress";
  round: number;
  correctCount: number;
  total: number;
}

/** The checks the signed-in student has been asked to take and has not finished. */
export async function myMasteryNotices(): Promise<MasteryNotice[]> {
  const sb = getSupabaseClient();
  if (!sb) return [];
  const { data, error } = await sb.rpc("my_mastery_notices");
  if (error) throw new Error(error.message);
  return (data ?? []) as MasteryNotice[];
}

export interface MasteryQuestionRow {
  id: string;
  slot: number;
  variant: number;
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  bloom: number;
}

export async function listMasteryQuestions(setId: string): Promise<MasteryQuestionRow[]> {
  const { data, error } = await client().from("mastery_questions").select("*").eq("set_id", setId).order("slot").order("variant");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    slot: Number(r.slot),
    variant: Number(r.variant),
    text: String(r.text),
    options: (r.options as string[]) ?? [],
    correctIndex: Number(r.correct_index),
    explanation: String(r.explanation ?? ""),
    bloom: Number(r.bloom_level ?? 2),
  }));
}

/**
 * The question-bank copies of a check's questions (first versions only), ready to add to the
 * workspace. `mastery:<set>:<slot>` is the source reference, so nothing is added twice. Needs a CO:
 * the topic's first, else the course's first.
 */
export function bankItems(
  rows: MasteryQuestionRow[],
  set: Pick<MasterySet, "id" | "topicIds">,
  courseId: string,
  coId: string | undefined,
  existing: Pick<QuestionItem, "sourceRef">[],
  newId: () => string
): QuestionItem[] {
  if (!coId) return [];
  const have = new Set(existing.map((q) => q.sourceRef));
  return rows
    .filter((r) => r.options.length === 4)
    .filter((r) => !have.has(`mastery:${set.id}:${r.slot}.${r.variant}`))
    .map((r) => ({
      id: newId(),
      courseId,
      topicId: set.topicIds[0],
      coId,
      text: r.text,
      options: r.options as QuestionItem["options"],
      correctIndex: r.correctIndex,
      explanation: r.explanation,
      bloomLevel: Math.min(6, Math.max(1, r.bloom)) as QuestionItem["bloomLevel"],
      verb: "",
      marks: 1,
      timeSec: 45,
      sourceRef: `mastery:${set.id}:${r.slot}.${r.variant}`,
      status: "approved" as const,
      createdBy: "ai" as const,
    }));
}

// ---- student ------------------------------------------------------------------------------------

export async function studentMastery(courseId: string): Promise<StudentMasterySet[]> {
  const { data, error } = await client().rpc("mastery_course_view", { p_course: courseId });
  if (error) throw new Error(error.message);
  return ((data as { sets?: StudentMasterySet[] } | null)?.sets ?? []) as StudentMasterySet[];
}

export async function openMastery(setId: string): Promise<MasteryView> {
  const { data, error } = await client().rpc("mastery_open", { p_set: setId });
  if (error) throw new Error(error.message);
  return data as MasteryView;
}

export async function answerMastery(attemptId: string, questionId: string, choice: number): Promise<MasteryAnswerResult> {
  const { data, error } = await client().rpc("mastery_answer", { p_attempt: attemptId, p_question: questionId, p_choice: choice });
  if (error) throw new Error(error.message);
  return data as MasteryAnswerResult;
}

export async function forceEndMastery(attemptId: string): Promise<MasteryView> {
  const { data, error } = await client().rpc("mastery_force_end", { p_attempt: attemptId });
  if (error) throw new Error(error.message);
  return data as MasteryView;
}

// ---- ranks, badges and results -------------------------------------------------------------------

export interface BoardRow {
  rank: number | null;
  label: string;
  points: number;
  finished: number;
  /** Progress through all released checks, 0 to 100. */
  progress: number;
  me: boolean;
  leader: boolean;
  gold: number;
  diamond: number;
  mastery: number;
  /** Awards given by guest collaborators, newest first. */
  awards?: { title: string; by: string; org: string; at: string }[];
}

export interface Leaderboard {
  totalSets: number;
  leaderSince: string | null;
  rows: BoardRow[];
  myBadges: { kind: "gold" | "diamond" | "mastery"; earnedAt: string; topics: string[] }[];
}

export async function masteryLeaderboard(courseId: string): Promise<Leaderboard> {
  const { data, error } = await client().rpc("mastery_leaderboard", { p_course: courseId });
  if (error) throw new Error(error.message);
  return data as Leaderboard;
}

export interface ReportSet {
  id: string;
  title: string;
  status: string;
  releasedAt: string | null;
  started: number;
  finished: number;
  passed: number;
  forced: number;
  firstTry: number;
  avgRounds: number | null;
  avgSeconds: number | null;
  fastest: { name: string; rollNo: string; seconds: number } | null;
  missed: { slot: number; text: string; wrongPct: number; answers: number }[];
}

export interface ReportRow {
  studentId: string;
  name: string;
  rollNo: string;
  rank: number | null;
  points: number;
  finished: number;
  progress: number;
  seconds: number;
  perSet: { setId: string; status: string; round: number; correct: number; total: number; seconds: number; finishedAt: string | null; points: number }[];
  gold: number;
  diamond: number;
  mastery: number;
}

export interface MasteryReport {
  students: number;
  sets: ReportSet[];
  rows: ReportRow[];
}

export async function masteryReport(courseId: string): Promise<MasteryReport> {
  const { data, error } = await client().rpc("mastery_report", { p_course: courseId });
  if (error) throw new Error(error.message);
  return data as MasteryReport;
}

/** "12 min 5 s" for working time. */
export function duration(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.round(seconds ?? 0));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min ${s % 60} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** What each badge means, in the words students see. */
export const BADGE_INFO = {
  gold: { label: "Gold", note: "First place for 1 week" },
  diamond: { label: "Diamond", note: "First place for 2 weeks" },
  mastery: { label: "Mastery", note: "First place for a month" },
} as const;
