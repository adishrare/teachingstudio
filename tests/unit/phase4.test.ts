import { describe, expect, it } from "vitest";
import { computeAssignmentStats, computeScaledTestAverage } from "../../src/lib/tests-assignments";
import type { AssignmentRecord, StudentRecord, TestRecord } from "../../src/lib/store";

describe("Phase 4: Tests (3.14) & Assignments (3.16)", () => {
  const students: StudentRecord[] = [
    { id: "s1", courseId: "c1", name: "Alice", instituteRollNo: "R1", universityRollNo: "U1", email: "a@institute.edu.in" },
    { id: "s2", courseId: "c1", name: "Bob", instituteRollNo: "R2", universityRollNo: "U2", email: "b@institute.edu.in" },
  ];

  it("3.14: computes scaled average over selected tests to a target full mark", () => {
    const tests: TestRecord[] = [
      { id: "t1", courseId: "c1", name: "CT1", date: "2026-08-01", fullMarks: 15, tagged: true, items: [] },
      { id: "t2", courseId: "c1", name: "CT2", date: "2026-08-15", fullMarks: 15, tagged: false, items: [] },
    ];
    const marks = [
      { testId: "t1", studentId: "s1", itemId: "i1", marksObtained: 12 },
      { testId: "t2", studentId: "s1", itemId: "total", marksObtained: 12 },
      { testId: "t1", studentId: "s2", itemId: "i1", marksObtained: 9 },
      { testId: "t2", studentId: "s2", itemId: "total", marksObtained: 6 },
    ];

    const scaled = computeScaledTestAverage(tests, marks, students, 20);
    expect(scaled[0]?.scaledMark).toBe(16); // 24 / 30 * 20
    expect(scaled[1]?.scaledMark).toBe(10); // 15 / 30 * 20
  });

  it("AS-33 to AS-36: computes assignment mean, percentiles, and excludes non-submitters", () => {
    const asg: AssignmentRecord = {
      id: "a1",
      courseId: "c1",
      title: "Asg 1",
      mode: "written",
      instructions: "",
      releaseAt: "2026-08-01",
      dueAt: "2026-08-10",
      allowLate: false,
      latePenaltyPct: 0,
      deliveryType: "all",
      state: "results_published",
      questions: [
        { id: "q1", prompt: "Design", coId: "co1", bloomLevel: 6, verb: "design", marks: 10, modelAnswer: "..." },
      ],
    };

    const subs = [
      { id: "sub1", assignmentId: "a1", questionId: "q1", studentId: "s1", answerText: "ans", status: "submitted" as const, pasteAttempts: 0, savedAt: "2026-08-05" },
    ];
    const evals = [
      { submissionId: "sub1", marks: 8, comment: "Good", proposedBy: "teacher" as const, acceptedAt: "2026-08-06" },
    ];

    const stats = computeAssignmentStats(asg, students, subs, evals);
    expect(stats.submittedStudentsCount).toBe(1);
    expect(stats.nonSubmitters.map((s) => s.id)).toEqual(["s2"]);
    expect(stats.meanPct).toBe(80);
    expect(stats.p50).toBe(80);
    expect(stats.byCo["co1"]?.pct).toBe(80);
  });
});
