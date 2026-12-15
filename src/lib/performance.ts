/**
 * Performance Tracking (3.20): one student, the class, and the teacher's own teaching, plus
 * speed-and-accuracy learning profiles (3.20.6) and explainable class trend models (3.20.7).
 * Everything is computed by the rules written here, in the browser, from the course's own data;
 * nothing is decided by AI (RT-10). Wording follows PD-8: learning profile, strengths, areas to work on.
 */
import { questionsFor } from "./assignment-targets";
import { BLOOM_LEVELS, DEFAULT_BAND_NORMS, deriveBand, type BloomLevel, type CognitiveBand } from "./assessment-framework";
import { collectEvidence, levelFromShare, type Evidence } from "./attainment";
import { courseRubrics, getSettings, rubricMarkFor, summaryGrid, tabsForCourse, sectionKey } from "./rubrics";
import type { CAResponse, CASession, Course, StudentRecord, WorkspaceState } from "./store";

export const ATTENDANCE_THRESHOLD = 75; // 3.12
export const SLOW_BELOW = 40; // CA-46, AS-37
export const FAST_FROM = 80;

/** The three cuts that split a class into zones. Settable per course (Course.learnerCuts). */
export interface LearnerCuts {
  /** Below this the zone is dark red. */
  veryLow: number;
  /** Below this the student is slow and is offered support. */
  low: number;
  /** From this the student is fast (dark green). */
  high: number;
}
export const DEFAULT_CUTS: LearnerCuts = { veryLow: 30, low: SLOW_BELOW, high: FAST_FROM };

/** The course's cuts, repaired so 0 < veryLow <= low < high <= 100 always holds. */
export function cutsFor(course: Pick<Course, "learnerCuts">): LearnerCuts {
  const c = course.learnerCuts;
  if (!c) return DEFAULT_CUTS;
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const high = Math.min(100, Math.max(2, num(c.high, DEFAULT_CUTS.high)));
  const low = Math.min(high - 1, Math.max(1, num(c.low, DEFAULT_CUTS.low)));
  const veryLow = Math.min(low, Math.max(0, num(c.veryLow, DEFAULT_CUTS.veryLow)));
  return { veryLow, low, high };
}

export type Zone = "very-low" | "low" | "regular" | "high";

