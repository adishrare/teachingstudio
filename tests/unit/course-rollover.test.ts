import { describe, expect, it } from "vitest";
import { previewRollover, rollCourseForward, rolloverBlocker, undoRollover } from "../../src/lib/course-rollover";
import type { WorkspaceState } from "../../src/lib/store";

const st = {
  semesters: [{ id: "s1" }, { id: "s2" }],
  courses: [{ id: "c1", semesterId: "s1", code: "EC501", section: "A", name: "EM", weeklySchedule: [{ day: "Mon", startTime: "10:00", endTime: "11:00", room: "R" }], offeringId: "off1" }],
  courseOutcomes: [{ id: "o1", courseId: "c1", code: "CO1" }, { id: "o2", courseId: "c1", code: "CO2" }],
  programOutcomes: [{ id: "p1", courseId: "c1", code: "PO1" }],
  coPoMappings: [{ courseId: "c1", coId: "o1", poId: "p1", strength: 3 }],
  topics: [{ id: "t1", courseId: "c1", title: "Gauss", coIds: ["o1", "o2"], plannedDate: "2026-08-01", actualDate: "2026-08-02", assessmentGiven: true, sortOrder: 1 }],
  qpTemplates: [{ id: "q1", courseId: "c1", name: "fmt", groups: [] }],
  attainmentSettings: [{ courseId: "c1", thresholdPct: 50 }],
  students: [{ id: "st1", courseId: "c1" }],
  tests: [{ id: "te1", courseId: "c1" }],
} as unknown as WorkspaceState;
// removeCourses needs every collection; fill the ones it reads.
const full = { ...Object.fromEntries(["attainmentActions", "syllabusDocs", "attendanceSessions", "attendanceEntries", "studentGroups", "questions", "caSessions", "caParticipants", "caResponses", "testMarks", "assignments", "assignmentSubmissions", "assignmentEvaluations", "assignmentTargets", "rubrics", "rubricMarks", "questionPapers", "materialTopics", "materials", "materialTexts", "topicNotes", "materialViews", "trash"].map((k) => [k, []])), ...st } as unknown as WorkspaceState;

describe("course rollover", () => {
  it("previews what will be copied", () => {
    expect(previewRollover(full, "c1")).toEqual({ courses: 1, courseOutcomes: 2, programOutcomes: 1, coPoMappings: 1, topics: 1, questionPaperFormats: 1 });
  });
  it("copies the structure with fresh ids, links intact, dates cleared, and nothing that belongs to the old class", () => {
    const r = rollCourseForward(full, "c1", "s2");
    const c = r.state.courses.find((x) => x.id === r.newCourseId)!;
    expect(c).toMatchObject({ semesterId: "s2", code: "EC501", offeringId: undefined });
    const cos = r.state.courseOutcomes.filter((x) => x.courseId === r.newCourseId);
    expect(cos.map((x) => x.code)).toEqual(["CO1", "CO2"]);
    expect(cos.every((x) => x.id !== "o1" && x.id !== "o2")).toBe(true);
    const m = r.state.coPoMappings.find((x) => x.courseId === r.newCourseId)!;
    expect(m.coId).toBe(cos[0]!.id);
    expect(r.state.programOutcomes.find((x) => x.id === m.poId)!.courseId).toBe(r.newCourseId);
    const t = r.state.topics.find((x) => x.courseId === r.newCourseId)!;
    expect(t.coIds).toEqual(cos.map((x) => x.id));
    expect(t).toMatchObject({ plannedDate: undefined, actualDate: undefined, assessmentGiven: undefined });
    expect(r.state.students.filter((x) => x.courseId === r.newCourseId)).toHaveLength(0);
    expect(r.state.tests.filter((x) => x.courseId === r.newCourseId)).toHaveLength(0);
    // the original is untouched
    expect(r.state.topics.find((x) => x.id === "t1")!.actualDate).toBe("2026-08-02");
    expect(r.added.courseOutcomes).toBe(2);
  });
  it("refuses a duplicate or the same semester, and undo removes exactly the copy", () => {
    expect(rolloverBlocker(full, full.courses[0]!, "s1")).toMatch(/already in that semester/);
    expect(rolloverBlocker(full, full.courses[0]!, "nope")).toMatch(/Choose/);
    const r = rollCourseForward(full, "c1", "s2");
    expect(() => rollCourseForward(r.state, "c1", "s2")).toThrow(/already exists/);
    const back = undoRollover(r.state, r.newCourseId);
    expect(back.courses.map((c) => c.id)).toEqual(["c1"]);
    expect(back.courseOutcomes).toHaveLength(2);
    expect(back.topics).toHaveLength(1);
    expect(back.qpTemplates).toHaveLength(1);
  });
});
