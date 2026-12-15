import { describe, expect, it } from "vitest";
import { buildToday } from "../../src/lib/daily-planner";
import type { WorkspaceState } from "../../src/lib/store";

// Wednesday 16 Dec 2026, 10:00 local.
const NOW = new Date(2026, 11, 16, 10, 0);
const state = {
  courses: [
    { id: "c1", code: "ECE3106", courseType: "theory", weeklySchedule: [{ day: "Wed", startTime: "11:00", endTime: "12:00", room: "CB-304" }, { day: "Thu", startTime: "09:00", endTime: "10:00", room: "X" }] },
    { id: "c2", code: "ECE3132", courseType: "sessional", weeklySchedule: [{ day: "Wed", startTime: "09:00", endTime: "10:00", room: "Lab 2" }] },
  ],
  studentGroups: [{ id: "g1", courseId: "c1", name: "G1", labDay: "wednesday", labTime: "14:00", room: "L1" }],
  caSessions: [
    { id: "s1", courseId: "c1", title: "Quiz 3", date: "2026-12-16", state: "approved" },
    { id: "s2", courseId: "c1", title: "Old", date: "2026-12-16", state: "completed" },
    { id: "s3", courseId: "c1", title: "Tomorrow", date: "2026-12-17", state: "approved" },
  ],
  assignments: [
    { id: "a1", courseId: "c1", title: "Set 1", state: "open", dueAt: new Date(2026, 11, 17, 9, 0).toISOString() },
    { id: "a2", courseId: "c1", title: "Set 2", state: "open", dueAt: new Date(2026, 11, 30, 9, 0).toISOString() },
    { id: "a3", courseId: "c2", title: "Set 0", state: "closed", dueAt: new Date(2026, 11, 10).toISOString() },
    { id: "a4", courseId: "c2", title: "Done", state: "results_published", dueAt: new Date(2026, 11, 1).toISOString() },
  ],
  assignmentSubmissions: [
    { id: "x1", assignmentId: "a3", studentId: "u1", status: "submitted" },
    { id: "x2", assignmentId: "a3", studentId: "u2", status: "late" },
    { id: "x3", assignmentId: "a3", studentId: "u3", status: "submitted" },
    { id: "x4", assignmentId: "a4", studentId: "u1", status: "submitted" },
  ],
  assignmentEvaluations: [{ submissionId: "x3" }],
} as unknown as WorkspaceState;

describe("daily planner", () => {
  const items = buildToday(state, NOW, { c1: 2, c2: 0 });
  it("lists today's classes (theory, lab, group lab) in clock order with rooms", () => {
    const classes = items.filter((i) => i.kind === "class");
    expect(classes.map((c) => c.detail)).toEqual(["09:00–10:00, room Lab 2", "11:00–12:00, room CB-304", "14:00–15:00, room L1"]);
  });
  it("shows only today's live or approved assessments", () => {
    expect(items.filter((i) => i.kind === "live").map((i) => i.title)).toEqual(["Planned today: Quiz 3"]);
  });
  it("counts students with unmarked answers, ignoring marked and published ones", () => {
    const m = items.filter((i) => i.kind === "marking");
    expect(m).toHaveLength(1);
    expect(m[0]?.title).toBe("Mark: Set 0");
    expect(m[0]?.detail).toBe("2 students waiting");
  });
  it("shows assignments due within three days only, and unanswered forum posts", () => {
    expect(items.filter((i) => i.kind === "due").map((i) => i.title)).toEqual(["Due: Set 1"]);
    expect(items.filter((i) => i.kind === "forum")).toMatchObject([{ title: "2 unanswered forum posts", section: "forum" }]);
  });
  it("is empty when there is nothing to do", () => {
    expect(buildToday({ ...state, courses: [], studentGroups: [], caSessions: [], assignments: [] } as unknown as WorkspaceState, NOW)).toEqual([]);
  });
});
