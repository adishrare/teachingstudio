import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import type { AssignmentRecord, Course, WorkspaceState } from "../../src/lib/store";
import { classAverages, combinedAverage, cutsFor, labRubricPct, studentSummaries, weightedAverage, zoneOf, DEFAULT_CUTS } from "../../src/lib/performance";
import { supportCandidates, supportHeadline } from "../../src/lib/support";

const course = { id: "c1", semesterId: "s", name: "DSP", code: "EC501", semesterNumber: 5, yearOfStudy: 3, courseType: "theory", weeklySchedule: [], internalFullMarks: 30, externalFullMarks: 70 } as Course;
const stu = (id: string) => ({ id, courseId: "c1", name: id.toUpperCase(), instituteRollNo: id, universityRollNo: id, email: "" });
const test = (id: string, date: string, extra: object = {}) => ({ id, courseId: "c1", name: id, date, fullMarks: 10, tagged: false, items: [], ...extra });
const mark = (testId: string, studentId: string, m: number) => ({ testId, studentId, itemId: "total", marksObtained: m });
const asg = (id: string, due: string): AssignmentRecord => ({
  id, courseId: "c1", title: id, mode: "written", instructions: "", releaseAt: "2026-08-01T10:00", dueAt: due, allowLate: false, latePenaltyPct: 0, deliveryType: "all", state: "results_published",
  questions: [{ id: `${id}q`, prompt: "A question with enough words in it", coId: "co1", bloomLevel: 3, verb: "apply", marks: 10, modelAnswer: "m" }],
});

/** Marks per student on three tests and two assignments (percent of 10). */
function world(tests: Record<string, number[]>, assignments: Record<string, number[]> = {}): WorkspaceState {
  const ids = [...new Set([...Object.keys(tests), ...Object.keys(assignments)])];
  const asgs = [asg("a1", "2026-09-01T10:00"), asg("a2", "2026-09-02T10:00")];
  const subs: WorkspaceState["assignmentSubmissions"] = [];
  const evs: WorkspaceState["assignmentEvaluations"] = [];
  for (const [sid, ms] of Object.entries(assignments)) {
    ms.forEach((m, i) => {
      const sub = `${asgs[i]!.id}-${sid}`;
      subs.push({ id: sub, assignmentId: asgs[i]!.id, questionId: `${asgs[i]!.id}q`, studentId: sid, answerText: "x", status: "submitted", pasteAttempts: 0, savedAt: "" });
      evs.push({ submissionId: sub, marks: m, comment: "", proposedBy: "teacher", acceptedAt: "t" });
    });
  }
  const ts = [test("t1", "2026-09-01"), test("t2", "2026-09-10"), test("t3", "2026-09-20")];
  return {
    ...EMPTY_WORKSPACE,
    courses: [course],
    students: ids.map(stu),
    courseOutcomes: [{ id: "co1", courseId: "c1", code: "CO1", statement: "Analyse systems", bloomLevel: 4, targetLevel: 2 }],
    tests: ts,
    testMarks: Object.entries(tests).flatMap(([sid, ms]) => ms.map((m, i) => mark(ts[i]!.id, sid, m))),
    assignments: asgs,
    assignmentSubmissions: subs,
    assignmentEvaluations: evs,
  } as unknown as WorkspaceState;
}

const sum = (s: WorkspaceState, c: Course = course) => studentSummaries(s, c);

describe("zone cuts", () => {
  it("default to 30, 40 and 80", () => {
    expect(cutsFor(course)).toEqual({ veryLow: 30, low: 40, high: 80 });
  });
  it("are repaired when they cannot hold", () => {
    expect(cutsFor({ learnerCuts: { veryLow: 60, low: 40, high: 80 } })).toEqual({ veryLow: 40, low: 40, high: 80 });
    expect(cutsFor({ learnerCuts: { veryLow: 20, low: 90, high: 50 } })).toEqual({ veryLow: 20, low: 49, high: 50 });
    expect(cutsFor({ learnerCuts: { veryLow: Number.NaN, low: 40, high: 150 } as never })).toEqual({ veryLow: 30, low: 40, high: 100 });
  });
  it("put a mark in the right zone, the cut itself going up", () => {
    expect(["29.9", "30", "39.9", "40", "79.9", "80"].map((v) => zoneOf(Number(v), DEFAULT_CUTS))).toEqual(["very-low", "low", "low", "regular", "regular", "high"]);
  });
});

