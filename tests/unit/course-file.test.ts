import { describe, expect, it } from "vitest";
import { DEFAULT_SECTION_ORDER, compileCourseFile, courseFileMissing, courseFilePdf } from "../../src/lib/course-file";
import type { WorkspaceState } from "../../src/lib/store";

const empty = {
  academicYears: [{ id: "y", label: "2026-2027" }],
  semesters: [{ id: "s", academicYearId: "y", name: "Odd", commencementDate: "2026-07-15", status: "active" }],
  courses: [], students: [], courseOutcomes: [], topics: [], attendanceSessions: [], attendanceEntries: [], studentGroups: [], questions: [], caSessions: [], caParticipants: [], caResponses: [],
  tests: [], testMarks: [], assignments: [], assignmentSubmissions: [], assignmentEvaluations: [], assignmentTargets: [], programOutcomes: [], coPoMappings: [], rubrics: [], rubricMarks: [],
  attainmentSettings: [], attainmentActions: [], qpTemplates: [], questionPapers: [], profile: { fullName: "Dr Test" },
} as unknown as WorkspaceState;
const course = { id: "c1", semesterId: "s", name: "Electromagnetics", code: "EC501", semesterNumber: 5, yearOfStudy: 3, courseType: "theory", weeklySchedule: [] } as unknown as WorkspaceState["courses"][number];

describe("course file", () => {
  it("has every section in the default NBA order, even for an empty course", () => {
    const s = compileCourseFile({ ...empty, courses: [course] }, course);
    expect(s.map((x) => x.id)).toEqual([...DEFAULT_SECTION_ORDER]);
  });
  it("lists what is missing, keeping 'not available yet' sections apart", () => {
    const m = courseFileMissing(compileCourseFile({ ...empty, courses: [course] }, course));
    expect(m.todo.map((x) => x.item)).toEqual(expect.arrayContaining(["No syllabus topics entered", "No course outcomes entered", "CO–PO mapping not completed", "No weekly timetable entered", "No attendance recorded", "No tagged question paper prepared"]));
    expect(m.later.map((x) => x.section)).toEqual(["Gap analysis and action register", "Sample answer scripts"]);
  });
  it("fills sections from the data and clears their missing items", () => {
    const st = {
      ...empty,
      courses: [{ ...course, weeklySchedule: [{ day: "Mon", startTime: "10:00", endTime: "11:00", room: "CB-304" }] }],
      courseOutcomes: [{ id: "o1", courseId: "c1", code: "CO1", statement: "Explain fields", bloomLevel: 2, targetLevel: 2 }],
      programOutcomes: [{ id: "p1", courseId: "c1", kind: "PO", code: "PO1", statement: "", sortOrder: 1 }],
      coPoMappings: [{ courseId: "c1", coId: "o1", poId: "p1", strength: 3 }],
      topics: [{ id: "t1", courseId: "c1", moduleName: "M1", title: "Gauss law", lectureHours: 2, sortOrder: 1, coIds: ["o1"] }],
    } as unknown as WorkspaceState;
    const s = Object.fromEntries(compileCourseFile(st, st.courses[0]!).map((x) => [x.id, x]));
    expect(s.syllabus!.missing).toEqual([]);
    expect(s.cos!.missing).toEqual([]);
    expect(s.timetable!.missing).toEqual([]);
    expect(s.copo!.blocks[0]).toMatchObject({ t: "table", head: ["CO", "PO1"], rows: [["CO1", "3"]] });
    expect(s["lesson-plan"]!.blocks[0]).toMatchObject({ t: "table" });
  });
  it("honours a custom section order and still includes every section", () => {
    const s = compileCourseFile({ ...empty, courses: [course] }, course, ["attainment", "details"]);
    expect(s.slice(0, 2).map((x) => x.id)).toEqual(["attainment", "details"]);
    expect(s).toHaveLength(DEFAULT_SECTION_ORDER.length);
  });
  it("writes one PDF", async () => {
    const blob = await courseFilePdf(compileCourseFile({ ...empty, courses: [course] }, course), course, "Dr Test");
    const head = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 5));
    expect(head).toBe("%PDF-");
    expect(blob.size).toBeGreaterThan(2000);
  });
});
