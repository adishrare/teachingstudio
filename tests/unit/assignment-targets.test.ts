import { describe, expect, it } from "vitest";
import { buildTargets, checkTargetPlan, pickRandom, questionsFor } from "../../src/lib/assignment-targets";
import { computeAssignmentStats } from "../../src/lib/tests-assignments";

const st = (id: string) => ({ id, name: id, courseId: "c", instituteRollNo: id, universityRollNo: id, email: "" }) as never;
const qs = ["q1", "q2", "q3", "q4"].map((id) => ({ id, prompt: id, coId: "co", bloomLevel: 3, verb: "x", marks: 5, modelAnswer: "" })) as never[];
const students = [st("A"), st("B"), st("C")];

describe("who gets an assignment", () => {
  it("has no rows when it goes to everyone with every question", () => {
    expect(buildTargets({ assignmentId: "a", students, questions: qs, plan: { selectedIds: null } })).toEqual([]);
  });
  it("has one row per selected student", () => {
    const t = buildTargets({ assignmentId: "a", students, questions: qs, plan: { selectedIds: ["A", "C"] } });
    expect(t.map((x) => x.studentId)).toEqual(["A", "C"]);
    expect(t.every((x) => x.questionIds === undefined)).toBe(true);
  });
  it("gives each student k different questions, and keeps them when the list is saved again", () => {
    const first = buildTargets({ assignmentId: "a", students, questions: qs, plan: { selectedIds: null, shuffleK: 2 } });
    expect(first).toHaveLength(3);
    for (const t of first) expect(new Set(t.questionIds).size).toBe(2);
    const again = buildTargets({ assignmentId: "a", students, questions: qs, plan: { selectedIds: null, shuffleK: 2 }, existing: first, random: () => 0 });
    expect(again.map((x) => x.questionIds)).toEqual(first.map((x) => x.questionIds));
  });
  it("draws every question with a fair chance", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) pickRandom(["a", "b", "c", "d"], 1).forEach((x) => seen.add(x));
    expect(seen.size).toBe(4);
  });
  it("checks the plan", () => {
    expect(checkTargetPlan({ selectedIds: [] }, 4)).toMatch(/at least one student/);
    expect(checkTargetPlan({ selectedIds: null, shuffleK: 0 }, 4)).toMatch(/at least 1/);
    expect(checkTargetPlan({ selectedIds: null, shuffleK: 4 }, 4)).toMatch(/fewer than/);
    expect(checkTargetPlan({ selectedIds: ["A"], shuffleK: 2 }, 4)).toBeNull();
  });
  it("lists the questions a student gets", () => {
    const t = [{ assignmentId: "a", studentId: "A", questionIds: ["q2"] }, { assignmentId: "a", studentId: "B" }];
    expect(questionsFor("a", "A", qs, t).map((q) => q.id)).toEqual(["q2"]);
    expect(questionsFor("a", "B", qs, t)).toHaveLength(4);
    expect(questionsFor("a", "C", qs, t)).toEqual([]);
    expect(questionsFor("other", "C", qs, t)).toHaveLength(4);
  });
  it("scores each student against their own questions", () => {
    const asg = { id: "a", questions: qs.slice(0, 2) } as never;
    const targets = [{ assignmentId: "a", studentId: "A", questionIds: ["q1"] }, { assignmentId: "a", studentId: "B", questionIds: ["q2"] }];
    const sub = (id: string, s: string, q: string) => ({ id, assignmentId: "a", studentId: s, questionId: q, answerText: "x", status: "submitted", pasteAttempts: 0, savedAt: "" }) as never;
    const ev = (id: string, m: number) => ({ submissionId: id, marks: m, comment: "", proposedBy: "teacher", acceptedAt: "x" }) as never;
    const r = computeAssignmentStats(asg, [st("A"), st("B")], [sub("1", "A", "q1"), sub("2", "B", "q2")], [ev("1", 5), ev("2", 0)], targets);
    expect(r.scores.map((x) => x.pct)).toEqual([100, 0]);
    expect(r.facility).toEqual({ q1: 100, q2: 0 });
  });
});
