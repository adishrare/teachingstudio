/**
 * Remedies for slow learners (DPR AS-40, CA-48): who needs one, where they are weakest, what the AI is asked,
 * and how an approved remedy reaches only that student: as a practice assignment (AS-6), as a retest, or as
 * study notes. None of them carries a "remedial" label the student can see (DA-28).
 */
import { collectEvidence } from "./attainment";
import { studentSummaries, type StudentSummary } from "./performance";
import { cleanText, createId, type AssignmentRecord, type AssignmentTarget, type Course, type MaterialItem, type TestRecord, type WorkspaceState } from "./store";
import type { BloomLevel } from "./assessment-framework";

export interface WeakSpot {
  studentId: string;
  name: string;
  consistentlySlow: boolean;
  coId: string;
  coCode: string;
  coStatement: string;
  coPct: number;
  /** The student's weakest Bloom's level across CA, tests and assignments, if known. */
  bloom: BloomLevel | null;
  /** Questions in this CO that they scored under 60% on (course content only, no names). */
  missed: string[];
}

/** Slow in CA, tests or assignments (any one is enough; two or more is "Consistently slow"). */
const isSlow = (s: StudentSummary) => s.labels.some((l) => l === "Consistently slow" || l.startsWith("Slow learner"));

/** Slow learners, consistently slow first (AS-40), each with the weakest CO and level. Students without scores are left out. */
export function weakSpots(state: WorkspaceState, course: Course, summaries = studentSummaries(state, course)): WeakSpot[] {
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const { evidence } = collectEvidence(state, course);
  const out: WeakSpot[] = [];
  for (const s of summaries.filter(isSlow)) {
    const ranked = Object.entries(s.byCo).sort((a, b) => a[1] - b[1]);
    const [coId, coPct] = ranked[0] ?? [];
    const co = cos.find((c) => c.id === coId);
    if (!co || coPct === undefined) continue;
    const bloomRanked = Object.entries(s.byBloom).sort((a, b) => (a[1] ?? 0) - (b[1] ?? 0));
    const missed: string[] = [];
    for (const e of evidence.filter((x) => x.studentId === s.student.id && x.coId === co.id && x.max > 0 && x.obtained / x.max < 0.6)) {
      const id = e.itemId.split(":").pop();
      const text =
        state.assignments.flatMap((a) => a.questions).find((q) => q.id === id)?.prompt ??
        state.questions.find((q) => q.id === id)?.text ??
        state.tests.flatMap((t) => t.items).find((i) => i.id === id)?.label;
      if (text && !missed.includes(cleanText(text).slice(0, 300))) missed.push(cleanText(text).slice(0, 300));
      if (missed.length >= 3) break;
    }
    out.push({
      studentId: s.student.id,
      name: s.student.name,
      consistentlySlow: s.labels.includes("Consistently slow"),
      coId: co.id,
      coCode: co.code,
      coStatement: co.statement,
      coPct: Math.round(coPct),
      bloom: bloomRanked[0] ? (Number(bloomRanked[0][0]) as BloomLevel) : null,
      missed,
    });
  }
  return out.sort((a, b) => Number(b.consistentlySlow) - Number(a.consistentlySlow) || a.coPct - b.coPct);
}

/** What the AI is sent for one student: no names or rolls (AI-6), only course content and the weak spot. */
export function remedyRequest(spots: WeakSpot[], topics: { id: string; title: string }[]) {
  return {
    students: spots.map((w, i) => ({ i, co: w.coCode, coStatement: w.coStatement, bloom: w.bloom ?? 2, pct: w.coPct, missed: w.missed })),
    topics: topics.slice(0, 60),
  };
}

export interface RemedyDraft {
  i: number;
  idea: string;
  practice: { q: string; bl: number; m: number; a: string }[];
  revisit: string[];
}

export const practiceTitle = (co: string) => `Practice: ${co}`;
export const retestTitle = (co: string) => `Practice test: ${co}`;
export const notesTitle = (co: string) => `Revision notes: ${co}`;

/** What can be sent for a slow learner. */
export type RemedyKind = "assignment" | "test" | "notes";

const RECENT_DAYS = 14;
const recent = (iso: string | undefined) => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) && Date.now() - t < RECENT_DAYS * 86400000;
};