describe("the combined average", () => {
  const pts = (...p: number[]) => p.map((pct, i) => ({ id: String(i), label: "", date: "", pct }));
  it("is the mean of the sources that have scores, each source weighing the same", () => {
    expect(combinedAverage([pts(10, 20), pts(60), []])).toBe(37.5);
    expect(combinedAverage([[], [], []])).toBeNull();
  });
  it("lists students per zone and counts those with no score", () => {
    const s = world({ a: [1, 1, 1], b: [3, 3, 3], c: [5, 5, 5], d: [9, 9, 9] });
    const withNone = { ...s, students: [...s.students, stu("e")] } as WorkspaceState;
    const d = classAverages(sum(withNone), cutsFor(course));
    expect(d.without).toBe(1);
    expect(d.zones["very-low"].map((x) => x.id)).toEqual(["a"]);
    expect(d.zones.low.map((x) => x.id)).toEqual(["b"]);
    expect(d.zones.regular.map((x) => x.id)).toEqual(["c"]);
    expect(d.zones.high.map((x) => x.id)).toEqual(["d"]);
    expect(d.mean).toBe(45);
  });
  it("follows the course's own cuts, in the average and in the slow and fast labels", () => {
    const s = world({ x: [5, 5, 5] });
    const strict = { ...course, learnerCuts: { veryLow: 40, low: 60, high: 90 } } as Course;
    expect(zoneOf(sum(s, strict)[0]!.average!, cutsFor(strict))).toBe("low");
    expect(sum(s, strict)[0]!.labels).toEqual(["Slow learner (tests)"]);
    expect(sum(s)[0]!.labels).toEqual([]);
  });
});

describe("support notes", () => {
  it("go to students below the low cut, lowest first, with tips from their own marks", () => {
    const s = world({ a: [1, 1, 1], b: [3, 3, 3], c: [8, 8, 8] }, { a: [1, 1] });
    const c = supportCandidates(s, course);
    expect(c.map((x) => x.student.id)).toEqual(["a", "b"]);
    expect(c[0]!.tips.length).toBeGreaterThan(0);
    expect(c[0]!.tips.length).toBeLessThanOrEqual(5);
    expect(c[0]!.tips.at(-1)).toMatch(/practice set/);
    expect(c[1]!.tips.some((t) => /submitted 2 assignments/.test(t))).toBe(true);
  });
  it("never name the student or the class in what the student reads", () => {
    const s = world({ a: [1, 1, 1] });
    const text = [supportHeadline(40), ...supportCandidates(s, course)[0]!.tips].join(" ");
    expect(text).not.toMatch(/\bA\b/);
    expect(text).not.toMatch(/slow|rank|class average/i);
  });
  it("says the cut the course uses", () => {
    expect(supportHeadline(45)).toBe("Your average is less than 45%");
  });
});

describe("the weighted average", () => {
  it("weights the sources and rescales over those the student has", () => {
    expect(weightedAverage([{ pct: 80, weight: 25 }, { pct: 40, weight: 75 }, { pct: null, weight: 10 }])).toBe(50);
    expect(weightedAverage([{ pct: null, weight: 25 }])).toBeNull();
    expect(weightedAverage([{ pct: 90, weight: 0 }])).toBeNull();
  });
  it("follows the course's weights", () => {
    const s = world({ x: [8, 8, 8] }, { x: [2, 2] });
    const set = (weights: object) => ({ ...s, attainmentSettings: [{ courseId: "c1", sectionFullMarks: {}, publishedTabs: [], thresholdPct: 60, levelCutsPct: [60, 70, 80], weights, directWeightPct: 90, exitSurvey: {} }] }) as unknown as WorkspaceState;
    expect(sum(set({ ca: 25, tests: 40, assignments: 25, rubrics: 10 }))[0]!.weighted).toBe(56.9);
    expect(sum(set({ ca: 25, tests: 10, assignments: 65, rubrics: 10 }))[0]!.weighted).toBe(28);
    expect(sum(s)[0]!.average).toBe(50);
  });
  it("includes laboratory rubric marks only, and only in a course with a laboratory", () => {
    const rubric = (id: string, tab: string, full: number) => ({ id, courseId: "c1", tab, kind: "internal", source: "direct", name: id, fullMarks: full, sortOrder: 1, examItems: [] });
    const withRub = (courseType: string) =>
      ({ ...world({ x: [10, 10, 10] }), courses: [{ ...course, courseType }], rubrics: [rubric("rl", "lab", 20), rubric("rt", "theory", 10)], rubricMarks: [{ rubricId: "rl", studentId: "x", itemId: "total", marks: 10 }, { rubricId: "rt", studentId: "x", itemId: "total", marks: 1 }] }) as unknown as WorkspaceState;
    const integ = withRub("integrated");
    expect(labRubricPct(integ, { ...course, courseType: "integrated" } as Course, "x")).toBe(50);
    // tests 100% at weight 40, lab rubric 50% at weight 10 => (4000 + 500) / 50
    expect(studentSummaries(integ, { ...course, courseType: "integrated" } as Course)[0]!.weighted).toBe(90);
    expect(labRubricPct(withRub("theory"), course, "x")).toBeNull();
    expect(studentSummaries(withRub("theory"), course)[0]!.weighted).toBe(100);
  });
});
