import { describe, expect, it } from "vitest";
import { INITIAL_STATE, removeCourses, type WorkspaceState } from "../../src/lib/store";

describe("removeCourses", () => {
  it("removes a course and every record that belongs to it, and nothing else", () => {
    const base = structuredClone(INITIAL_STATE) as WorkspaceState;
    const other = { ...base.courses[0]!, id: "other", code: "EC999" };
    const s: WorkspaceState = {
      ...base,
      courses: [...base.courses, other],
      students: [...base.students, { ...base.students[0]!, id: "o-stu", courseId: "other" }],
      tests: [...base.tests, { id: "o-t", courseId: "other", name: "T", date: "", fullMarks: 10, tagged: false, items: [] }],
      testMarks: [...base.testMarks, { testId: "o-t", studentId: "o-stu", itemId: "total", marksObtained: 5 }],
      rubrics: [{ id: "r1", courseId: "course-ece-501", tab: "theory", kind: "internal", name: "Viva", fullMarks: 5, source: "direct", links: [], examItems: [], excused: [], sortOrder: 0 }],
      rubricMarks: [{ rubricId: "r1", studentId: "stu-1", itemId: "total", marks: 4 }],
      materials: [{ id: "m1", courseId: "course-ece-501", kind: "note", title: "N", topicIds: [], versions: [], currentVersion: 0, visibility: "hidden", allowDownload: true, sortOrder: 0, createdAt: "" }],
      materialTexts: [{ materialId: "m1", version: 0, pages: ["x"] }],
    };
    expect(s.caSessions.some((c) => c.courseId === "course-ece-501")).toBe(true);

    const out = removeCourses(s, new Set(["course-ece-501"]));
    expect(out.courses.map((c) => c.id)).toEqual(["other"]);
    expect(out.students.map((x) => x.id)).toEqual(["o-stu"]);
    for (const k of ["courseOutcomes", "topics", "questions", "caSessions", "attendanceSessions", "assignments", "rubrics", "materials"] as const) {
      expect((out[k] as { courseId: string }[]).filter((x) => x.courseId === "course-ece-501"), k).toEqual([]);
    }
    expect(out.caResponses).toEqual([]);
    expect(out.rubricMarks).toEqual([]);
    expect(out.materialTexts).toEqual([]);
    expect(out.tests.map((t) => t.id)).toEqual(["o-t"]);
    expect(out.testMarks).toEqual([{ testId: "o-t", studentId: "o-stu", itemId: "total", marksObtained: 5 }]);
    expect(out.academicYears).toEqual(s.academicYears);
    expect(out.semesters).toEqual(s.semesters);
  });
});

import { courseSchema } from "../../src/lib/validation";
import { creditFields, creditTags } from "../../src/lib/store";

describe("course credits", () => {
  const base = {
    semesterId: "s",
    name: "Digital Signal Processing",
    code: "EC501",
    semesterNumber: 5,
    weeklySchedule: [{ day: "Mon" as const, startTime: "10:00", endTime: "11:00", room: "CB-304" }],
  };
  const err = (x: object) => {
    const r = courseSchema.safeParse({ ...base, ...x });
    return r.success ? null : r.error.issues[0]?.message;
  };

  it("theory needs a theory credit; sessional a sessional credit; integrated both", () => {
    expect(err({ courseType: "theory" })).toBe("Enter the theory credit.");
    expect(err({ courseType: "theory", theoryCredits: 3 })).toBeNull();
    expect(err({ courseType: "sessional" })).toBe("Enter the sessional credit.");
    expect(err({ courseType: "sessional", labCredits: 1.5 })).toBeNull();
    expect(err({ courseType: "integrated", theoryCredits: 3 })).toBe("Enter the lab credit.");
    expect(err({ courseType: "integrated", labCredits: 1 })).toBe("Enter the theory credit.");
    expect(err({ courseType: "integrated", theoryCredits: 3, labCredits: 1 })).toBeNull();
  });

  it("credits go in steps of 0.5 between 0.5 and 20", () => {
    expect(err({ courseType: "theory", theoryCredits: 0 })).toMatch(/at least 0.5/);
    expect(err({ courseType: "theory", theoryCredits: 2.3 })).toMatch(/steps of 0.5/);
    expect(err({ courseType: "theory", theoryCredits: 21 })).toMatch(/at most 20/);
  });

  it("summary tags: T-<credit> and L-<credit>, only for the course type", () => {
    expect(creditTags({ courseType: "theory", theoryCredits: 3 })).toEqual(["T-3"]);
    expect(creditTags({ courseType: "sessional", labCredits: 1.5 })).toEqual(["L-1.5"]);
    expect(creditTags({ courseType: "integrated", theoryCredits: 3, labCredits: 1 })).toEqual(["T-3", "L-1"]);
    expect(creditTags({ courseType: "theory", theoryCredits: 3, labCredits: 2 })).toEqual(["T-3"]);
    expect(creditTags({ courseType: "theory" })).toEqual([]);
    expect(creditFields("integrated")).toEqual({ theory: true, lab: true });
  });
});
