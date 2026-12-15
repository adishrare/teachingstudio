import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import type { AssignmentRecord, Course, WorkspaceState } from "../../src/lib/store";
import { remedialAssignment, remedyRequest, weakSpots } from "../../src/lib/remedies";
import { collectEvidence } from "../../src/lib/attainment";
import { assignmentScores } from "../../src/lib/performance";
import { checkRemedies, remedyStudentsBlock } from "../../supabase/functions/assignment-ai/index";

const course = { id: "c1", semesterId: "s", name: "DSP", code: "EC501", semesterNumber: 5, yearOfStudy: 3, courseType: "theory", weeklySchedule: [], internalFullMarks: 30, externalFullMarks: 70 } as Course;
const q = (id: string, coId: string, marks = 10) => ({ id, prompt: `Question ${id} about ${coId} with enough words`, coId, bloomLevel: 3 as const, verb: "apply", marks, modelAnswer: "m" });
const asg = (id: string, qs: ReturnType<typeof q>[], due: string): AssignmentRecord => ({ id, courseId: "c1", title: id, mode: "written", instructions: "", releaseAt: "2026-08-01T10:00", dueAt: due, allowLate: false, latePenaltyPct: 0, deliveryType: "all", state: "results_published", questions: qs });

/** 3 students, 3 published assignments. Slow: weak on CO2 in all three. Fine: good everywhere. */
function world(): WorkspaceState {
  const students = ["slow", "ok", "fine"].map((id) => ({ id, courseId: "c1", name: id.toUpperCase(), instituteRollNo: id, universityRollNo: id, email: "" }));
  const assignments = ["a1", "a2", "a3"].map((id, i) => asg(id, [q(`${id}q1`, "co1"), q(`${id}q2`, "co2")], `2026-09-0${i + 1}T10:00`));
  const subs: WorkspaceState["assignmentSubmissions"] = [];
  const evs: WorkspaceState["assignmentEvaluations"] = [];
  for (const a of assignments) for (const st of students) for (const qq of a.questions) {
    const id = `${a.id}-${st.id}-${qq.id}`;
    subs.push({ id, assignmentId: a.id, questionId: qq.id, studentId: st.id, answerText: "x", status: "submitted", pasteAttempts: 0, savedAt: "" });
    const m = st.id === "slow" ? (qq.coId === "co2" ? 1 : 4) : st.id === "ok" ? 6 : 10;
    evs.push({ submissionId: id, marks: m, comment: "", proposedBy: "teacher", acceptedAt: "t" });
  }
  return {
    ...EMPTY_WORKSPACE,
    courses: [course],
    students,
    courseOutcomes: [
      { id: "co1", courseId: "c1", code: "CO1", statement: "Analyse systems", bloomLevel: 4, targetLevel: 2 },
      { id: "co2", courseId: "c1", code: "CO2", statement: "Design filters", bloomLevel: 6, targetLevel: 2 },
    ],
    assignments,
    assignmentSubmissions: subs,
    assignmentEvaluations: evs,
  } as unknown as WorkspaceState;
}

describe("remedies for slow learners", () => {
  it("finds slow learners with their weakest CO, the low questions, and never lists others", () => {
    const spots = weakSpots(world(), course);
    expect(spots.map((s) => s.studentId)).toEqual(["slow"]);
    expect(spots[0]).toMatchObject({ coCode: "CO2", coPct: 10, bloom: 3 });
    expect(spots[0]!.missed.length).toBeGreaterThan(0);
    expect(spots[0]!.missed.every((m) => m.includes("co2"))).toBe(true);
  });
  it("sends the AI no names, rolls or ids of students", () => {
    const spots = weakSpots(world(), course);
    const req = remedyRequest(spots, [{ id: "t1", title: "Z transform" }]);
    const text = JSON.stringify(req) + remedyStudentsBlock(req.students);
    expect(text).not.toMatch(/SLOW|slow"|instituteRoll/);
    expect(req.students[0]).toMatchObject({ i: 0, co: "CO2" });
  });
  it("checks the AI's remedies: needs an idea and 2 practice questions, keeps the weak level, drops unknown topics", () => {
    const raw = [
      { i: 0, idea: "Poles vs zeros", p: [{ q: "Find the poles of H(z)=1/(1-0.5z^-1).", bl: 6, m: 4, a: "z=0.5" }, { q: "Sketch the pole-zero plot of the same filter.", m: 3, a: "x at 0.5" }], r: ["t1", "nope"] },
      { i: 1, idea: "x", p: [{ q: "Only one question here for the student.", m: 2, a: "" }], r: [] },
      { i: 7, idea: "stranger", p: [], r: [] },
    ];
    const r = checkRemedies(raw, [0, 1], new Map([[0, 3], [1, 2]]), new Set(["t1"]));
    expect(r.ok).toHaveLength(1);
    expect(r.ok[0]).toMatchObject({ i: 0, revisit: ["t1"] });
    expect(r.ok[0]!.practice.every((p) => p.bl === 3)).toBe(true);
    expect(r.missing).toEqual([1]);
  });
  it("turns an approved remedy into a practice assignment for that student only, with no label the student sees", () => {
    const st = world();
    const w = weakSpots(st, course)[0]!;
    const made = remedialAssignment(course, w, { i: 0, idea: "Poles vs zeros", practice: [{ q: "Find the poles of the filter shown.", bl: 3, m: 4, a: "z=0.5" }, { q: "short", bl: 3, m: 4, a: "" }], revisit: [] }, st, 7, new Date("2026-12-15T10:00:00"));
    expect(made!.assignment).toMatchObject({ mode: "remedial", deliveryType: "selected", state: "open", title: "Practice: CO2" });
    expect(made!.assignment.questions).toHaveLength(1);
    expect(made!.assignment.questions[0]).toMatchObject({ coId: "co2", bloomLevel: 3 });
    expect(made!.targets).toEqual([{ assignmentId: made!.assignment.id, studentId: "slow" }]);
    expect(made!.assignment.dueAt).toBe("2026-12-22T10:00");
    expect(remedialAssignment(course, w, { i: 0, idea: "", practice: [], revisit: [] }, st)).toBeNull();
  });
});

describe("assignments given only to some students or with k of n questions", () => {
  it("count only the questions a student was given, in attainment and performance", () => {
    const st = world();
    st.assignmentTargets = [
      { assignmentId: "a1", studentId: "fine", questionIds: ["a1q1"] },
      { assignmentId: "a1", studentId: "ok" },
      { assignmentId: "a1", studentId: "slow" },
    ];
    const { evidence } = collectEvidence(st, course);
    const mine = evidence.filter((e) => e.studentId === "fine" && e.sourceId === "a1");
    expect(mine.map((e) => e.itemId)).toEqual(["a1:a1q1"]);
    expect(assignmentScores(st, "c1", "fine").find((p) => p.id === "a1")!.pct).toBe(100);
    // a student with no row at all for an assignment that has targets is not given it
    st.assignmentTargets = [{ assignmentId: "a1", studentId: "ok" }];
    expect(collectEvidence(st, course).evidence.filter((e) => e.studentId === "fine" && e.sourceId === "a1")).toEqual([]);
  });
});
