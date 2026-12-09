import { describe, expect, it } from "vitest";
import type { Rubric, WorkspaceState } from "../../src/lib/store";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import { attendanceLink, linkableItems, linkedRubricMarks, linkedTags, summaryGrid } from "../../src/lib/rubrics";

const course = { id: "c1", code: "EC1", name: "Circuits", courseType: "theory" } as WorkspaceState["courses"][number];

function stateWith(presentOf100: number): WorkspaceState {
  const sessions = Array.from({ length: 100 }, (_, i) => ({ id: `d${i}`, courseId: "c1", sessionDate: "2026-01-01", sessionTime: "09:00" }));
  return {
    ...EMPTY_WORKSPACE,
    courses: [course],
    students: [
      { id: "s1", courseId: "c1", name: "A", instituteRollNo: "1", universityRollNo: "" },
      { id: "s2", courseId: "c1", name: "B", instituteRollNo: "2", universityRollNo: "" },
    ] as WorkspaceState["students"],
    assignments: [],
    caSessions: [],
    tests: [],
    attendanceSessions: sessions,
    attendanceEntries: sessions.map((d, i) => ({ id: `e${i}`, sessionId: d.id, studentId: "s1", present: i < presentOf100, remark: "", remarkVisibleToStudent: false, remarkSource: "user" as const })),
  };
}

const rubric: Rubric = {
  id: "r1",
  courseId: "c1",
  tab: "theory",
  kind: "internal",
  name: "Attendance",
  fullMarks: 10,
  source: "linked",
  links: [attendanceLink("c1"), { type: "test", id: "t1" }],
  examItems: [],
  excused: [],
  sortOrder: 0,
};

describe("rubric linked to attendance", () => {
  it("gives the attendance percentage of the rubric's full marks: 37% of 10 is 3.7", () => {
    const s = stateWith(37);
    expect(linkedRubricMarks(s, rubric, "s1")).toEqual({ marks: 3.7, obtained: 37, max: 100 });
    expect(linkedRubricMarks(stateWith(100), rubric, "s1")?.marks).toBe(10);
    expect(linkedRubricMarks(stateWith(0), rubric, "s1")?.marks).toBe(0);
  });

  it("is empty for a student with no classes recorded, and counts in the summary", () => {
    const s = { ...stateWith(37), rubrics: [rubric] };
    expect(linkedRubricMarks(s, rubric, "s2")).toBeNull();
    const rows = summaryGrid(s, course, "theory").rows;
    expect(rows.find((r) => r.student.id === "s1")?.internal).toBe(3.7);
  });

  it("is offered as a linkable item and adds no CO tags", () => {
    expect(linkableItems(stateWith(1), "c1")[0]).toEqual({ link: { type: "attendance", id: "c1" }, name: "Attendance", max: 100 });
    expect(linkedTags(stateWith(1), rubric)).toEqual({ coIds: [], blooms: [] });
  });
});