export function zoneOf(avg: number, cuts: LearnerCuts): Zone {
  return avg < cuts.veryLow ? "very-low" : avg < cuts.low ? "low" : avg >= cuts.high ? "high" : "regular";
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export interface Distribution {
  n: number;
  mean: number;
  sd: number;
  variance: number;
  p25: number;
  p50: number;
  p75: number;
  /** Counts in 10-point bins: 0–9, 10–19, …, 90–100. */
  bins: number[];
  /** The raw percentages, kept so the chart can draw the actual shape. */
  values: number[];
  /** Is it a bell curve, and if not, what shape is it? */
  shape: Shape;
}

// ---------------------------------------------------------------------------
// Shape of a distribution: bell curve (Gaussian) or not, and what instead
// ---------------------------------------------------------------------------
export type ShapeKind = "too few" | "all equal" | "bell curve" | "bunched high" | "bunched low" | "two groups" | "spread flat" | "sharply peaked";

export interface Shape {
  kind: ShapeKind;
  /** One plain sentence for the teacher. */
  sentence: string;
  /** Sample skewness g1: below 0 = tail of low marks, above 0 = tail of high marks. */
  skewness: number | null;
  /** Excess kurtosis g2: 0 for a bell curve, below 0 flatter, above 0 more peaked. */
  kurtosis: number | null;
  /** Jarque–Bera p-value: below 0.05 means the marks are unlikely to come from a bell curve. */
  p: number | null;
  /** Peaks of the smoothed shape (percent). */
  peaks: number[];
}

/** Below this many students the shape is not judged: a handful of marks can look like anything. */
export const MIN_FOR_SHAPE = 8;

/** Gaussian (normal) density. */
export function normalPdf(x: number, mean: number, sd: number): number {
  if (sd <= 0) return 0;
  const z = (x - mean) / sd;
  return Math.exp(-0.5 * z * z) / (sd * Math.sqrt(2 * Math.PI));
}

/** Smoothing width for the actual shape (Silverman's rule), never under 3 marks. */
export function bandwidth(values: number[]): number {
  const n = values.length;
  if (n < 2) return 5;
  const m = values.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(values.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  const sorted = [...values].sort((a, b) => a - b);
  const iqr = quantile(sorted, 0.75) - quantile(sorted, 0.25);
  const spread = Math.min(sd, iqr > 0 ? iqr / 1.34 : sd) || sd || 5;
  return Math.max(3, 1.06 * spread * n ** -0.2);
}

/** The actual shape: a kernel density estimate of the marks at each x (percent). */
export function kde(values: number[], xs: number[], h = bandwidth(values)): number[] {
  const n = values.length;
  if (n === 0) return xs.map(() => 0);
  return xs.map((x) => values.reduce((a, v) => a + normalPdf(x, v, h), 0) / n);
}

const GRID_0_100 = Array.from({ length: 101 }, (_, i) => i);

function peaksOf(ys: number[], xs: number[]): number[] {
  const top = Math.max(...ys);
  const raw: number[] = [];
  for (let i = 0; i < ys.length; i++) {
    const l = i === 0 ? -Infinity : ys[i - 1]!;
    const r = i === ys.length - 1 ? -Infinity : ys[i + 1]!;
    if (ys[i]! >= l && ys[i]! > r && ys[i]! >= 0.25 * top) raw.push(i);
  }
  // Keep a second peak only if a real valley separates it from the previous one.
  const kept: number[] = [];
  for (const i of raw) {
    const prev = kept[kept.length - 1];
    if (prev === undefined) {
      kept.push(i);
      continue;
    }
    const valley = Math.min(...ys.slice(prev, i + 1));
    if (valley < 0.75 * Math.min(ys[prev]!, ys[i]!)) kept.push(i);
    else if (ys[i]! > ys[prev]!) kept[kept.length - 1] = i;
  }
  return kept.map((i) => xs[i]!);
}

/** Decide whether the marks follow a bell curve and say so plainly. Rules only, no AI. */
export function describeShape(values: number[]): Shape {
  const v = values.filter((x) => Number.isFinite(x));
  const n = v.length;
  const none = { skewness: null, kurtosis: null, p: null, peaks: [] as number[] };
  if (n < MIN_FOR_SHAPE) {
    return { kind: "too few", sentence: `Too few students (${n}) to judge the shape; at least ${MIN_FOR_SHAPE} are needed.`, ...none };
  }
  const m = v.reduce((a, b) => a + b, 0) / n;
  const m2 = v.reduce((a, b) => a + (b - m) ** 2, 0) / n;
  if (m2 < 1e-9) return { kind: "all equal", sentence: `Every student scored ${r1(m)}%.`, ...none };
  const m3 = v.reduce((a, b) => a + (b - m) ** 3, 0) / n;
  const m4 = v.reduce((a, b) => a + (b - m) ** 4, 0) / n;
  const skewness = m3 / m2 ** 1.5;
  const kurtosis = m4 / (m2 * m2) - 3;
  const jb = (n / 6) * (skewness ** 2 + kurtosis ** 2 / 4);
  const p = Math.exp(-jb / 2); // chi-square with 2 degrees of freedom
  const peaks = peaksOf(kde(v, GRID_0_100), GRID_0_100);
  const out = { skewness: r2(skewness), kurtosis: r2(kurtosis), p: r2(p), peaks };

  if (peaks.length >= 2) {
    const [a, b] = [peaks[0]!, peaks[peaks.length - 1]!];
    return { kind: "two groups", sentence: `Not a bell curve: the class splits into two groups, around ${a}% and around ${b}%.`, ...out };
  }
  // A clear lean or a flat spread is visible to the eye even where 30-odd students are too few
  // for the test to be sure, so those are named first; the test decides only the rest.
  if (skewness <= -0.5) {
    return { kind: "bunched high", sentence: "Not a bell curve: most marks are bunched at the high end, with a tail of low scorers.", ...out };
  }
  if (skewness >= 0.5) {
    return { kind: "bunched low", sentence: "Not a bell curve: most marks are bunched at the low end, with a few high scorers.", ...out };
  }
  if (kurtosis <= -1) {
    return { kind: "spread flat", sentence: "Not a bell curve: marks are spread almost evenly across the range.", ...out };
  }
  if (p >= 0.05) {
    return { kind: "bell curve", sentence: `Close to a bell curve (Gaussian): most students sit near the class mean of ${r1(m)}%.`, ...out };
  }
  if (kurtosis < 0) {
    return { kind: "spread flat", sentence: "Not a bell curve: marks are spread almost evenly across the range.", ...out };
  }
  return { kind: "sharply peaked", sentence: "Not a bell curve: most students score almost the same, with a few far from the rest.", ...out };
}

/** PT-10: mean, SD, variance (population), quartiles and a 10-bin histogram of percentages. */
export function distribution(values: number[]): Distribution | null {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length === 0) return null;
  const sorted = [...v].sort((a, b) => a - b);
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const variance = v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length;
  const bins = Array(10).fill(0) as number[];
  for (const x of v) bins[Math.min(9, Math.max(0, Math.floor(x / 10)))]! += 1;
  return {
    n: v.length,
    mean: r1(mean),
    sd: r1(Math.sqrt(variance)),
    variance: r1(variance),
    p25: r1(quantile(sorted, 0.25)),
    p50: r1(quantile(sorted, 0.5)),
    p75: r1(quantile(sorted, 0.75)),
    bins,
    values: v,
    shape: describeShape(v),
  };
}

const median = (v: number[]) => (v.length ? quantile([...v].sort((a, b) => a - b), 0.5) : NaN);

// ---------------------------------------------------------------------------
// Per-student component scores (PT-2, PT-3)
// ---------------------------------------------------------------------------
export interface ScorePoint {
  id: string;
  label: string;
  date: string;
  pct: number;
}

function sessionsInOrder(state: WorkspaceState, courseId: string): CASession[] {
  return state.caSessions
    .filter((s) => s.courseId === courseId && s.state === "completed")
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Students who took part in a CA session (joined or answered). */
function takers(state: WorkspaceState, sessionId: string): Set<string> {
  return new Set([
    ...state.caParticipants.filter((p) => p.sessionId === sessionId).map((p) => p.studentId),
    ...state.caResponses.filter((r) => r.sessionId === sessionId).map((r) => r.studentId),
  ]);
}

function caMax(state: WorkspaceState, s: CASession): number {
  return s.questionIds.reduce((n, id) => n + (state.questions.find((q) => q.id === id)?.marks ?? 0), 0);
}

export function caScores(state: WorkspaceState, courseId: string, studentId: string): ScorePoint[] {
  return sessionsInOrder(state, courseId)
    .filter((s) => takers(state, s.id).has(studentId))
    .map((s) => {
      const got = state.caResponses.filter((r) => r.sessionId === s.id && r.studentId === studentId).reduce((n, r) => n + r.marks, 0);
      const max = caMax(state, s);
      return { id: s.id, label: s.title, date: s.date, pct: max > 0 ? r1(Math.max(0, (got / max) * 100)) : 0 };
    });
}

/** Published assignments a student submitted (non-submissions are listed separately, AS-36). */
export function assignmentScores(state: WorkspaceState, courseId: string, studentId: string): ScorePoint[] {
  return state.assignments
    .filter((a) => a.courseId === courseId && a.state === "results_published")
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .flatMap((a) => {
      const subs = state.assignmentSubmissions.filter(
        (x) => x.assignmentId === a.id && x.studentId === studentId && (x.status === "submitted" || x.status === "late"),
      );
      if (subs.length === 0) return [];
      const given = questionsFor(a.id, studentId, a.questions, state.assignmentTargets);
      const max = given.reduce((n, q) => n + q.marks, 0);
      const got = subs.filter((x) => given.some((q) => q.id === x.questionId)).reduce((n, x) => n + (state.assignmentEvaluations.find((e) => e.submissionId === x.id && e.acceptedAt)?.marks ?? 0), 0);
      return [{ id: a.id, label: a.title, date: a.dueAt.slice(0, 10), pct: max > 0 ? r1((got / max) * 100) : 0 }];
    });
}

export function testScores(state: WorkspaceState, courseId: string, studentId: string): ScorePoint[] {
  return state.tests
    .filter((t) => t.courseId === courseId)
    .sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((t) => {
      const ms = state.testMarks.filter((m) => m.testId === t.id && m.studentId === studentId);
      if (ms.length === 0) return [];
      const max = t.tagged && t.items.length ? t.items.reduce((n, i) => n + i.marks, 0) : t.fullMarks;
      const got = ms.reduce((n, m) => n + m.marksObtained, 0);
      return [{ id: t.id, label: t.name, date: t.date, pct: max > 0 ? r1((got / max) * 100) : 0 }];
    });
}

export function attendancePct(state: WorkspaceState, courseId: string, studentId: string): number | null {
  const sessions = state.attendanceSessions.filter((s) => s.courseId === courseId && !s.labGroupLabel).map((s) => s.id);
  const entries = state.attendanceEntries.filter((e) => sessions.includes(e.sessionId) && e.studentId === studentId);
  if (entries.length === 0) return null;
  return r1((entries.filter((e) => e.present).length / entries.length) * 100);
}

const mean = (v: number[]) => (v.length ? r1(v.reduce((a, b) => a + b, 0) / v.length) : null);

export type LearnerStatus = "slow" | "fast" | "regular" | "not yet classified";

function classify(values: number[], minCount: number, cuts: LearnerCuts = DEFAULT_CUTS): { mean: number | null; status: LearnerStatus } {
  if (values.length < minCount) return { mean: mean(values), status: "not yet classified" };
  const m = mean(values)!;
  return { mean: m, status: m < cuts.low ? "slow" : m >= cuts.high ? "fast" : "regular" };
}

/** Mean of the per-source means (CA, tests, assignments), over the sources that have any score. */
export function combinedAverage(sources: ScorePoint[][]): number | null {
  const means = sources.filter((x) => x.length > 0).map((x) => x.reduce((n, p) => n + p.pct, 0) / x.length);
  return means.length ? r1(means.reduce((a, b) => a + b, 0) / means.length) : null;
}

/**
 * Average with the course's own weights (Attainment settings): CA, tests, assignments and, for courses with a
 * laboratory, the laboratory rubric marks only (theory rubrics are left out). A source the student has no
 * score in is left out and the remaining weights are rescaled.
 */
export function weightedAverage(parts: { pct: number | null; weight: number }[]): number | null {
  const used = parts.filter((p): p is { pct: number; weight: number } => p.pct !== null && p.weight > 0);
  const total = used.reduce((n, p) => n + p.weight, 0);
  return total > 0 ? r1(used.reduce((n, p) => n + p.pct * p.weight, 0) / total) : null;
}

/** A student's laboratory rubric marks as a percentage: all internal lab rubrics with marks, obtained over full. */
export function labRubricPct(state: WorkspaceState, course: Course, studentId: string): number | null {
  if (!tabsForCourse(course).includes("lab")) return null;
  let got = 0;
  let full = 0;
  for (const r of courseRubrics(state, course.id, "lab", "internal")) {
    const m = rubricMarkFor(state, r, studentId);
    if (m === null || r.fullMarks <= 0) continue;
    got += m;
    full += r.fullMarks;
  }
  return full > 0 ? r1((got / full) * 100) : null;
}

export interface ClassAverages {
  /** Average of each student who has one. */
  values: number[];
  /** Students with no score yet. */
  without: number;
  mean: number | null;
  sd: number;
  /** Students per zone, and who they are. */
  zones: Record<Zone, StudentRecord[]>;
  cuts: LearnerCuts;
}

/** The class-average picture: every student's combined average and the zone each falls in. */
export function classAverages(students: StudentSummary[], cuts: LearnerCuts, which: "average" | "weighted" = "average"): ClassAverages {
  const zones: Record<Zone, StudentRecord[]> = { "very-low": [], low: [], regular: [], high: [] };
  const values: number[] = [];
  let without = 0;
  for (const s of students) {
    const v = s[which];
    if (v === null) {
      without += 1;
      continue;
    }
    values.push(v);
    zones[zoneOf(v, cuts)].push(s.student);
  }
  const m = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const sd = values.length > 1 && m !== null ? Math.sqrt(values.reduce((n, v) => n + (v - m) ** 2, 0) / values.length) : 0;
  return { values, without, mean: m === null ? null : r1(m), sd: r1(sd), zones, cuts };
}

export interface StudentSummary {
  student: StudentRecord;
  attendance: number | null;
  ca: ScorePoint[];
  assignments: ScorePoint[];
  tests: ScorePoint[];
  /** CA-46: mean of the last 5 sessions attended; needs 3. */
  caRolling: { mean: number | null; status: LearnerStatus };
  /** AS-37: mean of the last 3 assignments; needs 2. */
  assignmentRolling: { mean: number | null; status: LearnerStatus };
  /** Mean of the last 3 tests the student took; needs 2. */
  testRolling: { mean: number | null; status: LearnerStatus };
  testMean: number | null;
  /** Average over everything so far: the mean of the CA, test and assignment means that exist. */
  average: number | null;
  /** Average with the course's weights; laboratory rubrics included, theory rubrics not. */
  weighted: number | null;
  labRubric: number | null;
  internal: { obtained: number; full: number } | null;
  labels: string[];
  byCo: Record<string, number>;
  byBloom: Partial<Record<BloomLevel, number>>;
}

function pctBy<K extends string | number>(ev: Evidence[], key: (e: Evidence) => K | undefined): Partial<Record<K, number>> {
  const acc = new Map<K, { o: number; m: number }>();
  for (const e of ev) {
    const k = key(e);
    if (k === undefined) continue;
    const cur = acc.get(k) ?? { o: 0, m: 0 };
    cur.o += e.obtained;
    cur.m += e.max;
    acc.set(k, cur);
  }
  const out: Partial<Record<K, number>> = {};
  for (const [k, v] of acc) if (v.m > 0) out[k] = r1((v.o / v.m) * 100);
  return out;
}

/** PT-2 to PT-5 for every student of a course. */
export function studentSummaries(state: WorkspaceState, course: Course): StudentSummary[] {
  const { evidence } = collectEvidence(state, course);
  const internalEv = evidence.filter((e) => e.component !== "external");
  const students = state.students.filter((s) => s.courseId === course.id);
  const hasRubrics = state.rubrics.some((r) => r.courseId === course.id);
  const settings = getSettings(state, course);
  const cuts = cutsFor(course);
  const grids = hasRubrics ? tabsForCourse(course).map((t) => summaryGrid(state, course, t)) : [];
  const internalFull = tabsForCourse(course).reduce((n, t) => n + (settings.sectionFullMarks[sectionKey(t, "internal")] ?? 0), 0);

  const labPct = (id: string) => labRubricPct(state, course, id);
  return students.map((student) => {
    const ca = caScores(state, course.id, student.id);
    const assignments = assignmentScores(state, course.id, student.id);
    const tests = testScores(state, course.id, student.id);
    const caRolling = classify(ca.slice(-5).map((x) => x.pct), 3, cuts);
    const assignmentRolling = classify(assignments.slice(-3).map((x) => x.pct), 2, cuts);
    const testRolling = classify(tests.slice(-3).map((x) => x.pct), 2, cuts);
    const attendance = attendancePct(state, course.id, student.id);
    const mine = internalEv.filter((e) => e.studentId === student.id);
    const internal = hasRubrics
      ? { obtained: r2(grids.reduce((n, g) => n + (g.rows.find((r) => r.student.id === student.id)?.internal ?? 0), 0)), full: internalFull }
      : null;

    const labels: string[] = [];
    // A learner is slow (or fast) when any of CA, tests or assignments says so, and consistently so
    // when two or more of them agree.
    const sources = [
      ["CA", caRolling.status],
      ["tests", testRolling.status],
      ["assignments", assignmentRolling.status],
    ] as const;
    const slowIn = sources.filter(([, st]) => st === "slow").map(([n]) => n);
    const fastIn = sources.filter(([, st]) => st === "fast").map(([n]) => n);
    const slow = slowIn.length > 0;
    if (slowIn.length >= 2) labels.push("Consistently slow");
    else if (slowIn.length === 1) labels.push(`Slow learner (${slowIn[0]})`);
    if (fastIn.length >= 2) labels.push("Consistently fast");
    else if (fastIn.length === 1) labels.push(`Fast learner (${fastIn[0]})`);
    const lowAttendance = attendance !== null && attendance < ATTENDANCE_THRESHOLD;
    if (lowAttendance) labels.push("Low attendance");
    if (slow && lowAttendance) labels.push("At risk");

    return {
      student,
      attendance,
      ca,
      assignments,
      tests,
      caRolling,
      assignmentRolling,
      testRolling,
      testMean: mean(tests.map((t) => t.pct)),
      average: combinedAverage([ca, tests, assignments]),
      weighted: weightedAverage([
        { pct: mean(ca.map((x) => x.pct)), weight: settings.weights.ca },
        { pct: mean(tests.map((x) => x.pct)), weight: settings.weights.tests },
        { pct: mean(assignments.map((x) => x.pct)), weight: settings.weights.assignments },
        { pct: labPct(student.id), weight: settings.weights.rubrics },
      ]),
      labRubric: labPct(student.id),
      internal,
      labels,
      byCo: pctBy(mine, (e) => e.coId) as Record<string, number>,
      byBloom: pctBy(mine, (e) => e.bloomLevel),
    };
  });
}

// ---------------------------------------------------------------------------
// The class (PT-10 to PT-14)
// ---------------------------------------------------------------------------
export interface LevelBar {
  key: string;
  label: string;
  students: number;
  attained: number;
  sharePct: number;
  level: 0 | 1 | 2 | 3;
}

/** 3.18.2 rule on pooled internal marks so far: per student score per tag, then share attaining. */
function levelsBy(ev: Evidence[], key: (e: Evidence) => string | undefined, thresholdPct: number, cuts: [number, number, number]): Map<string, LevelBar> {
  const per = new Map<string, Map<string, { o: number; m: number }>>();
  for (const e of ev) {
    const k = key(e);
    if (!k) continue;
    const s = per.get(k) ?? new Map();
    const cur = s.get(e.studentId) ?? { o: 0, m: 0 };
    cur.o += e.obtained;
    cur.m += e.max;
    s.set(e.studentId, cur);
    per.set(k, s);
  }
  const out = new Map<string, LevelBar>();
  for (const [k, s] of per) {
    const scored = [...s.values()].filter((x) => x.m > 0);
    if (!scored.length) continue;
    const attained = scored.filter((x) => (x.o / x.m) * 100 >= thresholdPct - 1e-9).length;
    const sharePct = r1((attained / scored.length) * 100);
    out.set(k, { key: k, label: k, students: scored.length, attained, sharePct, level: levelFromShare(sharePct, cuts) });
  }
  return out;
}

export interface ClassView {
  students: StudentSummary[];
  components: { key: "ca" | "tests" | "assignments" | "overall"; label: string; dist: Distribution | null }[];
  coLevels: LevelBar[];
  bloomLevels: LevelBar[];
  heat: { student: StudentRecord; byCo: Record<string, number> }[];
  componentByCo: { coId: string; code: string; ca: number | null; tests: number | null; assignments: number | null }[];
  lists: Record<string, StudentRecord[]>;
  classMeanPct: number | null;
}

export function classView(state: WorkspaceState, course: Course): ClassView {
  const settings = getSettings(state, course);
  const students = studentSummaries(state, course);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const { evidence } = collectEvidence(state, course);
  const internalEv = evidence.filter((e) => e.component !== "external");

  const overallOf = (s: StudentSummary) => {
    const parts = [s.caRolling.mean, mean(s.assignments.map((x) => x.pct)), s.testMean].filter((x): x is number => x !== null);
    return parts.length ? r1(parts.reduce((a, b) => a + b, 0) / parts.length) : null;
  };
  const overall = students.map(overallOf);
  const classMean = mean(overall.filter((x): x is number => x !== null));

  const coLevels = [...levelsBy(internalEv, (e) => e.coId, settings.thresholdPct, settings.levelCutsPct).values()]
    .map((b) => ({ ...b, label: cos.find((c) => c.id === b.key)?.code ?? "CO" }))
    .sort((a, b) => b.sharePct - a.sharePct);
  const bloomLevels = [...levelsBy(internalEv, (e) => (e.bloomLevel ? String(e.bloomLevel) : undefined), settings.thresholdPct, settings.levelCutsPct).values()]
    .map((b) => ({ ...b, label: `BL${b.key} ${BLOOM_LEVELS[Number(b.key) as BloomLevel].name}` }))
    .sort((a, b) => Number(a.key) - Number(b.key));

  const byComponentCo = (comp: Evidence["component"]) => pctBy(internalEv.filter((e) => e.component === comp), (e) => e.coId) as Record<string, number>;
  const caCo = byComponentCo("ca");
  const tCo = byComponentCo("tests");
  const aCo = byComponentCo("assignments");

  const lists: Record<string, StudentRecord[]> = {
    "Slow learners": students.filter((s) => s.labels.some((l) => l.startsWith("Slow") || l === "Consistently slow")).map((s) => s.student),
    "Fast learners": students.filter((s) => s.labels.some((l) => l.startsWith("Fast") || l === "Consistently fast")).map((s) => s.student),
    "Consistently slow": students.filter((s) => s.labels.includes("Consistently slow")).map((s) => s.student),
    "Consistently fast": students.filter((s) => s.labels.includes("Consistently fast")).map((s) => s.student),
    "At risk": students.filter((s) => s.labels.includes("At risk")).map((s) => s.student),
    "Low attendance": students.filter((s) => s.labels.includes("Low attendance")).map((s) => s.student),
    "Below the class mean": classMean === null ? [] : students.filter((s, i) => overall[i] !== null && overall[i]! < classMean).map((s) => s.student),
    "At or above the class mean": classMean === null ? [] : students.filter((s, i) => overall[i] !== null && overall[i]! >= classMean).map((s) => s.student),
  };

  return {
    students,
    components: [
      { key: "ca", label: "Continuous assessment", dist: distribution(students.map((s) => s.caRolling.mean).filter((x): x is number => x !== null)) },
      { key: "tests", label: "Tests", dist: distribution(students.map((s) => s.testMean).filter((x): x is number => x !== null)) },
      { key: "assignments", label: "Assignments", dist: distribution(students.flatMap((s) => (s.assignments.length ? [mean(s.assignments.map((x) => x.pct))!] : []))) },
      { key: "overall", label: "Overall", dist: distribution(overall.filter((x): x is number => x !== null)) },
    ],
    coLevels,
    bloomLevels,
    heat: students.map((s) => ({ student: s.student, byCo: s.byCo })),
    componentByCo: cos.map((c) => ({ coId: c.id, code: c.code, ca: caCo[c.id] ?? null, tests: tCo[c.id] ?? null, assignments: aCo[c.id] ?? null })),
    lists,
    classMeanPct: classMean,
  };
}

// ---------------------------------------------------------------------------
// The teacher's own teaching (PT-15 to PT-20)
// ---------------------------------------------------------------------------
export interface TeachingView {
  coverage: {
    topicsDone: number;
    topicsTotal: number;
    hoursDone: number;
    hoursTotal: number;
    hoursRemaining: number;
    classesRemaining: number | null;
    status: string;
  };
  balance: { band: CognitiveBand; pct: number; norm: [number, number]; within: boolean }[];
  totalAssessedMarks: number;
  coCoverage: { code: string; marks: number }[];
  engagement: {
    attendance: { label: string; pct: number }[];
    caParticipation: { label: string; pct: number }[];
    submission: { label: string; pct: number }[];
  };
}

const DAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Timetabled classes from `from` (exclusive of past days) to the end of the semester. */
export function classesRemaining(state: WorkspaceState, course: Course, today = new Date()): number | null {
  const sem = state.semesters.find((s) => s.id === course.semesterId);
  if (!sem?.commencementDate || !sem.durationWeeks || course.weeklySchedule.length === 0) return null;
  const start = new Date(`${sem.commencementDate}T00:00:00`);
  const end = new Date(start.getTime() + sem.durationWeeks * 7 * 86400000);
  const from = new Date(Math.max(start.getTime(), new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()));
  let n = 0;
  for (let d = new Date(from); d < end; d = new Date(d.getTime() + 86400000)) {
    n += course.weeklySchedule.filter((slot) => DAY_INDEX[slot.day] === d.getDay()).length;
  }
  return n;
}

export function teachingView(state: WorkspaceState, course: Course, today = new Date()): TeachingView {
  const topics = state.topics.filter((t) => t.courseId === course.id && t.kind !== "lab");
  const done = topics.filter((t) => t.actualDate);
  const hoursTotal = topics.reduce((n, t) => n + t.lectureHours, 0);
  const hoursDone = done.reduce((n, t) => n + t.lectureHours, 0);
  const hoursRemaining = hoursTotal - hoursDone;
  const remaining = classesRemaining(state, course, today);
  const status =
    topics.length === 0
      ? "No syllabus topics yet"
      : hoursRemaining === 0
        ? "Syllabus completed"
        : remaining === null
          ? "Set the semester length and timetable to check progress"
          : remaining === 0
            ? `Semester over with ${hoursRemaining} lecture hour${hoursRemaining === 1 ? "" : "s"} not covered`
          : hoursRemaining <= remaining
            ? "On track"
            : `Behind by ${hoursRemaining - remaining} class${hoursRemaining - remaining === 1 ? "" : "es"}`;

  // PT-19: band mix of all assessed items so far, against the year norm (AF-6), and marks per CO (AF-5).
  const { evidence } = collectEvidence(state, course);
  const items = new Map<string, Evidence>();
  for (const e of evidence) if (!items.has(e.itemId)) items.set(e.itemId, e);
  const byBand: Record<CognitiveBand, number> = { LOCQ: 0, IOCQ: 0, HOCQ: 0 };
  const byCo = new Map<string, number>();
  let total = 0;
  for (const it of items.values()) {
    total += it.max;
    if (it.bloomLevel) byBand[deriveBand(it.bloomLevel)] += it.max;
    byCo.set(it.coId, (byCo.get(it.coId) ?? 0) + it.max);
  }
  const norm = DEFAULT_BAND_NORMS[Math.min(5, Math.max(1, course.yearOfStudy))] ?? DEFAULT_BAND_NORMS[3]!;
  const balance = (["LOCQ", "IOCQ", "HOCQ"] as CognitiveBand[]).map((band) => {
    const pct = total > 0 ? r1((byBand[band] / total) * 100) : 0;
    const range = (band === "LOCQ" ? norm.locq : band === "IOCQ" ? norm.iocq : norm.hocq) as [number, number];
    return { band, pct, norm: range, within: pct >= range[0] && pct <= range[1] };
  });
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);

  // PT-20: engagement over time.
  const enrolled = state.students.filter((s) => s.courseId === course.id).length;
  const attendance = state.attendanceSessions
    .filter((s) => s.courseId === course.id)
    .sort((a, b) => a.sessionDate.localeCompare(b.sessionDate))
    .flatMap((s) => {
      const es = state.attendanceEntries.filter((e) => e.sessionId === s.id);
      return es.length ? [{ label: s.sessionDate, pct: r1((es.filter((e) => e.present).length / es.length) * 100) }] : [];
    });
  const caParticipation = sessionsInOrder(state, course.id).map((s) => ({
    label: s.title,
    pct: enrolled ? r1((takers(state, s.id).size / enrolled) * 100) : 0,
  }));
  const submission = state.assignments
    .filter((a) => a.courseId === course.id && ["closed", "under_evaluation", "results_published"].includes(a.state))
    .map((a) => {
      const who = new Set(
        state.assignmentSubmissions.filter((x) => x.assignmentId === a.id && (x.status === "submitted" || x.status === "late")).map((x) => x.studentId),
      );
      return { label: a.title, pct: enrolled ? r1((who.size / enrolled) * 100) : 0 };
    });

  return {
    coverage: {
      topicsDone: done.length,
      topicsTotal: topics.length,
      hoursDone,
      hoursTotal,
      hoursRemaining,
      classesRemaining: remaining,
      status,
    },
    balance,
    totalAssessedMarks: r1(total),
    coCoverage: cos.map((c) => ({ code: c.code, marks: r1(byCo.get(c.id) ?? 0) })),
    engagement: { attendance, caParticipation, submission },
  };
}

// ---------------------------------------------------------------------------
// 3.20.6 Speed and accuracy learning profiles (RT-1 to RT-5, RT-9)
// ---------------------------------------------------------------------------
export type Profile = "FC" | "FW" | "CC" | "CW";
export const PROFILE_TEXT: Record<Profile, { name: string; teacherAction: string }> = {
  FC: { name: "Quick and mostly correct", teacherAction: "Offer challenge questions at higher Bloom's levels." },
  FW: { name: "Quick but often wrong", teacherAction: "Show the wrong options they chose most often (likely misconceptions) and practise checking before answering." },
  CC: { name: "Takes time, consistently correct", teacherAction: "Timed practice to build fluency." },
  CW: { name: "Takes time and often wrong", teacherAction: "Remedial work at a lower Bloom's level on the same CO, and a personal follow-up." },
};

export interface RtSettings {
  thresholdPct: number;
  priorWeight: number;
  minAnswers: number;
  minSessions: number;
  rapidMinMs: number;
  rapidFraction: number;
}
export const DEFAULT_RT: RtSettings = { thresholdPct: 60, priorWeight: 5, minAnswers: 10, minSessions: 3, rapidMinMs: 3000, rapidFraction: 0.1 };

export interface Answer {
  studentId: string;
  sessionId: string;
  sessionIndex: number;
  questionId: string;
  coId: string;
  bloomLevel: BloomLevel;
  correct: boolean;
  /** Standardised log response time on this question; null if no time or too few answers to compare. */
  z: number | null;
  rapid: boolean;
}

/** RT-1, RT-5: every CA answer with its relative speed on the same question, and rapid-guess flag. */
export function answers(state: WorkspaceState, courseId: string, rt: RtSettings = DEFAULT_RT): Answer[] {
  const sessions = sessionsInOrder(state, courseId);
  const out: Answer[] = [];
  sessions.forEach((s, idx) => {
    const rs = state.caResponses.filter((r) => r.sessionId === s.id);
    for (const qid of s.questionIds) {
      const q = state.questions.find((x) => x.id === qid);
      if (!q) continue;
      const qr = rs.filter((r) => r.questionId === qid);
      const timed = qr.filter((r): r is CAResponse & { responseTimeMs: number } => !r.noResponse && typeof r.responseTimeMs === "number" && r.responseTimeMs > 0);
      const logs = timed.map((r) => Math.log(r.responseTimeMs));
      const m = logs.length ? logs.reduce((a, b) => a + b, 0) / logs.length : 0;
      const sd = logs.length > 1 ? Math.sqrt(logs.reduce((a, b) => a + (b - m) ** 2, 0) / (logs.length - 1)) : 0;
      const limitMs = (q.timeSec || s.defaultTimeSec || 30) * 1000;
      const rapidCut = Math.max(rt.rapidMinMs, rt.rapidFraction * limitMs);
      for (const r of qr) {
        const hasTime = !r.noResponse && typeof r.responseTimeMs === "number" && r.responseTimeMs > 0;
        out.push({
          studentId: r.studentId,
          sessionId: s.id,
          sessionIndex: idx,
          questionId: qid,
          coId: q.coId,
          bloomLevel: q.bloomLevel,
          correct: r.isCorrect,
          z: hasTime && logs.length >= 3 && sd > 0 ? (Math.log(r.responseTimeMs!) - m) / sd : null,
          rapid: hasTime && r.responseTimeMs! < rapidCut,
        });
      }
    }
  });
  return out;
}

export interface ProfileResult {
  profile: Profile | null;
  /** Why there is no profile, or "mixed". */
  note: string;
  speed: number | null;
  accuracyPct: number | null;
  answers: number;
  sessions: number;
  rapid: number;
  consistent: boolean;
}

function profileOf(speed: number, accPct: number, threshold: number): Profile {
  if (speed < 0) return accPct >= threshold ? "FC" : "FW";
  return accPct >= threshold ? "CC" : "CW";
}

/** RT-1 to RT-4 for one student over a set of answers (all, or one CO, or one level). */
export function profileFor(all: Answer[], studentId: string, rt: RtSettings = DEFAULT_RT): ProfileResult {
  const classAcc = all.length ? all.filter((a) => a.correct).length / all.length : 0.5;
  const mine = all.filter((a) => a.studentId === studentId);
  const sessions = [...new Set(mine.map((a) => a.sessionIndex))].sort((a, b) => a - b);
  const zs = mine.map((a) => a.z).filter((z): z is number => z !== null);
  const smoothed = (xs: Answer[]) => ((xs.filter((a) => a.correct).length + rt.priorWeight * classAcc) / (xs.length + rt.priorWeight)) * 100;
  const base = {
    answers: mine.length,
    sessions: sessions.length,
    rapid: mine.filter((a) => a.rapid).length,
    speed: zs.length ? r2(median(zs)) : null,
    accuracyPct: mine.length ? r1(smoothed(mine)) : null,
  };
  if (mine.length < rt.minAnswers || sessions.length < rt.minSessions || base.speed === null) {
    return { ...base, profile: null, note: "Not enough data", consistent: false };
  }
  const profile = profileOf(base.speed, base.accuracyPct!, rt.thresholdPct);
  // RT-4: consistent when the same profile holds in at least 3 of the last 4 sessions.
  const last = sessions.slice(-4).map((si) => {
    const xs = mine.filter((a) => a.sessionIndex === si);
    const z = xs.map((a) => a.z).filter((v): v is number => v !== null);
    return z.length ? profileOf(median(z), smoothed(xs), rt.thresholdPct) : null;
  });
  const consistent = last.length >= 3 && last.filter((p) => p === profile).length >= 3;
  return { ...base, profile, note: consistent ? "Consistent" : "Mixed", consistent };
}

/** RT-5: students with many rapid answers ("possible guessing"). */
export function possibleGuessing(all: Answer[], minRapid = 3, share = 0.2): { studentId: string; rapid: number; answers: number }[] {
  const by = new Map<string, { rapid: number; answers: number }>();
  for (const a of all) {
    const cur = by.get(a.studentId) ?? { rapid: 0, answers: 0 };
    cur.answers++;
    if (a.rapid) cur.rapid++;
    by.set(a.studentId, cur);
  }
  return [...by.entries()].filter(([, v]) => v.rapid >= minRapid && v.rapid / v.answers >= share).map(([studentId, v]) => ({ studentId, ...v }));
}

// ---------------------------------------------------------------------------
// 3.20.7 Skill ratings (ML-1, ML-7) and trends (ML-4)
// ---------------------------------------------------------------------------
export interface Ratings {
  /** Rating per student per CO (1000 = average start). */
  student: Map<string, Map<string, number>>;
  /** Difficulty rating per question. */
  question: Map<string, number>;
  /** ML-7: how well ratings predict the next answer, against the student's past accuracy. */
  quality: { answers: number; aucRating: number | null; aucBaseline: number | null; reliable: boolean };
}

/** Area under the ROC curve (Mann–Whitney), ties counted half. */
export function auc(scores: number[], labels: boolean[]): number | null {
  const pos = scores.filter((_, i) => labels[i]);
  const neg = scores.filter((_, i) => !labels[i]);
  if (!pos.length || !neg.length) return null;
  let s = 0;
  for (const p of pos) for (const n of neg) s += p > n ? 1 : p === n ? 0.5 : 0;
  return s / (pos.length * neg.length);
}

/** ML-1: Elo-type ratings, updated answer by answer in session order. */
export function skillRatings(all: Answer[], k = 32): Ratings {
  const student = new Map<string, Map<string, number>>();
  const question = new Map<string, number>();
  const past = new Map<string, { c: number; n: number }>();
  const pr: number[] = [];
  const pb: number[] = [];
  const y: boolean[] = [];
  for (const a of [...all].sort((p, q) => p.sessionIndex - q.sessionIndex)) {
    const sm = student.get(a.studentId) ?? new Map<string, number>();
    const theta = sm.get(a.coId) ?? 1000;
    const d = question.get(a.questionId) ?? 1000;
    const p = 1 / (1 + 10 ** ((d - theta) / 400));
    const hist = past.get(a.studentId);
    // Predictions are recorded before the answer is used, so they are honest forecasts.
    if (hist && hist.n > 0) {
      pr.push(p);
      pb.push(hist.c / hist.n);
      y.push(a.correct);
    }
    const o = a.correct ? 1 : 0;
    sm.set(a.coId, theta + k * (o - p));
    student.set(a.studentId, sm);
    question.set(a.questionId, d - k * (o - p));
    past.set(a.studentId, { c: (hist?.c ?? 0) + o, n: (hist?.n ?? 0) + 1 });
  }
  const aucRating = auc(pr, y);
  const aucBaseline = auc(pb, y);
  return {
    student,
    question,
    quality: {
      answers: y.length,
      aucRating: aucRating === null ? null : r2(aucRating),
      aucBaseline: aucBaseline === null ? null : r2(aucBaseline),
      reliable: y.length >= 50 && aucRating !== null && aucBaseline !== null && aucRating > aucBaseline,
    },
  };
}

export interface Trend {
  slope: number;
  low: number;
  high: number;
  direction: "rising" | "falling" | "no clear trend";
  first: number;
  last: number;
  points: number;
}

/** ML-4: Theil–Sen slope with Sen's 95% confidence interval; a trend only when the interval excludes 0. */
export function theilSen(ys: number[]): Trend | null {
  const n = ys.length;
  if (n < 4) return null;
  const slopes: number[] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) slopes.push((ys[j]! - ys[i]!) / (j - i));
  slopes.sort((a, b) => a - b);
  const N = slopes.length;
  const C = 1.96 * Math.sqrt((n * (n - 1) * (2 * n + 5)) / 18);
  const lo = Math.max(0, Math.floor((N - C) / 2));
  const hi = Math.min(N - 1, Math.ceil((N + C) / 2) - 1);
  const slope = median(slopes);
  const low = slopes[lo]!;
  const high = slopes[hi]!;
  return {
    slope: r2(slope),
    low: r2(low),
    high: r2(high),
    direction: low > 0 ? "rising" : high < 0 ? "falling" : "no clear trend",
    first: r1(ys[0]!),
    last: r1(ys[n - 1]!),
    points: n,
  };
}

