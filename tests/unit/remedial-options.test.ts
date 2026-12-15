import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import type { AssignmentRecord, Course, WorkspaceState } from "../../src/lib/store";
import { studentSummaries } from "../../src/lib/performance";
import { remedialAssignment, remedialNotes, remedialTest, remediesSent, weakSpots, type RemedyDraft } from "../../src/lib/remedies";
import { computeScaledTestAverage } from "../../src/lib/tests-assignments";
import { coCoverage, cosWithoutExperiment, posForCos, untaughtCos } from "../../src/lib/co-coverage";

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
const labelsOf = (s: WorkspaceState, id: string) => studentSummaries(s, course).find((x) => x.student.id === id)!.labels;

describe("slow and fast learners from CA, tests and assignments", () => {
  it("reads the last 3 tests, needing 2", () => {
    const s = world({ slow: [2, 3], fast: [9, 9, 8], mid: [5, 6, 5], one: [1] });
    expect(labelsOf(s, "slow")).toEqual(["Slow learner (tests)"]);
    expect(labelsOf(s, "fast")).toEqual(["Fast learner (tests)"]);
    expect(labelsOf(s, "mid")).toEqual([]);
    expect(labelsOf(s, "one")).toEqual([]);
    expect(studentSummaries(s, course).find((x) => x.student.id === "one")!.testRolling.status).toBe("not yet classified");
  });
  it("slow in two of the three is consistently slow; one alone names its source", () => {
    const s = world({ both: [1, 2, 2], testsOnly: [1, 2, 2], asgOnly: [6, 6, 6] }, { both: [1, 2], testsOnly: [6, 6], asgOnly: [1, 2] });
    expect(labelsOf(s, "both")).toEqual(["Consistently slow"]);
    expect(labelsOf(s, "testsOnly")).toEqual(["Slow learner (tests)"]);
    expect(labelsOf(s, "asgOnly")).toEqual(["Slow learner (assignments)"]);
  });
  it("fast in two sources is consistently fast", () => {
    const s = world({ star: [9, 10] }, { star: [9, 10] });
    expect(labelsOf(s, "star")).toEqual(["Consistently fast"]);
  });
  it("a student slow only in tests gets a remedy", () => {
    const s = world({ slow: [2, 3], mid: [5, 6] });
    expect(weakSpots(s, course).map((w) => w.studentId)).toEqual(["slow"]);
  });
});

const draft: RemedyDraft = {
  i: 0,
  idea: "Poles vs zeros",
  practice: [
    { q: "Find the poles of the filter shown.", bl: 3, m: 4, a: "z=0.5" },
    { q: "Sketch its pole-zero plot with labels.", bl: 3, m: 3, a: "x at 0.5" },
  ],
  revisit: ["tp1", "lab1"],
};
const spot = { studentId: "slow", name: "SLOW", consistentlySlow: false, coId: "co1", coCode: "CO1", coStatement: "Analyse systems", coPct: 20, bloom: 3 as const, missed: [] };

describe("remedial work can be a practice assignment, a retest or study notes", () => {
  const withTopics = () => ({ ...world({ slow: [2, 3] }), topics: [
    { id: "tp1", courseId: "c1", moduleName: "M1", title: "Poles and zeros", lectureHours: 2, sortOrder: 1, coIds: ["co1"] },
    { id: "lab1", courseId: "c1", kind: "lab", moduleName: "Experiments", title: "FIR filter design", lectureHours: 1, sortOrder: 1, coIds: ["co1"] },
  ] }) as unknown as WorkspaceState;
  const now = new Date("2026-12-15T10:00:00");

  it("none of them says 'remedial' to the student", () => {
    const st = withTopics();
    const a = remedialAssignment(course, spot, draft, st, 7, now)!.assignment;
    const t = remedialTest(course, spot, draft, 7, now)!;
    const n = remedialNotes(course, spot, draft, st, now)!;
    for (const text of [a.title, a.instructions, t.name, n.title, n.noteText ?? ""]) expect(text).not.toMatch(/remedial/i);
    expect([a.title, t.name, n.title]).toEqual(["Practice: CO1", "Practice test: CO1", "Revision notes: CO1"]);
  });
  it("a retest is a tagged test set for that student, dated a week on, with the questions as items", () => {
    const t = remedialTest(course, spot, draft, 7, now)!;
    expect(t).toMatchObject({ courseId: "c1", tagged: true, fullMarks: 7, date: "2026-12-22", forStudentIds: ["slow"] });
    expect(t.items.map((i) => [i.label, i.coId, i.bloomLevel, i.marks])).toEqual([["Q1", "co1", 3, 4], ["Q2", "co1", 3, 3]]);
    expect(remedialTest(course, spot, { ...draft, practice: [] })).toBeNull();
  });
  it("a retest never changes the class's scaled average", () => {
    const st = world({ slow: [2, 3], other: [8, 9] });
    const re = remedialTest(course, spot, draft, 7, now)!;
    const marks = [...st.testMarks, mark(re.id, "slow", 7)];
    const without = computeScaledTestAverage(st.tests as never, st.testMarks, st.students as never, 20);
    const withRe = computeScaledTestAverage([...st.tests, re] as never, marks, st.students as never, 20);
    expect(withRe).toEqual(without);
  });
  it("a retest's marks still count in that student's own test picture", () => {
    const re = remedialTest(course, spot, draft, 7, now)!;
    const st = world({ slow: [2, 3, 2] });
    const s2 = { ...st, tests: [...st.tests, re], testMarks: [...st.testMarks, mark(re.id, "slow", 7)] } as WorkspaceState;
    const summary = studentSummaries(s2, course).find((x) => x.student.id === "slow")!;
    expect(summary.tests.at(-1)).toMatchObject({ label: "Practice test: CO1", pct: 100 });
  });
  it("study notes are for that student only, carry the idea, theory topics and worked answers", () => {
    const n = remedialNotes(course, spot, draft, withTopics(), now)!;
    expect(n).toMatchObject({ kind: "note", visibility: "visible", audience: ["slow"], allowDownload: false, topicIds: ["tp1"] });
    expect(n.noteText).toMatch(/Poles vs zeros/);
    expect(n.noteText).toMatch(/- Poles and zeros/);
    expect(n.noteText).not.toMatch(/FIR filter design/);
    expect(n.noteText).toMatch(/Answer: z=0\.5/);
    expect(remedialNotes(course, spot, { i: 0, idea: "", practice: [], revisit: [] }, withTopics(), now)).toBeNull();
  });
  it("knows which kinds were already sent to the student for this CO", () => {
    const st = withTopics();
    const nowReal = new Date();
    expect(remediesSent(st, "c1", "slow", "CO1")).toEqual({ assignment: false, test: false, notes: false });
    const a = remedialAssignment(course, spot, draft, st, 7, nowReal)!;
    const t = remedialTest(course, spot, draft, 7, nowReal)!;
    const n = remedialNotes(course, spot, draft, st, nowReal)!;
    const sent = { ...st, assignments: [a.assignment], assignmentTargets: a.targets, tests: [...st.tests, t], materials: [n] } as WorkspaceState;
    expect(remediesSent(sent, "c1", "slow", "CO1")).toEqual({ assignment: true, test: true, notes: true });
    expect(remediesSent(sent, "c1", "someone-else", "CO1")).toEqual({ assignment: false, test: false, notes: false });
    expect(remediesSent(sent, "c1", "slow", "CO2")).toEqual({ assignment: false, test: false, notes: false });
  });
});

