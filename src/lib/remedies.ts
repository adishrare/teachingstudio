/**
 * Remedies for slow learners (DPR AS-40, CA-48): who needs one, where they are weakest, what the AI is asked,
 * and how an approved remedy becomes a Remedial assignment (AS-6) addressed only to that student.
 */
import { collectEvidence } from "./attainment";
import { studentSummaries, type StudentSummary } from "./performance";
import { cleanText, createId, type AssignmentRecord, type AssignmentTarget, type Course, type WorkspaceState } from "./store";
import type { BloomLevel } from "./assessment-framework";

export interface WeakSpot {
  studentId: string;
  name: string;
  consistentlySlow: boolean;
  coId: string;
  coCode: string;
  coStatement: string;
  coPct: number;
  /** The student's weakest Bloom's level across assignments and CA, if known. */
  bloom: BloomLevel | null;
  /** Questions in this CO that they scored under 60% on (course content only, no names). */
  missed: string[];
}

const SLOW_LABELS = ["Consistently slow", "Slow learner (CA)", "Slow learner (assignments)"];
const isSlow = (s: StudentSummary) => s.labels.some((l) => SLOW_LABELS.includes(l));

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
      const text =
        state.assignments.flatMap((a) => a.questions).find((q) => q.id === e.itemId.split(":").pop())?.prompt ??
        state.questions.find((q) => q.id === e.itemId.split(":").pop())?.text;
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

/** An approved remedy as a Remedial assignment for one student; open now, due in `days`. */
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
      title: `Remedial: ${w.coCode} practice`,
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
