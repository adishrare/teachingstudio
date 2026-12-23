/**
 * Clearing a syllabus: the Course Outcomes that came with it go too, but only those nothing else depends on. A Course Outcome that a question,
 * test, assignment, rubric or question paper already uses stays (deleting it would also delete that work on the server).
 */
import type { CourseOutcome, WorkspaceState } from "./store";

export function splitOutcomes(state: WorkspaceState, courseId: string, lab: boolean): { clear: CourseOutcome[]; kept: CourseOutcome[] } {
  const mine = state.courseOutcomes.filter((c) => c.courseId === courseId && (c.kind === "lab") === lab);
  const forCourse = <T extends { courseId?: string }>(xs: T[]) => xs.filter((x) => x.courseId === courseId);
  const used = JSON.stringify([
    forCourse(state.questions),
    forCourse(state.tests),
    forCourse(state.assignments),
    forCourse(state.rubrics),
    forCourse(state.questionPapers as { courseId?: string }[]),
    // experiments or topics of the other syllabus that still point at these outcomes
    state.topics.filter((t) => t.courseId === courseId && (t.kind === "lab") !== lab).map((t) => t.coIds),
  ]);
  const clear: CourseOutcome[] = [];
  const kept: CourseOutcome[] = [];
  for (const c of mine) (used.includes(c.id) ? kept : clear).push(c);
  return { clear, kept };
}
