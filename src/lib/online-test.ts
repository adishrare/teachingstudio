/** Client side of migration 082: online tests. The teacher builds a test; every question must have a Bloom's level and a Course Outcome. */
import { getSupabaseClient } from "./supabase";
import { parseQuestions, type ParsedQuestion } from "./mcq-parser";
import type { CourseOutcome, QuestionItem } from "./store";

export type OtState = "draft" | "published" | "closed";
export type OtTiming = "total" | "per_question";
export type OtKind = "objective" | "descriptive";
export type OtSource = "typed" | "upload" | "ai" | "bank";

export interface OtTest {
  id: string; courseId: string; title: string; instructions: string; timing: OtTiming; durationMin: number | null; perQuestionSec: number | null;
  startAt: string | null; endAt: string | null; shuffle: boolean; state: OtState; updatedAt: string; questionCount: number; totalMarks: number;
}
/** A question as the teacher edits it. `co` is empty and `bloom` is 0 until the teacher chooses: such a question cannot be saved. */
export interface OtQuestion {
  key: string; kind: OtKind; text: string; options: [string, string, string, string]; correct: number; modelAnswer: string;
  marks: number; co: string; bloom: number; timeSec: number | null; source: OtSource;
}

export const KIND_LABEL: Record<OtKind, string> = { objective: "Objective (one correct option)", descriptive: "Descriptive (written answer)" };
export const STATE_LABEL: Record<OtState, string> = { draft: "Draft", published: "Published", closed: "Closed" };
export const MESSAGES: Record<string, string> = {
  not_allowed: "Only the teacher of this course can do this.", offline: "Online tests need the online system. They cannot be built in this demo.",
  title: "Give the test a title of at least 3 letters.", window: "The closing time must be after the opening time.", locked: "A published test cannot be changed. Take it back to draft first.",
  too_many: "A test can have at most 200 questions.", too_many_drafts: "You have 50 draft tests. Delete some first.", not_found: "That test was not found.",
  no_questions: "Add at least one question before publishing.", no_window: "Set when the test opens and closes before publishing.", window_past: "The closing time is already over. Choose a later time.",
  no_duration: "Set the total time in minutes.", no_question_time: "Set the default seconds per question, or give every question its own time.", published: "Take the test back to draft or close it before deleting.",
  state: "That change is not possible for a test in this state.", failed: "That did not work. Please try again.",
  no_answer_publish: "Every written question needs a model answer before the test can be published.",
  has_attempts: "Students have already taken this test, so it cannot be taken back or deleted.",
  not_ready: "The database update for online tests (migration 082) has not been run yet.",
};

export const otRpc = async <T,>(fn: string, args: Record<string, unknown>): Promise<(T & { ok: boolean; error?: string; q?: number }) | { ok: false; error: string }> => {
  const sb = getSupabaseClient();
  if (!sb) return { ok: false, error: "offline" };
  const { data, error } = await sb.rpc(fn, args);
  if (error && /no_answer/.test(error.message)) return { ok: false, error: "no_answer_publish" };
  if (error && /has_attempts/.test(error.message)) return { ok: false, error: "has_attempts" };
  if (error) return { ok: false, error: /could not find the function|does not exist|42883|PGRST202/i.test(`${error.code} ${error.message}`) ? "not_ready" : "failed" };
  return data as T & { ok: boolean; error?: string; q?: number };
};
export const errorText = (code: string | undefined, q?: number): string => {
  if (code === "untagged_bloom") return `Question ${q}: choose its Bloom's level.`;
  if (code === "untagged_co") return `Question ${q}: choose its Course Outcome (CO).`;
  if (code === "options") return `Question ${q}: an objective question needs four filled options and one correct answer.`;
  if (code === "marks") return `Question ${q}: marks must be more than zero.`;
  if (code === "no_answer") return `Question ${q}: write the model answer. Every question needs its correct answer.`;
  if (code === "text") return `Question ${q}: the question is empty.`;
  return MESSAGES[code ?? ""] ?? MESSAGES.failed!;
};

export const listTests = async (course: string) => {
  const r = await otRpc<{ tests: OtTest[] }>("ot_list", { p_course: course });
  return r.ok ? { ok: true as const, tests: (r as { tests: OtTest[] }).tests } : { ok: false as const, error: r.error ?? "failed" };
};
export const loadTest = async (id: string) => {
  const r = await otRpc<{ test: OtTest; questions: Record<string, unknown>[] }>("ot_get", { p_id: id });
  if (!r.ok) return { ok: false as const, error: r.error ?? "failed" };
  const x = r as unknown as { test: OtTest; questions: { id: string; kind: OtKind; text: string; options: string[]; correct: number | null; modelAnswer: string; marks: number; co: string; bloom: number; timeSec: number | null; source: OtSource }[] };
  const questions: OtQuestion[] = x.questions.map((q) => ({
    key: q.id, kind: q.kind, text: q.text, options: toFour(q.options), correct: q.correct ?? -1, modelAnswer: q.modelAnswer ?? "", marks: Number(q.marks), co: q.co, bloom: q.bloom, timeSec: q.timeSec, source: q.source,
  }));
  return { ok: true as const, test: x.test, questions };
};
export type TestInput = Pick<OtTest, "title" | "instructions" | "timing" | "durationMin" | "perQuestionSec" | "startAt" | "endAt" | "shuffle">;
export const saveTest = (course: string, id: string | null, t: TestInput, qs: OtQuestion[]) =>
  otRpc<{ id: string }>("ot_save", {
    p_course: course, p_id: id, p_test: t,
    p_questions: qs.map((q) => ({ kind: q.kind, text: q.text, options: q.kind === "objective" ? q.options : [], correct: q.kind === "objective" ? q.correct : null, modelAnswer: q.modelAnswer, marks: q.marks, co: q.co || null, bloom: q.bloom || null, timeSec: q.timeSec, source: q.source })),
  });
