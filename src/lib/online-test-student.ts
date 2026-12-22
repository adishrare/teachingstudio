/** Client side of migration 083: what a student sees before an online test starts. No question text is ever returned here. */
import { otRpc, MESSAGES } from "./online-test";

export type StudentStatus = "upcoming" | "open" | "ended" | "closed";
export interface StudentTestRow { id: string; title: string; startAt: string | null; endAt: string | null; minutes: number; questionCount: number; totalMarks: number; status: StudentStatus; attempt: "in_progress" | "paused" | "submitted" | "blocked" | null; released: boolean }
export interface StudentTestInfo {
  id: string; title: string; instructions: string; courseName: string; courseCode: string; timing: "total" | "per_question"; minutes: number; perQuestionSec: number | null;
  startAt: string | null; endAt: string | null; status: StudentStatus; questionCount: number; totalMarks: number;
  division: { kind: "objective" | "descriptive"; count: number; marks: number }[]; cos: { code: string; count: number; marks: number }[];
}
export const STUDENT_MESSAGES: Record<string, string> = { ...MESSAGES, not_allowed: "You are not enrolled in this course.", not_found: "This test is not available." };

export async function studentTests(course: string) {
  const r = await otRpc<{ tests: StudentTestRow[]; now: string }>("ot_student_list", { p_course: course });
  if (!r.ok) return { ok: false as const, error: STUDENT_MESSAGES[r.error ?? "failed"] ?? STUDENT_MESSAGES.failed! };
  const x = r as unknown as { tests: StudentTestRow[]; now: string };
  return { ok: true as const, tests: x.tests, skewMs: Date.parse(x.now) - Date.now() };
}
export async function studentTestInfo(id: string) {
  const r = await otRpc<{ test: StudentTestInfo; now: string }>("ot_student_info", { p_test: id });
  if (!r.ok) return { ok: false as const, error: STUDENT_MESSAGES[r.error ?? "failed"] ?? STUDENT_MESSAGES.failed! };
  const x = r as unknown as { test: StudentTestInfo; now: string };
  return { ok: true as const, test: x.test, skewMs: Date.parse(x.now) - Date.now() };
}

/** Time left until `at`, as "2 h 5 min" or "40 s". */
export function untilText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), rest = m % 60;
  return h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${h} h${rest ? ` ${rest} min` : ""}`;
}
export const durationText = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`);