describe("CO and PO mapping reaches lab experiments", () => {
  const base = () =>
    ({
      ...EMPTY_WORKSPACE,
      courseOutcomes: [
        { id: "co1", courseId: "c1", code: "CO1", statement: "a", bloomLevel: 3, targetLevel: 2 },
        { id: "co2", courseId: "c1", code: "CO2", statement: "b", bloomLevel: 3, targetLevel: 2 },
        { id: "co3", courseId: "c1", code: "CO3", statement: "c", bloomLevel: 3, targetLevel: 2 },
      ],
      programOutcomes: [
        { id: "po2", courseId: "c1", kind: "PO", code: "PO2", statement: "", sortOrder: 2 },
        { id: "po1", courseId: "c1", kind: "PO", code: "PO1", statement: "", sortOrder: 1 },
        { id: "pso1", courseId: "c1", kind: "PSO", code: "PSO1", statement: "", sortOrder: 13 },
      ],
      coPoMappings: [
        { courseId: "c1", coId: "co1", poId: "po1", strength: 3 },
        { courseId: "c1", coId: "co2", poId: "po1", strength: 1 },
        { courseId: "c1", coId: "co2", poId: "po2", strength: 2 },
        { courseId: "c1", coId: "co3", poId: "pso1", strength: 2 },
      ],
      topics: [
        { id: "t1", courseId: "c1", moduleName: "M", title: "Z-transform", lectureHours: 2, sortOrder: 1, coIds: ["co1"] },
        { id: "e1", courseId: "c1", kind: "lab", moduleName: "Exp", title: "FIR design", lectureHours: 1, sortOrder: 1, coIds: ["co1", "co2"] },
      ],
    }) as unknown as WorkspaceState;

  it("an experiment reaches the POs of its COs, at the strongest strength, in PO order", () => {
    const links = posForCos(base(), "c1", ["co1", "co2"]);
    expect(links.map((l) => [l.code, l.strength])).toEqual([["PO1", 3], ["PO2", 2]]);
    expect(links[0]!.via).toEqual(["CO1 (3)", "CO2 (1)"]);
    expect(posForCos(base(), "c1", [])).toEqual([]);
  });
  it("each CO shows the theory topics and lab experiments mapped to it", () => {
    const cov = coCoverage(base(), "c1");
    expect(cov.map((c) => [c.co.code, c.theory.length, c.lab.length])).toEqual([["CO1", 1, 1], ["CO2", 0, 1], ["CO3", 0, 0]]);
    expect(cov[1]!.pos.map((p) => p.code).sort()).toEqual(["PO1", "PO2"]);
  });
  it("flags COs nothing teaches, and COs without an experiment once a lab syllabus exists", () => {
    expect(untaughtCos(base(), "c1").map((c) => c.code)).toEqual(["CO3"]);
    expect(cosWithoutExperiment(base(), "c1").map((c) => c.code)).toEqual(["CO3"]);
    const noLab = { ...base(), topics: base().topics.filter((t) => t.kind !== "lab") } as WorkspaceState;
    expect(cosWithoutExperiment(noLab, "c1")).toEqual([]);
  });
});