/** ML-4/ML-8: class accuracy per session for each CO, with a trend and a plain-language line. */
export function coTrends(state: WorkspaceState, course: Course, all: Answer[]): { code: string; series: number[]; trend: Trend | null; sentence: string }[] {
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  return cos.map((co) => {
    const sessions = [...new Set(all.filter((a) => a.coId === co.id).map((a) => a.sessionIndex))].sort((a, b) => a - b);
    const series = sessions.map((si) => {
      const xs = all.filter((a) => a.coId === co.id && a.sessionIndex === si);
      return r1((xs.filter((a) => a.correct).length / xs.length) * 100);
    });
    const trend = theilSen(series);
    const sentence = !trend
      ? `${co.code}: needs at least 4 sessions with ${co.code} questions to look for a trend (${series.length} so far).`
      : trend.direction === "no clear trend"
        ? `${co.code}: class accuracy moved from ${trend.first}% to ${trend.last}% over ${trend.points} sessions, with no clear trend.`
        : `${co.code}: class accuracy ${trend.direction === "rising" ? "rose" : "fell"} from ${trend.first}% to ${trend.last}% over ${trend.points} sessions (clear trend, about ${Math.abs(trend.slope)} points per session).`;
    return { code: co.code, series, trend, sentence };
  });
}