/** Which kinds of remedy were already sent to this student for this CO within the last two weeks. */
export function remediesSent(state: WorkspaceState, courseId: string, studentId: string, co: string): Record<RemedyKind, boolean> {
  return {
    assignment: state.assignments.some(
      (a) => a.courseId === courseId && a.mode === "remedial" && a.title === practiceTitle(co) && recent(a.releaseAt) && state.assignmentTargets.some((t) => t.assignmentId === a.id && t.studentId === studentId),
    ),
    test: state.tests.some((t) => t.courseId === courseId && t.name === retestTitle(co) && recent(t.date) && t.forStudentIds?.includes(studentId)),
    notes: state.materials.some((m) => m.courseId === courseId && m.title === notesTitle(co) && recent(m.createdAt) && m.audience?.includes(studentId)),
  };
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function keptQuestions(draft: RemedyDraft, coId: string) {
  return draft.practice
    .filter((p) => p.q.trim().length >= 10)
    .map((p) => ({
      id: createId(),
      prompt: cleanText(p.q),
      coId,
      bloomLevel: Math.max(1, Math.min(6, Math.round(p.bl) || 2)) as BloomLevel,
      marks: Math.max(1, Math.min(20, Math.round(p.m) || 5)),
      modelAnswer: cleanText(p.a),
    }));
}

/**
 * A retest for one student: a tagged test with the practice questions as its items, set for that student
 * only. Marks are entered in Tests like any test; it counts toward their CA/test/assignment picture and
 * CO evidence but not toward the class's scaled average.
 */
export function remedialTest(course: Course, w: WeakSpot, draft: RemedyDraft, days = 7, now = new Date()): TestRecord | null {
  const qs = keptQuestions(draft, w.coId);
  if (!qs.length) return null;
  const items = qs.map((q, i) => ({ id: createId(), label: `Q${i + 1}`, coId: q.coId, bloomLevel: q.bloomLevel, verb: "answer", marks: q.marks }));
  return {
    id: createId(),
    courseId: course.id,
    name: retestTitle(w.coCode),
    date: localDay(new Date(now.getTime() + days * 86400000)),
    fullMarks: items.reduce((n, i) => n + i.marks, 0),
    tagged: true,
    items,
    forStudentIds: [w.studentId],
  };
}

/**
 * Study notes for one student: the idea likely missed, the topics to revisit, and the practice questions
 * worked through with their model answers. Visible to that student only.
 */
export function remedialNotes(course: Course, w: WeakSpot, draft: RemedyDraft, state: WorkspaceState, now = new Date()): MaterialItem | null {
  const theory = state.topics.filter((t) => t.courseId === course.id && t.kind !== "lab");
  const revisit = draft.revisit.map((id) => theory.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => Boolean(t));
  const worked = keptQuestions(draft, w.coId).filter((q) => q.modelAnswer);
  const parts = [
    `${w.coCode}: ${cleanText(w.coStatement)}`,
    cleanText(draft.idea) && `The idea to get right\n${cleanText(draft.idea)}`,
    revisit.length && `Topics to revisit\n${revisit.map((t) => `- ${t.title}`).join("\n")}`,
    worked.length && `Worked questions\n${worked.map((q, i) => `${i + 1}. ${q.prompt}\nAnswer: ${q.modelAnswer}`).join("\n\n")}`,
  ].filter(Boolean) as string[];
  if (parts.length < 2) return null;
  const mine = state.materials.filter((m) => m.courseId === course.id);
  return {
    id: createId(),
    courseId: course.id,
    kind: "note",
    title: notesTitle(w.coCode),
    topicIds: revisit.map((t) => t.id),
    noteText: parts.join("\n\n"),
    versions: [],
    currentVersion: 0,
    visibility: "visible",
    audience: [w.studentId],
    allowDownload: false,
    sortOrder: mine.reduce((n, m) => Math.max(n, m.sortOrder), 0) + 1,
    createdAt: now.toISOString(),
  };
}

/** An approved remedy as a practice assignment for one student; open now, due in `days`. */
export function remedialAssignment(
  course: Course,
  w: WeakSpot,
  draft: RemedyDraft,
  state: WorkspaceState,
  days = 7,
  now = new Date()
): { assignment: AssignmentRecord; targets: AssignmentTarget[] } | null {
  const questions = draft.practice
    .filter((p) => p.q.trim().length >= 10)
    .map((p) => ({
      id: createId(),
      prompt: cleanText(p.q),
      coId: w.coId,
      bloomLevel: Math.max(1, Math.min(6, Math.round(p.bl) || 2)) as BloomLevel,
      verb: "answer",
      marks: Math.max(1, Math.min(20, Math.round(p.m) || 5)),
      modelAnswer: cleanText(p.a),
    }));
  if (!questions.length) return null;
  const due = new Date(now.getTime() + days * 86400000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const revisit = draft.revisit.map((id) => state.topics.find((t) => t.id === id)?.title).filter(Boolean);
  const id = createId();
  return {
    assignment: {
      id,
      courseId: course.id,
      title: practiceTitle(w.coCode),
      mode: "remedial",
      instructions: cleanText(`Practice for ${w.coCode}. ${draft.idea}${revisit.length ? ` Revisit: ${revisit.join("; ")}.` : ""}`),
      releaseAt: local(now),
      dueAt: local(due),
      allowLate: false,
      latePenaltyPct: 0,
      deliveryType: "selected",
      state: "open",
      questions,
    },
    targets: [{ assignmentId: id, studentId: w.studentId }],
  };
}
