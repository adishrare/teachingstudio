import { describe, expect, it } from "vitest";
import { buildIcs } from "../../src/lib/calendar-export";
import { courseFilePdf, compileCourseFile } from "../../src/lib/course-file";
import type { WorkspaceState } from "../../src/lib/store";

const st = {
  semesters: [{ id: "s", academicYearId: "y", name: "Odd", commencementDate: "2026-07-15", durationWeeks: 16, status: "active" }],
  academicYears: [], 
  courses: [{ id: "c1", semesterId: "s", name: "Electromagnetics, Fields; Waves", code: "EC501", courseType: "theory", weeklySchedule: [{ day: "Mon", startTime: "10:00", endTime: "11:00", room: "CB-304" }] }],
  studentGroups: [{ id: "g", courseId: "c1", name: "G1", labDay: "Fri", labTime: "14:00", room: "L1" }],
  assignments: [{ id: "a1", courseId: "c1", title: "Set 1", state: "open", questions: [], dueAt: "2026-09-01T10:00:00.000Z" }, { id: "a2", courseId: "c1", title: "Draft", state: "draft", dueAt: "2026-09-02T10:00:00.000Z" }],
  caSessions: [{ id: "q1", courseId: "c1", title: "Quiz", date: "2026-08-20", state: "approved" }],
} as unknown as WorkspaceState;

describe("calendar file", () => {
  const ics = buildIcs(st, new Date("2026-07-01T00:00:00Z"));
  it("repeats each weekly class from its first date until the semester ends", () => {
    expect(ics).toContain("DTSTART:20260720T100000");        // first Monday on or after 15 July
    expect(ics).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20261104T235959");
    expect(ics).toContain("DTSTART:20260717T140000");        // the group's Friday lab
    expect(ics).toContain("LOCATION:CB-304");
  });
  it("adds deadlines and assessment days, but not drafts", () => {
    expect(ics).toContain("SUMMARY:Due: Set 1 (EC501)");
    expect(ics).not.toContain("Draft");
    expect(ics).toContain("DTSTART;VALUE=DATE:20260820");
  });
  it("escapes text and uses CRLF line endings", () => {
    expect(ics).toContain("DESCRIPTION:Electromagnetics\\, Fields\; Waves");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.split("\r\n").every((l) => l.length <= 75)).toBe(true);
  });
});

describe("course file cover pages", () => {
  it("adds pages in front", async () => {
    const course = { id: "c1", semesterId: "s", name: "X", code: "X1", courseType: "theory", weeklySchedule: [] } as unknown as WorkspaceState["courses"][number];
    const full = { ...st, courses: [course], students: [], courseOutcomes: [], topics: [], attendanceSessions: [], attendanceEntries: [], tests: [], testMarks: [], programOutcomes: [], coPoMappings: [], rubrics: [], rubricMarks: [], attainmentSettings: [], attainmentActions: [], questionPapers: [], assignmentSubmissions: [], assignmentEvaluations: [], studentGroups: [], questions: [], caParticipants: [], caResponses: [], assignmentTargets: [], profile: { fullName: "T" } } as unknown as WorkspaceState;
    const secs = compileCourseFile(full, course);
    const a = await courseFilePdf(secs, course, "T");
    const b = await courseFilePdf(secs, course, "T", [{ title: "Heritage Institute of Technology", text: "Department of ECE" }]);
    expect(b.size).toBeGreaterThan(a.size);
  });
});
