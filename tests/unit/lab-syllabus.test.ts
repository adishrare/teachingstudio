import { describe, expect, it } from "vitest";
import { groupLabPlan, groupSessions, groupSlot, labProgress, labTopics, theoryTopics, withCoverage } from "../../src/lib/lab-syllabus";

const topic = (id: string, kind: "lab" | undefined, sortOrder: number, hours = 1) =>
  ({ id, courseId: "c1", moduleName: "M", title: id, lectureHours: hours, sortOrder, coIds: [], ...(kind ? { kind } : {}) }) as never;
const group = (extra: object = {}) => ({ id: "g1", courseId: "c1", name: "Batch A", kind: "lab", studentIds: [], labDay: "Fri", labTime: "14:00", room: "Lab 1", archived: false, ...extra }) as never;
const sess = (id: string, date: string, label: string | undefined, topicIds: string[] = []) =>
  ({ id, courseId: "c1", sessionDate: date, sessionTime: "14:00", ...(label ? { labGroupLabel: label } : {}), topicIds }) as never;
const state = (over: object = {}) =>
  ({ courses: [{ id: "c1", weeklySchedule: [{ day: "Mon", startTime: "09:00", endTime: "10:00", room: "R1" }] }], topics: [], attendanceSessions: [], ...over }) as never;

describe("lab syllabus", () => {
  it("keeps theory and lab topics apart, each in its own order", () => {
    const s = state({ topics: [topic("t2", undefined, 2), topic("e1", "lab", 1), topic("t1", undefined, 1), topic("e2", "lab", 2), { ...(topic("x", "lab", 1) as object), courseId: "c2" }] });
    expect(theoryTopics(s, "c1").map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(labTopics(s, "c1").map((t) => t.id)).toEqual(["e1", "e2"]);
  });

  it("reads a group's weekly slot from a typed day and time", () => {
    expect(groupSlot(group())).toEqual([{ day: "Fri", startTime: "14:00", endTime: "15:00", room: "Lab 1" }]);
    expect(groupSlot(group({ labDay: "friday", labTime: "9:30" }))[0]).toMatchObject({ day: "Fri", startTime: "09:30" });
    expect(groupSlot(group({ labDay: "Sun" }))).toEqual([]);
    expect(groupSlot(group({ labTime: "" }))).toEqual([]);
    expect(groupSlot(group({ labDay: undefined }))).toEqual([]);
  });

  it("matches a group's lab classes by group name and course", () => {
    const all = [sess("a", "2026-07-03", "Batch A"), sess("b", "2026-07-06", "Batch B"), sess("t", "2026-07-01", undefined), { ...(sess("o", "2026-07-03", "Batch A") as object), courseId: "c2" }] as never[];
    expect(groupSessions(all, group()).map((s) => s.id)).toEqual(["a"]);
  });

  it("plans one lab class a week on the group's day, in syllabus order", () => {
    const topics = [topic("e1", "lab", 1), topic("e2", "lab", 2, 2)];
    const plan = groupLabPlan(group(), topics, [], "2026-07-01");
    expect(plan.map((p) => p.rows.map((r) => r.planned?.date))).toEqual([["2026-07-03"], ["2026-07-10", "2026-07-17"]]);
    expect(plan[0]!.rows[0]!.planned).toMatchObject({ time: "14:00", room: "Lab 1" });
  });

  it("fills actual dates from that group's lab classes only", () => {
    const topics = [topic("e1", "lab", 1), topic("e2", "lab", 2)];
    const sessions = [sess("a", "2026-07-03", "Batch A", ["e1"]), sess("b", "2026-07-06", "Batch B", ["e1", "e2"])];
    const a = groupLabPlan(group(), topics, sessions, "2026-07-01");
    expect(a.map((p) => p.status)).toEqual(["completed", "not started"]);
    expect(a[0]!.rows[0]!.actual?.date).toBe("2026-07-03");
    const b = groupLabPlan(group({ id: "g2", name: "Batch B", labDay: "Mon", labTime: "10:00" }), topics, sessions, "2026-07-01");
    expect(b.map((p) => p.status)).toEqual(["completed", "completed"]);
    // A class that covers two experiments still counts as one class for each.
    expect(b[1]!.taughtHours).toBe(1);
  });

  it("shows an extra class on an experiment as a repeat beyond the plan", () => {
    const sessions = [sess("a", "2026-07-03", "Batch A", ["e1"]), sess("b", "2026-07-10", "Batch A", ["e1"])];
    const plan = groupLabPlan(group(), [topic("e1", "lab", 1)], sessions, "2026-07-01");
    expect(plan[0]!.status).toBe("extended");
    expect(plan[0]!.rows.map((r) => r.kind)).toEqual(["planned", "extended"]);
  });

  it("gives no expected dates without a day and time, but still records actual dates", () => {
    const plan = groupLabPlan(group({ labDay: "" }), [topic("e1", "lab", 1)], [sess("a", "2026-07-03", "Batch A", ["e1"])], "2026-07-01");
    expect(plan[0]!.rows[0]!.planned).toBeUndefined();
    expect(plan[0]!.rows[0]!.actual?.date).toBe("2026-07-03");
  });

  it("counts lab classes planned and held across groups, never above the plan", () => {
    const topics = [topic("e1", "lab", 1), topic("e2", "lab", 2, 2)];
    const a = groupLabPlan(group(), topics, [sess("a", "2026-07-03", "Batch A", ["e1"]), sess("b", "2026-07-10", "Batch A", ["e1"])], "2026-07-01");
    const b = groupLabPlan(group({ name: "Batch B" }), topics, [], "2026-07-01");
    expect(labProgress([a, b])).toEqual({ planned: 6, done: 1 });
  });

  it("keeps 'actual date covered' of theory from theory classes and of experiments from lab classes", () => {
    const s = state({
      topics: [topic("t1", undefined, 1), topic("e1", "lab", 1), topic("e2", "lab", 2)],
      attendanceSessions: [sess("th", "2026-07-06", undefined, ["t1"]), sess("l1", "2026-07-03", "Batch A", ["e1"]), sess("l2", "2026-07-06", "Batch B", ["e1"])],
    });
    const next = withCoverage(s, "c1");
    const by = (id: string) => next.topics.find((t) => t.id === id)!.actualDate;
    expect(by("t1")).toBe("2026-07-06");
    expect(by("e1")).toBe("2026-07-06");
    expect(by("e2")).toBeUndefined();
  });

  it("a lab class never marks a theory topic taught, even by mistake", () => {
    const s = state({ topics: [topic("t1", undefined, 1)], attendanceSessions: [sess("l1", "2026-07-03", "Batch A", ["t1"])] });
    expect(withCoverage(s, "c1").topics[0]!.actualDate).toBeUndefined();
  });
});
