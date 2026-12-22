/** Client side of migration 084: taking the exam, and the teacher's results. */
import { otRpc, MESSAGES } from "./online-test";
import type { MonitorKind } from "./exam-monitor";

export interface ExamQuestion { id: string; kind: "objective" | "descriptive"; text: string; options: string[] | null; marks: number; timeSec: number | null }
export interface ExamView { now: string; state: "in_progress" | "paused" | "submitted" | "blocked"; level: number; deadlineAt: string; pauseUntil: string | null; answered: string[] }
export type ExamAction = "none" | "warn" | "pause" | "block";
const MSG: Record<string, string> = { ...MESSAGES, not_open: "This test is not open now.", not_running: "The test is not running.", running: "Wait until the student has finished." };
const bad = (e?: string) => ({ ok: false as const, error: MSG[e ?? "failed"] ?? MSG.failed! });

export async function beginExam(test: string) {
  const r = await otRpc<{ attemptId: string; title: string; view: ExamView; questions: ExamQuestion[] }>("ot_begin", { p_test: test });
  return r.ok ? { ok: true as const, ...(r as unknown as { attemptId: string; title: string; view: ExamView; questions: ExamQuestion[] }) } : bad(r.error);
}
export async function examState(attempt: string) {
  const r = await otRpc<{ view: ExamView }>("ot_state", { p_attempt: attempt });
  return r.ok ? { ok: true as const, view: (r as unknown as { view: ExamView }).view } : bad(r.error);
}
export async function submitAnswer(attempt: string, question: string, index: number | null, text: string | null) {
  const r = await otRpc<{ view: ExamView }>("ot_answer", { p_attempt: attempt, p_question: question, p_index: index, p_text: text });
  return r.ok ? { ok: true as const, view: (r as unknown as { view: ExamView }).view } : { ...bad(r.error), view: (r as unknown as { view?: ExamView }).view };
}
export async function finishExam(attempt: string) {
  const r = await otRpc<{ view: ExamView }>("ot_finish", { p_attempt: attempt });
  return r.ok ? { ok: true as const, view: (r as unknown as { view: ExamView }).view } : bad(r.error);
}
export async function sendEvent(attempt: string, kind: MonitorKind, detail = "") {
  const r = await otRpc<{ action: ExamAction; cause?: MonitorKind; view: ExamView }>("ot_event", { p_attempt: attempt, p_kind: kind, p_detail: detail });
  return r.ok ? { ok: true as const, ...(r as unknown as { action: ExamAction; cause?: MonitorKind; view: ExamView }) } : bad(r.error);
}

export interface ResultRow { attemptId: string | null; name: string; roll: string; state: "not_started" | "in_progress" | "paused" | "submitted" | "blocked"; objective: number | null; descriptive: number | null; level: number | null; events: number; ungraded: number | null }
export interface AnswerRow { questionId: string; position: number; kind: "objective" | "descriptive"; text: string; options: string[] | null; correct: number | null; modelAnswer: string; marks: number; answerIndex: number | null; answerText: string | null; awarded: number | null }
export interface EventRow { at: string; kind: string; detail: string; action: string }
export async function testResults(test: string) {
  const r = await otRpc<{ rows: ResultRow[]; totalMarks: number }>("ot_results", { p_test: test });
  return r.ok ? { ok: true as const, ...(r as unknown as { rows: ResultRow[]; totalMarks: number }) } : bad(r.error);
}
export async function attemptDetail(attempt: string) {
  const r = await otRpc<{ answers: AnswerRow[]; events: EventRow[]; state: string; objective: number; descriptive: number | null }>("ot_attempt_detail", { p_attempt: attempt });
  return r.ok ? { ok: true as const, ...(r as unknown as { answers: AnswerRow[]; events: EventRow[]; state: string; objective: number; descriptive: number | null }) } : bad(r.error);
}
export async function gradeAnswer(attempt: string, question: string, marks: number) {
  const r = await otRpc<Record<string, never>>("ot_grade", { p_attempt: attempt, p_question: question, p_marks: marks });
  return r.ok ? { ok: true as const } : bad(r.error === "marks" ? "marks" : r.error);
}
