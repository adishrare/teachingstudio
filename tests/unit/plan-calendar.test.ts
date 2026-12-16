import { describe, expect, it } from "vitest";
import { addDays, closedDays, lastTeachingDay, replan, type CalEvent, type Objective } from "../../src/lib/plan-calendar";
import { hourSlots } from "../../src/lib/lesson-plan";
import type { ScheduleSlot, SyllabusTopic } from "../../src/lib/store";

const schedule = [
  { day: "Mon", startTime: "10:00", endTime: "11:00", room: "" },
  { day: "Wed", startTime: "10:00", endTime: "12:00", room: "" },
] as ScheduleSlot[];
const topic = (n: number, over: Partial<SyllabusTopic> = {}): SyllabusTopic => ({ id: `t${n}`, courseId: "c", moduleName: n <= 2 ? "M1" : "M2", title: `Topic ${n}`, lectureHours: 2, sortOrder: n, coIds: [], ...over });
const topics = [topic(1), topic(2), topic(3)];
const ev = (from: string, kind: CalEvent["kind"], title = "x", to = from, noTeaching = kind === "holiday" || kind === "no_class" || kind === "exam"): CalEvent => ({ from, to, kind, title, noTeaching });
const obj = (o: Partial<Objective> = {}): Objective => ({ revisionDays: 7, milestones: [], ...o });
const base = { topics, schedule, start: "2026-07-15", today: "2026-07-10" };
const dates = (r: ReturnType<typeof replan>) => r.topics.map((t) => t.plannedDate);

describe("calendar helpers", () => {
  it("expands closed ranges and ignores events that do not stop teaching", () => {
    const s = closedDays([ev("2026-10-20", "holiday", "Puja", "2026-10-22"), ev("2026-08-15", "event", "Fest")]);
    expect([...s]).toEqual(["2026-10-20", "2026-10-21", "2026-10-22"]);
    expect(lastTeachingDay([ev("2026-11-20", "last_teaching_day"), ev("2026-11-25", "last_teaching_day")])).toBe("2026-11-25");
    expect(addDays("2026-02-27", 2)).toBe("2026-03-01");
  });
  it("hourSlots skips closed dates and stops at the limit", () => {
    const s = hourSlots(schedule, "2026-07-15", 6, new Set(["2026-07-20"]));
    expect(s.map((x) => x.date)).toEqual(["2026-07-15", "2026-07-15", "2026-07-22", "2026-07-22", "2026-07-27", "2026-07-29"]);
    expect(hourSlots(schedule, "2026-07-15", 50, undefined, "2026-07-20")).toHaveLength(3);
  });
});

describe("re-planning the lesson plan around the calendar", () => {
  it("plans from the timetable when the calendar is empty", () => {
    const r = replan({ ...base, events: [], objective: obj() });
    expect(dates(r)).toEqual(["2026-07-15", "2026-07-20", "2026-07-22"]);
    expect(r.report.hoursToTeach).toBe(6);
    expect(r.report.onTime).toBe(true);
  });
  it("moves topics past a holiday and lists what changed", () => {
    const first = replan({ ...base, events: [], objective: obj() });
    const r = replan({ ...base, topics: first.topics, events: [ev("2026-07-20", "holiday", "Holiday")], objective: obj() });
    expect(dates(r)).toEqual(["2026-07-15", "2026-07-22", "2026-07-27"]);
    expect(r.changes).toEqual([
      { topicId: "t2", title: "Topic 2", from: "2026-07-20", to: "2026-07-22" },
      { topicId: "t3", title: "Topic 3", from: "2026-07-22", to: "2026-07-27" },
    ]);
    expect(r.report.closedTeachingDays).toBe(1);
  });
  it("says how many hours are short of the finish date and what to do", () => {
    const r = replan({ ...base, events: [ev("2026-07-20", "holiday")], objective: obj({ finishBy: "2026-07-22" }) });
    expect(r.report.onTime).toBe(false);
    expect(r.report.shortHours).toBe(2);
    expect(r.report.lastPlanned).toBe("2026-07-29");
    expect(r.report.notes.join(" ")).toMatch(/2 lecture hours too few.*2026-07-29/);
  });
  it("keeps the revision days free before the last teaching day when no finish date is given", () => {
    const events = [ev("2026-07-31", "last_teaching_day")];
    expect(replan({ ...base, events, objective: obj({ revisionDays: 2 }) }).report.deadline).toBe("2026-07-29");
    const tight = replan({ ...base, events, objective: obj({ revisionDays: 9 }) });
    expect(tight.report.deadline).toBe("2026-07-22");
    expect(tight.report.shortHours).toBeGreaterThan(0);
    expect(replan({ ...base, events, objective: obj({ finishBy: "2026-12-01" }) }).report.deadline).toBe("2026-07-31");   // never past the last teaching day
  });
  it("keeps taught topics where they are and re-plans only what is left, from today", () => {
    const taught = [topic(1, { actualDate: "2026-07-15", plannedDate: "2026-07-15" }), topic(2), topic(3)];
    const r = replan({ ...base, topics: taught, today: "2026-07-21", events: [], objective: obj() });
    expect(r.topics[0]!.plannedDate).toBe("2026-07-15");
    expect(dates(r).slice(1)).toEqual(["2026-07-22", "2026-07-27"]);
    expect(r.report.hoursToTeach).toBe(4);
  });
  it("checks module milestones against the plan", () => {
    const r = replan({ ...base, events: [], objective: obj({ milestones: [{ moduleName: "M1", by: "2026-07-20" }, { moduleName: "M2", by: "2026-07-31" }] }) });
    expect(r.report.milestones.map((m) => [m.moduleName, m.planned, m.ok])).toEqual([["M1", "2026-07-20", true], ["M2", "2026-07-22", true]]);
    const late = replan({ ...base, events: [ev("2026-07-20", "holiday")], objective: obj({ milestones: [{ moduleName: "M1", by: "2026-07-20" }] }) });
    expect(late.report.milestones[0]!.ok).toBe(false);
    expect(late.report.notes.join(" ")).toMatch(/milestones/);
  });
  it("uses the calendar's semester start when it is later than the one on file", () => {
    const r = replan({ ...base, events: [ev("2026-07-22", "semester_start")], objective: obj() });
    expect(r.topics[0]!.plannedDate).toBe("2026-07-22");
  });
  it("asks for the timetable instead of guessing", () => {
    const r = replan({ ...base, schedule: [], events: [], objective: obj() });
    expect(r.changes).toEqual([]);
    expect(r.report.notes[0]).toMatch(/weekly timetable/);
  });
});
