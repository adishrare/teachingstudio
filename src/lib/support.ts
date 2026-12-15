/**
 * Class-average zones, support notes for students below the low cut, and the help they can ask for.
 * Tips are built by rules from the student's own marks; nothing here is decided by AI and no name is
 * sent anywhere but to the course's own teacher and the student themselves.
 */
import { assignmentScores, caScores, cutsFor, studentSummaries, testScores, type LearnerCuts, type StudentSummary } from "./performance";
import type { Course, StudentRecord, WorkspaceState } from "./store";
import { getSupabaseClient } from "./supabase";

export const SUPPORT_REPEAT_DAYS = 14;

/** What a student reads. The cut is the course's low cut, written as a plain percentage. */
export function supportHeadline(cut: number): string {
  return `Your average is less than ${cut}%`;
}

const low = (a: { label: string; pct: number }[]) => (a.length ? a.reduce((n, p) => n + p.pct, 0) / a.length : null);

/** A few short, kind suggestions drawn from this student's own results. At most five. */
export function supportTips(state: WorkspaceState, course: Course, s: StudentSummary): string[] {
  const tips: string[] = [];
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const weakest = Object.entries(s.byCo)
    .filter(([id]) => cos.some((c) => c.id === id))
    .sort((a, b) => a[1] - b[1])[0];
  if (weakest) {
    const co = cos.find((c) => c.id === weakest[0])!;
    tips.push(`${co.code} is where you have scored least so far (${Math.round(weakest[1])}%). Go back over its topics first.`);
  }
  const published = state.assignments.filter((a) => a.courseId === course.id && a.state === "results_published");
  const done = new Set(assignmentScores(state, course.id, s.student.id).map((p) => p.id));
  const missed = published.filter((a) => !done.has(a.id)).length;
  if (missed > 0) tips.push(`You have not submitted ${missed} assignment${missed === 1 ? "" : "s"}. Even a late attempt shows what to work on.`);
  const sources: [string, number | null][] = [
    ["Continuous assessment", low(caScores(state, course.id, s.student.id))],
    ["Tests", low(testScores(state, course.id, s.student.id))],
    ["Assignments", low(assignmentScores(state, course.id, s.student.id))],
  ];
  const have = sources.filter((x): x is [string, number] => x[1] !== null).sort((a, b) => a[1] - b[1]);
  if (have.length > 1) tips.push(`${have[0]![0]} is your lowest area. Spend your next study session there.`);
  if (s.attendance !== null && s.attendance < 75) tips.push(`Your attendance is ${Math.round(s.attendance)}%. Being in class helps most with what you missed.`);
  tips.push("Ask for a practice set, or talk to your teacher. Both are one tap below.");
  return tips.slice(0, 5);
}

export interface SupportCandidate {
  student: StudentRecord;
  average: number;
  tips: string[];
}

/** Students whose combined average is below the course's low cut. */
export function supportCandidates(state: WorkspaceState, course: Course): SupportCandidate[] {
  const cuts = cutsFor(course);
  return studentSummaries(state, course)
    .filter((s) => s.average !== null && s.average < cuts.low)
    .sort((a, b) => a.average! - b.average!)
    .map((s) => ({ student: s.student, average: s.average!, tips: supportTips(state, course, s) }));
}

// ---- teacher side ------------------------------------------------------------------------------
export interface HelpRequestRow {
  id: string;
  studentId: string;
  name: string;
  rollNo: string;
  kind: "remedy" | "talk";
  message: string;
  status: "open" | "done";
  reply: string | null;
  at: string;
  answeredAt: string | null;
}

const OFFLINE = "Not connected, so this works only when you are signed in online.";

export async function sendSupportNotes(courseId: string, cuts: LearnerCuts, items: SupportCandidate[]): Promise<{ sent: number; skipped: number }> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error(OFFLINE);
  const { data, error } = await sb.rpc("send_support_notices", {
    p_course: courseId,
    p_items: items.map((i) => ({ studentId: i.student.id, average: i.average, cut: cuts.low, tips: i.tips })),
  });
  if (error) throw new Error(error.message);
  return data as { sent: number; skipped: number };
}

export async function listHelpRequests(courseId: string): Promise<HelpRequestRow[]> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error(OFFLINE);
  const { data, error } = await sb.rpc("course_help_requests", { p_course: courseId });
  if (error) throw new Error(error.message);
  return (data as HelpRequestRow[] | null) ?? [];
}

export async function answerHelpRequest(id: string, reply: string, done: boolean): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error(OFFLINE);
  const { error } = await sb.rpc("answer_help_request", { p_id: id, p_reply: reply, p_done: done });
  if (error) throw new Error(error.message);
}

// ---- student side ------------------------------------------------------------------------------
export interface SupportNotice {
  id: string;
  average: number;
  cut: number;
  tips: string[];
  at: string;
  request: { id: string; kind: "remedy" | "talk"; message: string; status: "open" | "done"; reply: string | null; at: string; answeredAt: string | null } | null;
}

export async function mySupportNotice(courseId: string): Promise<SupportNotice | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data } = await sb.rpc("my_support_notice", { p_course: courseId });
  return (data as SupportNotice | null) ?? null;
}

export async function askForHelp(courseId: string, kind: "remedy" | "talk", message: string): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error(OFFLINE);
  const { error } = await sb.rpc("ask_for_help", { p_course: courseId, p_kind: kind, p_message: message.trim().slice(0, 300) });
  if (error) throw new Error(error.message);
}
