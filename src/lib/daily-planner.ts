/**
 * The teacher's "today" list (DPR DP-1, DP-4): classes with rooms, live assessments planned, answers waiting to be marked,
 * assignments due soon, unanswered forum posts. Every item names the course screen where the work is done.
 * Remedial items awaiting approval arrive with the remedial inbox (a later stage).
 */
import { groupSlot } from "./lab-syllabus";
import type { WorkspaceState } from "./store";

export type PlannerKind = "class" | "live" | "marking" | "due" | "forum";

export interface PlannerItem {
  kind: PlannerKind;
  /** Sort key within the list: classes by clock time, everything else after. */
  sort: string;
  title: string;
  detail: string;
  courseId: string;
  courseCode: string;
  /** Course screen (the `section` of /course/) where the work is done. */
  section: string;
}

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const KIND_ORDER: Record<PlannerKind, number> = { class: 0, live: 1, marking: 2, due: 3, forum: 4 };

/** How far ahead an open assignment counts as "due soon". */
export const DUE_SOON_HOURS = 72;

export function buildToday(state: WorkspaceState, now: Date, forumUnanswered: Record<string, number> = {}): PlannerItem[] {
  const out: PlannerItem[] = [];
  const today = ymd(now);
  const dayName = DAY[now.getDay()];
  const codeOf = new Map(state.courses.map((c) => [c.id, c.code]));
  const live = (id: string) => codeOf.has(id);

  for (const c of state.courses) {
    for (const s of c.weeklySchedule ?? []) {
      if (s.day === dayName) out.push({ kind: "class", sort: s.startTime, title: `${c.code} ${c.courseType === "theory" ? "lecture" : "lab"}`, detail: `${s.startTime}–${s.endTime}${s.room ? `, room ${s.room}` : ""}`, courseId: c.id, courseCode: c.code, section: "attendance" });
    }
  }
  for (const g of state.studentGroups ?? []) {
    if (!live(g.courseId)) continue;
    for (const s of groupSlot(g)) {
      if (s.day === dayName) out.push({ kind: "class", sort: s.startTime, title: `${codeOf.get(g.courseId)} lab, ${g.name}`, detail: `${s.startTime}–${s.endTime}${s.room ? `, room ${s.room}` : ""}`, courseId: g.courseId, courseCode: codeOf.get(g.courseId) ?? "", section: "attendance" });
    }
  }

  for (const s of state.caSessions ?? []) {
    if (!live(s.courseId) || s.date !== today || s.state === "draft" || s.state === "completed" || s.state === "cancelled") continue;
    const running = s.state !== "approved";
    out.push({ kind: "live", sort: "~", title: running ? `Live now: ${s.title}` : `Planned today: ${s.title}`, detail: running ? "In progress. Open to carry on." : "Continuous assessment, approved and ready to start.", courseId: s.courseId, courseCode: codeOf.get(s.courseId) ?? "", section: "ca" });
  }

  const evaluated = new Set((state.assignmentEvaluations ?? []).map((e) => e.submissionId));
  const nowMs = now.getTime();
  for (const a of state.assignments ?? []) {
    if (!live(a.courseId) || a.state === "draft") continue;
    const dueMs = a.dueAt ? new Date(a.dueAt).getTime() : NaN;
    if (a.state === "open" && !Number.isNaN(dueMs) && dueMs > nowMs && dueMs - nowMs <= DUE_SOON_HOURS * 3600e3) {
      out.push({ kind: "due", sort: new Date(dueMs).toISOString(), title: `Due: ${a.title}`, detail: `Closes ${new Date(dueMs).toLocaleString("en-IN", { weekday: "short", hour: "numeric", minute: "2-digit" })}`, courseId: a.courseId, courseCode: codeOf.get(a.courseId) ?? "", section: "assignments" });
    }
    const closed = a.state === "closed" || a.state === "under_evaluation" || (a.state === "open" && !Number.isNaN(dueMs) && dueMs <= nowMs);
    if (closed && a.state !== "results_published") {
      const waiting = (state.assignmentSubmissions ?? []).filter((s) => s.assignmentId === a.id && (s.status === "submitted" || s.status === "late") && !evaluated.has(s.id));
      const students = new Set(waiting.map((s) => s.studentId)).size;
      if (students > 0) out.push({ kind: "marking", sort: "~", title: `Mark: ${a.title}`, detail: `${students} student${students === 1 ? "" : "s"} waiting`, courseId: a.courseId, courseCode: codeOf.get(a.courseId) ?? "", section: "assignments" });
    }
  }

  for (const [courseId, n] of Object.entries(forumUnanswered)) {
    if (n > 0 && live(courseId)) out.push({ kind: "forum", sort: "~", title: `${n} unanswered forum post${n === 1 ? "" : "s"}`, detail: codeOf.get(courseId) ?? "", courseId, courseCode: codeOf.get(courseId) ?? "", section: "forum" });
  }

  return out.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.sort.localeCompare(b.sort));
}
