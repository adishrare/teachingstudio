import { describe, expect, it } from "vitest";
import { INITIAL_STATE, removeCourses, type AttendanceEntry, type AttendanceSession, type WorkspaceState } from "../../src/lib/store";
import { daysLeft, deleteForever, isExpired, moveToTrash, purgeExpired, restoreFromTrash, TRASH_DAYS } from "../../src/lib/trash";

function base(): WorkspaceState {
  const s = structuredClone(INITIAL_STATE) as WorkspaceState;
  s.trash = [];
  const course = s.courses[0]!;
  const students = s.students.filter((x) => x.courseId === course.id).slice(0, 2);
  const sess = (id: string, date: string): AttendanceSession => ({ id, courseId: course.id, sessionDate: date, sessionTime: "11:00" });
  s.attendanceSessions = [sess("a1", "2026-07-20"), sess("a2", "2026-07-21")];
  s.attendanceEntries = s.attendanceSessions.flatMap((x) =>
    students.map<AttendanceEntry>((st) => ({ id: `${x.id}-${st.id}`, sessionId: x.id, studentId: st.id, present: true, remark: "", remarkVisibleToStudent: false, remarkSource: "user" }))
  );
  return s;
}

const takeDay = (id: string) => ({
  attendanceSessions: (x: AttendanceSession) => x.id === id,
  attendanceEntries: (e: AttendanceEntry) => e.sessionId === id,
});

describe("Trash", () => {
  it("moves a class day and its marks into one Trash item", () => {
    const s = base();
    const courseId = s.courses[0]!.id;
    const { state, item } = moveToTrash(s, { kind: "attendance_day", label: "Class on 20 Jul", courseId, take: takeDay("a1") });
    expect(item).not.toBeNull();
    expect(state.attendanceSessions.map((x) => x.id)).toEqual(["a2"]);
    expect(state.attendanceEntries.every((e) => e.sessionId === "a2")).toBe(true);
    expect(state.trash).toHaveLength(1);
    expect(item!.records.attendanceSessions).toHaveLength(1);
    expect(item!.records.attendanceEntries).toHaveLength(s.attendanceEntries.length / 2);
  });

  it("restores exactly what was removed, and nothing else changes", () => {
    const s = base();
    const courseId = s.courses[0]!.id;
    const moved = moveToTrash(s, { kind: "attendance_day", label: "x", courseId, take: takeDay("a1") });
    const r = restoreFromTrash(moved.state, moved.item!.id);
    expect(r.ok).toBe(true);
    expect(r.state.trash).toHaveLength(0);
    const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();
    expect(ids(r.state.attendanceSessions)).toEqual(["a1", "a2"]);
    expect(ids(r.state.attendanceEntries)).toEqual(ids(s.attendanceEntries));
  });

  it("skips restored marks of a student removed meanwhile", () => {
    const s = base();
    const course = s.courses[0]!;
    const gone = s.attendanceEntries[0]!.studentId;
    const moved = moveToTrash(s, { kind: "attendance_day", label: "x", courseId: course.id, take: takeDay("a1") });
    const without = { ...moved.state, students: moved.state.students.filter((x) => !(x.id === gone && x.courseId === course.id)) };
    const r = restoreFromTrash(without, moved.item!.id);
    expect(r.state.attendanceEntries.some((e) => e.sessionId === "a1" && e.studentId === gone)).toBe(false);
    expect(r.state.attendanceEntries.some((e) => e.sessionId === "a1")).toBe(true);
    // Marks of other classes are untouched
    expect(r.state.attendanceEntries.filter((e) => e.sessionId === "a2")).toHaveLength(2);
  });

  it("cannot restore into a deleted course, and a deleted course drops its Trash", () => {
    const s = base();
    const courseId = s.courses[0]!.id;
    const moved = moveToTrash(s, { kind: "attendance_day", label: "x", courseId, take: takeDay("a1") });
    const noCourse = removeCourses(moved.state, new Set([courseId]));
    expect(noCourse.trash).toHaveLength(0);
    const r = restoreFromTrash({ ...noCourse, trash: moved.state.trash }, moved.item!.id);
    expect(r.ok).toBe(false);
  });

  it(`keeps items for ${TRASH_DAYS} days, then purges them with their files`, () => {
    const s = base();
    const courseId = s.courses[0]!.id;
    const t0 = new Date("2026-12-01T10:00:00Z");
    const moved = moveToTrash(s, { kind: "material", label: "Notes.pdf", courseId, take: takeDay("a2"), files: ["c/notes.pdf"], now: t0 });
    const item = moved.item!;
    expect(daysLeft(item, new Date("2026-12-01T10:00:00Z"))).toBe(7);
    expect(daysLeft(item, new Date("2026-12-07T11:00:00Z"))).toBe(1);
    expect(isExpired(item, new Date("2026-12-08T09:59:00Z"))).toBe(false);
    expect(purgeExpired(moved.state, new Date("2026-12-08T09:59:00Z"))).toBeNull();
    const p = purgeExpired(moved.state, new Date("2026-12-08T10:00:00Z"))!;
    expect(p.state.trash).toHaveLength(0);
    expect(p.files).toEqual(["c/notes.pdf"]);
  });

  it("deletes one item for good on request", () => {
    const s = base();
    const moved = moveToTrash(s, { kind: "attendance_day", label: "x", courseId: s.courses[0]!.id, take: takeDay("a1"), files: ["f"] });
    const r = deleteForever(moved.state, moved.item!.id);
    expect(r.state.trash).toHaveLength(0);
    expect(r.files).toEqual(["f"]);
  });

  it("re-files materials under a restored material topic", () => {
    const s = base();
    const courseId = s.courses[0]!.id;
    s.materialTopics = [{ id: "mt1", courseId, title: "Week 1", sortOrder: 1 }];
    s.materials = [{ id: "m1", courseId, topicIds: ["mt1"] } as unknown as WorkspaceState["materials"][number]];
    const r1 = moveToTrash(s, { kind: "material_topic", label: "Week 1", courseId, take: { materialTopics: (x: { id: string }) => x.id === "mt1" }, links: { materialTopicId: "mt1", materialIds: ["m1"] } });
    const unfiled = { ...r1.state, materials: r1.state.materials.map((m) => ({ ...m, topicIds: [] })) };
    const back = restoreFromTrash(unfiled, r1.item!.id).state;
    expect(back.materialTopics.map((t) => t.id)).toEqual(["mt1"]);
    expect(back.materials[0]!.topicIds).toEqual(["mt1"]);
  });
});
