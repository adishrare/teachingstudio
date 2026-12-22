/** Client side of migration 084: taking the exam, and the teacher's results. */
import { otRpc, MESSAGES } from "./online-test";
import type { MonitorKind } from "./exam-monitor";

export interface ExamQuestion { id: string; kind: "objective" | "descriptive"; text: string; options: string[] | null; marks: number; timeSec: number | null }
export interface ExamView { now: string; state: "in_progress" | "paused" | "submitted" | "blocked"; level: number; deadlineAt: string; pauseUntil: string | null; answered: string[] }
export type ExamAction = "none" | "warn" | "pause" | "block";
const MSG: Record<string, string> = { ...MESSAGES, ungraded: "Confirm the marks of every written answer first.", no_answer: "That answer has no text.", not_open: "This test is not open now.", not_running: "The test is not running.", running: "Wait until the student has finished." };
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

export interface ResultRow { released: boolean; attemptId: string | null; name: string; roll: string; state: "not_started" | "in_progress" | "paused" | "submitted" | "blocked"; objective: number | null; descriptive: number | null; level: number | null; events: number; ungraded: number | null }
export interface AnswerRow { questionId: string; position: number; kind: "objective" | "descriptive"; text: string; options: string[] | null; correct: number | null; modelAnswer: string; marks: number; answerIndex: number | null; answerText: string | null; awarded: number | null; aiMarks: number | null; aiComment: string | null; feedback: string | null }
export interface EventRow { at: string; kind: string; detail: string; action: string }
export async function testResults(test: string) {
  const r = await otRpc<{ rows: ResultRow[]; totalMarks: number }>("ot_results", { p_test: test });
  return r.ok ? { ok: true as const, ...(r as unknown as { rows: ResultRow[]; totalMarks: number }) } : bad(r.error);
}
export async function attemptDetail(attempt: string) {
  const r = await otRpc<{ answers: AnswerRow[]; events: EventRow[]; state: string; objective: number; descriptive: number | null }>("ot_attempt_detail", { p_attempt: attempt });
  return r.ok ? { ok: true as const, ...(r as unknown as { answers: AnswerRow[]; events: EventRow[]; state: string; objective: number; descriptive: number | null }) } : bad(r.error);
}
export async function gradeAnswer(attempt: string, question: string, marks: number, feedback = "") {
  const r = await otRpc<Record<string, never>>("ot_grade", { p_attempt: attempt, p_question: question, p_marks: marks, p_feedback: feedback });
  return r.ok ? { ok: true as const } : bad(r.error);
}
export async function releaseResult(attempt: string, release: boolean) {
  const r = await otRpc<{ n?: number }>("ot_release", { p_attempt: attempt, p_release: release });
  return r.ok ? { ok: true as const } : { ...bad(r.error === "ungraded" ? "ungraded" : r.error), n: (r as { n?: number }).n };
}
export interface WrittenAnswer { attemptId: string; questionId: string; prompt: string; modelAnswer: string; marks: number; answerText: string | null; confirmed: boolean; proposed: boolean }
export async function writtenAnswers(test: string) {
  const r = await otRpc<{ answers: WrittenAnswer[] }>("ot_written_answers", { p_test: test });
  return r.ok ? { ok: true as const, answers: (r as unknown as { answers: WrittenAnswer[] }).answers } : bad(r.error);
}
export async function saveAiProposals(attempt: string, items: { questionId: string; marks: number; comment: string }[]) {
  const r = await otRpc<{ saved: number }>("ot_ai_save", { p_attempt: attempt, p_items: items });
  return r.ok ? { ok: true as const } : bad(r.error);
}

export interface MyResult {
  released: boolean; state: string; title?: string; objective?: number; descriptive?: number; total?: number; totalMarks?: number;
  answers?: { position: number; kind: "objective" | "descriptive"; text: string; options: string[] | null; correct: number | null; modelAnswer: string; marks: number; answerIndex: number | null; answerText: string | null; awarded: number; feedback: string | null }[];
}
export async function myResult(test: string) {
  const r = await otRpc<MyResult>("ot_my_result", { p_test: test });
  return r.ok ? { ok: true as const, result: r as unknown as MyResult } : bad(r.error);
}
