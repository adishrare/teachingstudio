import { describe, expect, it } from "vitest";
import { coveredDates, generateLessonPlanDates, hourSlots, lessonPlan, sessionHours, slotHours, taughtHours } from "../../src/lib/lesson-plan";
import type { AttendanceSession, ScheduleSlot, SyllabusTopic } from "../../src/lib/store";

const topic = (id: string, hours: number, sortOrder: number): SyllabusTopic => ({ id, courseId: "c1", moduleName: "M1", title: id, lectureHours: hours, sortOrder, coIds: [] });
// The timetable of the screenshot: Mon 11–12, Tue 9–10 and 13–15, Wed 14–15, Fri 9–11
const schedule: ScheduleSlot[] = [
  { day: "Mon", startTime: "11:00", endTime: "12:00", room: "ICT 506" },
  { day: "Tue", startTime: "09:00", endTime: "10:00", room: "ICT 506" },
  { day: "Tue", startTime: "13:00", endTime: "15:00", room: "ICT 401" },
  { day: "Wed", startTime: "14:00", endTime: "15:00", room: "ICT 506" },
  { day: "Fri", startTime: "09:00", endTime: "11:00", room: "ICT 401" },
];
const session = (id: string, date: string, time: string, topicIds?: string[]): AttendanceSession => ({ id, courseId: "c1", sessionDate: date, sessionTime: time, topicIds });

describe("lesson plan: one row per lecture hour (3.11)", () => {
  it("counts a 2-hour slot as two lecture hours", () => {
    expect(slotHours({ startTime: "13:00", endTime: "15:00" })).toBe(2);
    expect(slotHours({ startTime: "09:00", endTime: "09:50" })).toBe(1);
    // 2026-07-20 is a Monday
    expect(hourSlots(schedule, "2026-07-20", 5)).toEqual([
      { date: "2026-07-20", time: "11:00", room: "ICT 506" },
      { date: "2026-07-21", time: "09:00", room: "ICT 506" },
      { date: "2026-07-21", time: "13:00", room: "ICT 401" },
      { date: "2026-07-21", time: "14:00", room: "ICT 401" },
      { date: "2026-07-22", time: "14:00", room: "ICT 506" },
    ]);
    expect(sessionHours(schedule, "2026-07-24", "09:00")).toBe(2);
    expect(sessionHours(schedule, "2026-07-24", "16:00")).toBe(1);
  });

  it("repeats a 4-hour topic four times, each with its own expected date", () => {
    const plan = lessonPlan([topic("intro", 1, 1), topic("diode", 4, 2)], [], schedule, "2026-07-20");
    expect(plan[1]!.rows.map((r) => [r.n, r.of, r.planned?.date, r.planned?.time])).toEqual([
      [1, 4, "2026-07-21", "09:00"],
      [2, 4, "2026-07-21", "13:00"],
      [3, 4, "2026-07-21", "14:00"],
      [4, 4, "2026-07-22", "14:00"],
    ]);
    expect(plan[1]!.status).toBe("not started");
  });

  it("fills actual dates from Attendance, and shows extra hours as extended rows", () => {
    const sessions = [
      session("s1", "2026-07-20", "11:00", ["intro"]),
      session("s2", "2026-07-21", "13:00", ["diode"]), // a 2-hour slot: 2 hours of diode
      session("s3", "2026-07-22", "14:00", ["diode"]),
      session("s4", "2026-07-24", "09:00", ["diode"]), // 2 more hours: 5 in all, 1 over
      session("s5", "2026-07-27", "11:00"), // no topic chosen: ignored
    ];
    const plan = lessonPlan([topic("intro", 1, 1), topic("diode", 4, 2)], sessions, schedule, "2026-07-20");
    expect(plan[0]!.status).toBe("completed");
    const d = plan[1]!;
    expect(d.rows.map((r) => [r.kind, r.n, r.actual?.date, r.actual?.time])).toEqual([
      ["planned", 1, "2026-07-21", "13:00"],
      ["planned", 2, "2026-07-21", "14:00"],
      ["planned", 3, "2026-07-22", "14:00"],
      ["planned", 4, "2026-07-24", "09:00"],
      ["extended", 5, "2026-07-24", "10:00"],
    ]);
    expect(d.status).toBe("extended");
    expect(d.taughtHours).toBe(5);
  });

  it("shares a class between the topics taught in it", () => {
    const t = taughtHours([session("s", "2026-07-21", "13:00", ["a", "b"])], schedule);
    expect(t.get("a")!.map((h) => h.time)).toEqual(["13:00"]);
    expect(t.get("b")!.map((h) => h.time)).toEqual(["14:00"]);
    const one = taughtHours([session("s", "2026-07-20", "11:00", ["a", "b"])], schedule);
    expect([one.get("a")!.length, one.get("b")!.length]).toEqual([1, 1]);
  });

  it("sets each topic's actual date covered from Attendance; others keep their typed date", () => {
    const topics = [topic("a", 2, 1), { ...topic("b", 1, 2), actualDate: "2026-07-30" }];
    const out = coveredDates(topics, [session("s1", "2026-07-20", "11:00", ["a"]), session("s2", "2026-07-22", "14:00", ["a"])], schedule);
    expect(out[0]!.actualDate).toBe("2026-07-22");
    expect(out[1]!.actualDate).toBe("2026-07-30");
  });

  it("stores each topic's first expected date", () => {
    const out = generateLessonPlanDates([topic("intro", 1, 1), topic("diode", 4, 2), topic("next", 1, 3)], schedule, "2026-07-20");
    expect(out.map((t) => t.plannedDate)).toEqual(["2026-07-20", "2026-07-21", "2026-07-24"]);
  });
});
