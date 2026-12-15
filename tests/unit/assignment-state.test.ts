import { describe, expect, it } from "vitest";
import { assignmentPhase, closesAt, timeLeftLabel } from "../../src/lib/assignment-state";
import { computeAssignmentStats } from "../../src/lib/tests-assignments";

const base = { state: "open" as const, releaseAt: "2026-08-01T09:00", dueAt: "2026-08-10T12:00", allowLate: false, lateUntil: undefined };
const t = (s: string) => new Date(s).getTime();

describe("assignment phase", () => {
  it("is scheduled before release, open until the deadline, then closed", () => {
    expect(assignmentPhase(base, t("2026-07-30T10:00"))).toBe("scheduled");
    expect(assignmentPhase(base, t("2026-08-05T10:00"))).toBe("open");
    expect(assignmentPhase(base, t("2026-08-10T12:01"))).toBe("closed");
  });
  it("stays open until the late date when late answers are allowed", () => {
    const a = { ...base, allowLate: true, lateUntil: "2026-08-12T12:00" };
    expect(closesAt(a)).toBe(t("2026-08-12T12:00"));
    expect(assignmentPhase(a, t("2026-08-11T10:00"))).toBe("open");
    expect(assignmentPhase(a, t("2026-08-12T12:01"))).toBe("closed");
  });
  it("keeps the states the teacher moves it to", () => {
    expect(assignmentPhase({ ...base, state: "draft" }, t("2026-08-05T10:00"))).toBe("draft");
    expect(assignmentPhase({ ...base, state: "under_evaluation" }, t("2026-09-01T10:00"))).toBe("under_evaluation");
    expect(assignmentPhase({ ...base, state: "results_published" }, t("2026-09-01T10:00"))).toBe("results_published");
  });
  it("words the time left", () => {
    const now = t("2026-08-10T10:00");
    expect(timeLeftLabel("2026-08-10T10:45", now)).toBe("45 min left");
    expect(timeLeftLabel("2026-08-10T15:30", now)).toBe("5 h 30 min left");
    expect(timeLeftLabel("2026-08-14T12:00", now)).toBe("4 days 2 h left");
    expect(timeLeftLabel("2026-08-10T09:00", now)).toBe("closed");
    expect(timeLeftLabel(null, now)).toBeNull();
  });
});

describe("assignment statistics", () => {
  const stu = (id: string) => ({ id, name: id }) as never;
  const asg = {
    id: "a1", courseId: "c", title: "A", mode: "written", instructions: "", releaseAt: "", dueAt: "", allowLate: false, latePenaltyPct: 0, deliveryType: "all", state: "open",
    questions: [
      { id: "q1", prompt: "", coId: "co1", bloomLevel: 3, verb: "x", marks: 10, modelAnswer: "" },
      { id: "q2", prompt: "", coId: "co2", bloomLevel: 5, verb: "x", marks: 10, modelAnswer: "" },
    ],
  } as never;
  const sub = (id: string, st: string, q: string) => ({ id, assignmentId: "a1", studentId: st, questionId: q, answerText: "x", status: "submitted", pasteAttempts: 0, savedAt: "" }) as never;
  const ev = (id: string, marks: number) => ({ submissionId: id, marks, comment: "", proposedBy: "teacher", acceptedAt: "x" }) as never;

  it("gives each student's score, the facility of each question and the histogram", () => {
    const subs = [sub("s1", "A", "q1"), sub("s2", "A", "q2"), sub("s3", "B", "q1"), sub("s4", "B", "q2")];
    const evs = [ev("s1", 10), ev("s2", 10), ev("s3", 5), ev("s4", 0)];
    const r = computeAssignmentStats(asg, [stu("A"), stu("B"), stu("C")], subs, evs);
    expect(r.scores.map((x) => [x.student.id, x.pct])).toEqual([["A", 100], ["B", 25]]);
    expect(r.facility).toEqual({ q1: 75, q2: 50 });
    expect(r.histogram[2]).toBe(1);
    expect(r.histogram[9]).toBe(1);
    expect(r.nonSubmitters.map((x) => x.id)).toEqual(["C"]);
    expect(r.belowMeanCount + r.atOrAboveMeanCount).toBe(2);
  });
});
