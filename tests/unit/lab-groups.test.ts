import { describe, expect, it } from "vitest";
import { addLabGroup, courseLabGroups, groupStudents, isTheorySession } from "../../src/lib/lab-groups";
import { attendancePct } from "../../src/lib/performance";

const st = (id: string, courseId = "c1") => ({ id, courseId, name: id }) as never;
const grp = (id: string, ids: string[], extra: object = {}) => ({ id, courseId: "c1", name: id, kind: "lab", studentIds: ids, archived: false, ...extra }) as never;
const base = (over: object = {}) => ({ students: [st("a"), st("b"), st("c"), st("z", "c2")], studentGroups: [], attendanceSessions: [], attendanceEntries: [], ...over }) as never;

describe("lab groups", () => {
  it("lists only this course's live lab groups", () => {
    const s = base({ studentGroups: [grp("g1", ["a"]), grp("g2", ["b"], { archived: true }), grp("t1", ["c"], { kind: "team" }), { ...(grp("x", []) as object), courseId: "c2" }] });
    expect(courseLabGroups(s, "c1").map((g) => g.id)).toEqual(["g1"]);
  });
  it("a new group takes its students from the other groups (one group per student)", () => {
    const s = addLabGroup(base({ studentGroups: [grp("g1", ["a", "b"])] }), grp("g2", ["b", "c"]));
    expect(s.studentGroups.find((g) => g.id === "g1")!.studentIds).toEqual(["a"]);
    expect(s.studentGroups.find((g) => g.id === "g2")!.studentIds).toEqual(["b", "c"]);
  });
  it("gives a group's enrolled students only", () => {
    const s = base();
    expect(groupStudents(s, grp("g", ["a", "z", "gone"])).map((x) => x.id)).toEqual(["a"]);
    expect(groupStudents(s, undefined)).toEqual([]);
  });
  it("tells theory sessions from lab sessions, and attendance percent counts theory only", () => {
    expect(isTheorySession({})).toBe(true);
    expect(isTheorySession({ labGroupLabel: "Batch A" })).toBe(false);
    const sessions = [{ id: "t1", courseId: "c1" }, { id: "l1", courseId: "c1", labGroupLabel: "Batch A" }];
    const entries = [{ sessionId: "t1", studentId: "a", present: true }, { sessionId: "l1", studentId: "a", present: false }];
    expect(attendancePct(base({ attendanceSessions: sessions, attendanceEntries: entries }), "c1", "a")).toBe(100);
  });
});