export const setTestState = (id: string, state: OtState) => otRpc<{ test: OtTest }>("ot_set_state", { p_id: id, p_state: state });
export const deleteTest = (id: string) => otRpc<Record<string, never>>("ot_delete", { p_id: id });

export const toFour = (o: string[]): [string, string, string, string] => [o[0] ?? "", o[1] ?? "", o[2] ?? "", o[3] ?? ""];
export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `q${Date.now()}${Math.random().toString(16).slice(2)}`);
export const blankQuestion = (kind: OtKind = "objective"): OtQuestion => ({ key: newKey(), kind, text: "", options: ["", "", "", ""], correct: -1, modelAnswer: "", marks: kind === "objective" ? 1 : 5, co: "", bloom: 0, timeSec: null, source: "typed" });

/** What is still missing on a question (empty when it can be saved). Bloom's level and CO are never optional. */
export function questionProblem(q: OtQuestion, cos: Pick<CourseOutcome, "id">[]): string {
  if (!q.text.trim()) return "write the question";
  if (!(q.bloom >= 1 && q.bloom <= 6)) return "choose the Bloom's level";
  if (!q.co || !cos.some((c) => c.id === q.co)) return "choose the CO";
  if (!(q.marks > 0)) return "set the marks";
  if (q.kind === "objective" && q.options.some((o) => !o.trim())) return "fill all four options";
  if (q.kind === "objective" && !(q.correct >= 0 && q.correct <= 3)) return "mark the correct option";
  if (q.kind === "descriptive" && !q.modelAnswer.trim()) return "write the model answer";
  return "";
}
/** Why the test cannot be published yet (empty when it can). */
export function publishProblem(t: TestInput, qs: OtQuestion[], cos: Pick<CourseOutcome, "id">[], now = Date.now()): string {
  if (t.title.trim().length < 3) return MESSAGES.title!;
  if (!qs.length) return MESSAGES.no_questions!;
  for (let i = 0; i < qs.length; i++) { const p = questionProblem(qs[i]!, cos); if (p) return `Question ${i + 1}: ${p}.`; }
  if (!t.startAt || !t.endAt) return MESSAGES.no_window!;
  if (new Date(t.endAt).getTime() <= new Date(t.startAt).getTime()) return MESSAGES.window!;
  if (new Date(t.endAt).getTime() <= now) return MESSAGES.window_past!;
  if (t.timing === "total" && !t.durationMin) return MESSAGES.no_duration!;
  if (t.timing === "per_question" && !t.perQuestionSec && qs.some((q) => !q.timeSec)) return MESSAGES.no_question_time!;
  return "";
}
/** How long a student has in total, in minutes (per-question timing adds up each question's time). */
export function totalMinutes(t: Pick<TestInput, "timing" | "durationMin" | "perQuestionSec">, qs: Pick<OtQuestion, "timeSec">[]): number {
  if (t.timing === "total") return t.durationMin ?? 0;
  return Math.ceil(qs.reduce((s, q) => s + (q.timeSec ?? t.perQuestionSec ?? 0), 0) / 60);
}
export const coMix = (qs: OtQuestion[], cos: CourseOutcome[]) => cos.map((c) => ({ code: c.code, count: qs.filter((q) => q.co === c.id).length, marks: qs.filter((q) => q.co === c.id).reduce((s, q) => s + q.marks, 0) })).filter((x) => x.count > 0);

/** Questions read from pasted or uploaded text. Those that carry their own "Level:" keep it; the rest get the chosen defaults (the teacher must choose a CO). */
export function fromText(raw: string, defaults: { co: string; bloom: number }) {
  const r = parseQuestions(raw, 0);
  const questions = r.questions.map((p: ParsedQuestion): OtQuestion => ({
    ...blankQuestion("objective"), text: p.text, options: [p.options[0] ?? "", p.options[1] ?? "", p.options[2] ?? "", p.options[3] ?? ""], correct: p.correct, modelAnswer: p.explanation,
    co: defaults.co, bloom: p.bloom >= 1 && p.bloom <= 6 ? p.bloom : defaults.bloom, source: "upload",
  }));
  return { questions, problems: r.problems };
}
/** A question of the course bank (already tagged with a CO and a Bloom's level) as a test question. */
export const fromBank = (q: QuestionItem, source: OtSource = "bank"): OtQuestion => ({
  ...blankQuestion("objective"), text: q.text, options: q.options, correct: q.correctIndex, modelAnswer: q.explanation, marks: q.marks || 1, co: q.coId, bloom: q.bloomLevel, timeSec: q.timeSec || null, source,
});
/** `<input type="datetime-local">` uses local time without a zone; the database wants an instant. */
export const toLocalInput = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
export const whenText = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "not set");