// ---------------------------------------------------------------------------
// PT-21: class marks export
// ---------------------------------------------------------------------------
export function classMarksRows(state: WorkspaceState, course: Course, questionWise: boolean): (string | number)[][] {
  const summaries = studentSummaries(state, course);
  const cas = sessionsInOrder(state, course.id);
  const tests = state.tests.filter((t) => t.courseId === course.id).sort((a, b) => a.date.localeCompare(b.date));
  const asg = state.assignments.filter((a) => a.courseId === course.id && a.state === "results_published");
  const head: (string | number)[] = [
    "Institute roll no",
    "University roll no",
    "Name",
    "Attendance %",
    ...cas.map((s) => `CA: ${s.title} %`),
    ...tests.map((t) => `Test: ${t.name} %`),
    ...asg.map((a) => `Assignment: ${a.title} %`),
    "CA rolling mean %",
    "Assignment mean %",
    "Test mean %",
    "Internal marks",
    "Status",
  ];
  const rows: (string | number)[][] = [head];
  for (const s of summaries) {
    const pick = (pts: ScorePoint[], id: string) => pts.find((p) => p.id === id)?.pct ?? "";
    rows.push([
      s.student.instituteRollNo,
      s.student.universityRollNo,
      s.student.name,
      s.attendance ?? "",
      ...cas.map((x) => pick(s.ca, x.id)),
      ...tests.map((x) => pick(s.tests, x.id)),
      ...asg.map((x) => pick(s.assignments, x.id)),
      s.caRolling.mean ?? "",
      s.assignmentRolling.mean ?? "",
      s.testMean ?? "",
      s.internal ? `${s.internal.obtained} of ${s.internal.full}` : "",
      s.labels.join("; "),
    ]);
  }
  if (questionWise) {
    const { evidence } = collectEvidence(state, course);
    const cos = new Map(state.courseOutcomes.filter((c) => c.courseId === course.id).map((c) => [c.id, c.code]));
    const items = [...new Map(evidence.map((e) => [e.itemId, e])).values()];
    rows.push([], ["Question-wise marks"], [
      "Institute roll no",
      "Name",
      ...items.map((e) => `${e.component}:${e.itemId.split(":").pop()} (${cos.get(e.coId) ?? "CO"}, BL${e.bloomLevel ?? "?"}, max ${e.max})`),
    ]);
    for (const s of summaries) {
      rows.push([
        s.student.instituteRollNo,
        s.student.name,
        ...items.map((it) => evidence.find((e) => e.itemId === it.itemId && e.studentId === s.student.id)?.obtained ?? ""),
      ]);
    }
  }
  return rows;
}
