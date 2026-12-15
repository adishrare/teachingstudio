import type {
  AssignmentEvaluation,
  AssignmentRecord,
  AssignmentSubmission,
  AssignmentTarget,
  StudentRecord,
  TestMark,
  TestRecord,
} from "./store";
import { questionsFor } from "./assignment-targets";

export interface ScaledTestResult {
  studentId: string;
  obtainedSum: number;
  fullSum: number;
  scaledMark: number;
}

/**
 * Section 3.14 Page 2 #3: Computes each student's scaled average over selected tests
 * to a target full mark.
 */
export function computeScaledTestAverage(
  selectedTests: TestRecord[],
  testMarks: TestMark[],
  students: StudentRecord[],
  targetFullMark: number
): ScaledTestResult[] {
  // A retest set for chosen students is practice: it never changes anyone's internal marks.
  selectedTests = selectedTests.filter((t) => !t.forStudentIds?.length);
  const fullSum = selectedTests.reduce((acc, t) => acc + t.fullMarks, 0);
  return students.map((st) => {
    const obtainedSum = selectedTests.reduce((sum, t) => {
      const stuMarks = testMarks
        .filter((m) => m.testId === t.id && m.studentId === st.id)
        .reduce((acc, m) => acc + m.marksObtained, 0);
      return sum + stuMarks;
    }, 0);

    const scaledMark =
      fullSum > 0 ? Math.round((obtainedSum / fullSum) * targetFullMark * 100) / 100 : 0;
    return {
      studentId: st.id,
      obtainedSum,
      fullSum,
      scaledMark,
    };
  });
}

export interface AssignmentStats {
  submittedStudentsCount: number;
  nonSubmitters: StudentRecord[];
  meanPct: number;
  stdDevPct: number;
  variancePct: number;
  p25: number;
  p50: number;
  p75: number;
  belowMeanCount: number;
  atOrAboveMeanCount: number;
  byCo: Record<string, { obtained: number; max: number; pct: number }>;
  byBloom: Record<number, { obtained: number; max: number; pct: number }>;
  /** Each student who submitted, with the percentage they scored (AS-34 Details). */
  scores: { student: StudentRecord; pct: number }[];
  /** Facility of each question: mean mark of the students who submitted ÷ maximum, in percent (AS-35). */
  facility: Record<string, number>;
  /** Students per 10-point band of percentage: 0–9, 10–19 … 90–100 (AS-33 chart). */
  histogram: number[];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return Math.round(sorted[lo]! * 10) / 10;
  const val = sorted[lo]! * (hi - idx) + sorted[hi]! * (idx - lo);
  return Math.round(val * 10) / 10;
}

/**
 * AS-33 to AS-36: Computes assignment summary statistics, percentiles, CO/Bloom breakdown,
 * excluding non-submitters from class statistics.
 */
export function computeAssignmentStats(
  assignment: AssignmentRecord,
  students: StudentRecord[],
  submissions: AssignmentSubmission[],
  evaluations: AssignmentEvaluation[],
  targets: AssignmentTarget[] = []
): AssignmentStats {
  const assignSubs = submissions.filter(
    (s) => s.assignmentId === assignment.id && (s.status === "submitted" || s.status === "late")
  );

  const submitterIds = new Set(assignSubs.map((s) => s.studentId));
  const nonSubmitters = students.filter((st) => !submitterIds.has(st.id));

  const studentPcts: number[] = [];
  const scores: { student: StudentRecord; pct: number }[] = [];
  const qObtained: Record<string, number> = {};
  const qCount: Record<string, number> = {};
  const byCo: Record<string, { obtained: number; max: number; pct: number }> = {};
  const byBloom: Record<number, { obtained: number; max: number; pct: number }> = {};

  for (const st of students) {
    if (!submitterIds.has(st.id)) continue;
    let obtainedTotal = 0;
    // With "k of the n questions" each student has their own set, so their full marks are their own.
    const mine = questionsFor(assignment.id, st.id, assignment.questions, targets);
    const totalFullMarks = mine.reduce((acc, q) => acc + q.marks, 0);

    for (const q of mine) {
      qCount[q.id] = (qCount[q.id] ?? 0) + 1;
      const sub = assignSubs.find((s) => s.studentId === st.id && s.questionId === q.id);
      const ev = sub ? evaluations.find((e) => e.submissionId === sub.id && e.acceptedAt) : undefined;
      const marks = ev ? ev.marks : 0;
      obtainedTotal += marks;
      qObtained[q.id] = (qObtained[q.id] ?? 0) + marks;

      if (!byCo[q.coId]) byCo[q.coId] = { obtained: 0, max: 0, pct: 0 };
      byCo[q.coId]!.obtained += marks;
      byCo[q.coId]!.max += q.marks;

      if (!byBloom[q.bloomLevel]) byBloom[q.bloomLevel] = { obtained: 0, max: 0, pct: 0 };
      byBloom[q.bloomLevel]!.obtained += marks;
      byBloom[q.bloomLevel]!.max += q.marks;
    }

    const pct = totalFullMarks > 0 ? Math.round((obtainedTotal / totalFullMarks) * 1000) / 10 : 0;
    studentPcts.push(pct);
    scores.push({ student: st, pct });
  }

  for (const co of Object.values(byCo)) {
    co.pct = co.max > 0 ? Math.round((co.obtained / co.max) * 100) : 0;
  }
  for (const bl of Object.values(byBloom)) {
    bl.pct = bl.max > 0 ? Math.round((bl.obtained / bl.max) * 100) : 0;
  }

  const sorted = [...studentPcts].sort((a, b) => a - b);
  const meanPct =
    sorted.length > 0 ? Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 10) / 10 : 0;
  const variancePct =
    sorted.length > 0
      ? Math.round((sorted.reduce((acc, v) => acc + (v - meanPct) ** 2, 0) / sorted.length) * 10) / 10
      : 0;
  const stdDevPct = Math.round(Math.sqrt(variancePct) * 10) / 10;

  return {
    submittedStudentsCount: sorted.length,
    nonSubmitters,
    meanPct,
    stdDevPct,
    variancePct,
    p25: percentile(sorted, 0.25),
    p50: percentile(sorted, 0.5),
    p75: percentile(sorted, 0.75),
    belowMeanCount: sorted.filter((v) => v < meanPct).length,
    atOrAboveMeanCount: sorted.filter((v) => v >= meanPct).length,
    byCo,
    byBloom,
    scores,
    facility: Object.fromEntries(
      assignment.questions.map((q) => [q.id, (qCount[q.id] ?? 0) > 0 && q.marks > 0 ? Math.round((qObtained[q.id] ?? 0) / qCount[q.id]! / q.marks * 1000) / 10 : 0])
    ),
    histogram: Array.from({ length: 10 }, (_, i) => sorted.filter((v) => Math.min(9, Math.floor(v / 10)) === i).length),
  };
}
