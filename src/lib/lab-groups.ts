/** Lab groups of a course (LG-2 to LG-6): one place to read them, one rule for who belongs where. */
import type { AttendanceSession, StudentGroup, StudentRecord, WorkspaceState } from "./store";

export const courseLabGroups = (state: WorkspaceState, courseId: string): StudentGroup[] =>
  state.studentGroups.filter((g) => g.courseId === courseId && g.kind === "lab" && !g.archived);

/** The students of a group who are still enrolled in the course, in the course's order. */
export function groupStudents(state: WorkspaceState, group: StudentGroup | undefined): StudentRecord[] {
  if (!group) return [];
  const ids = new Set(group.studentIds);
  return state.students.filter((s) => s.courseId === group.courseId && ids.has(s.id));
}

/** Theory attendance is every class that is not a lab session; attendance cut-offs count theory only. */
export const isTheorySession = (s: Pick<AttendanceSession, "labGroupLabel">): boolean => !s.labGroupLabel;

/** A new group takes its students from every other lab group of the course (LG-5: one group per student). */
export function addLabGroup(state: WorkspaceState, group: StudentGroup): WorkspaceState {
  const moved = new Set(group.studentIds);
  return {
    ...state,
    studentGroups: [
      ...state.studentGroups.map((g) =>
        g.courseId === group.courseId && g.kind === "lab" ? { ...g, studentIds: g.studentIds.filter((id) => !moved.has(id)) } : g
      ),
      group,
    ],
  };
}
