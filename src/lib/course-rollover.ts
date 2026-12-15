/**
 * Year-end rollover for a teacher (DPR IA-4): copies a course into another semester (usually the next year's) so the teacher does
 * not start again. Copied: the course and its timetable, course outcomes, program outcomes, the CO-PO map, syllabus topics (without
 * their dates), the attainment settings and question-paper formats. Not copied: students, marks, attendance, assessments,
 * assignments, rubrics, materials and papers, because those belong to the class that took the course.
 * `undoRollover` removes exactly what a rollover added.
 */
import { createId, removeCourses, type Course, type WorkspaceState } from "./store";

export interface RolloverPreview {
  courses: number;
  courseOutcomes: number;
  programOutcomes: number;
  coPoMappings: number;
  topics: number;
  questionPaperFormats: number;
}

const take = <T extends { courseId: string }>(list: T[] | undefined, id: string) => (list ?? []).filter((x) => x.courseId === id);

export function previewRollover(state: WorkspaceState, courseId: string): RolloverPreview {
  return {
    courses: 1,
    courseOutcomes: take(state.courseOutcomes, courseId).length,
    programOutcomes: take(state.programOutcomes, courseId).length,
    coPoMappings: take(state.coPoMappings, courseId).length,
    topics: take(state.topics, courseId).length,
    questionPaperFormats: take(state.qpTemplates, courseId).length,
  };
}

/** A course in this semester with the same code and section already exists, so copying would make a duplicate. */
export function rolloverBlocker(state: WorkspaceState, course: Course, targetSemesterId: string): string | null {
  if (!state.semesters.some((s) => s.id === targetSemesterId)) return "Choose the semester to copy into.";
  if (course.semesterId === targetSemesterId) return "This course is already in that semester.";
  if (state.courses.some((c) => c.semesterId === targetSemesterId && c.code === course.code && (c.section ?? "") === (course.section ?? ""))) return `${course.code} ${course.section ? `section ${course.section} ` : ""}already exists in that semester.`;
  return null;
}

export function rollCourseForward(state: WorkspaceState, courseId: string, targetSemesterId: string): { state: WorkspaceState; newCourseId: string; added: RolloverPreview } {
  const course = state.courses.find((c) => c.id === courseId);
  if (!course) throw new Error("That course no longer exists.");
  const blocker = rolloverBlocker(state, course, targetSemesterId);
  if (blocker) throw new Error(blocker);
  const newCourseId = createId();
  const coMap = new Map<string, string>();
  const poMap = new Map<string, string>();
  const courseOutcomes = take(state.courseOutcomes, courseId).map((c) => { const id = createId(); coMap.set(c.id, id); return { ...c, id, courseId: newCourseId }; });
  const programOutcomes = take(state.programOutcomes, courseId).map((p) => { const id = createId(); poMap.set(p.id, id); return { ...p, id, courseId: newCourseId }; });
  const coPoMappings = take(state.coPoMappings, courseId).filter((m) => coMap.has(m.coId) && poMap.has(m.poId)).map((m) => ({ ...m, courseId: newCourseId, coId: coMap.get(m.coId)!, poId: poMap.get(m.poId)! }));
  const topics = take(state.topics, courseId).map((t) => ({ ...t, id: createId(), courseId: newCourseId, coIds: t.coIds.map((id) => coMap.get(id)).filter((x): x is string => Boolean(x)), plannedDate: undefined, actualDate: undefined, assessmentGiven: undefined }));
  const qpTemplates = take(state.qpTemplates, courseId).map((t) => ({ ...t, id: createId(), courseId: newCourseId, createdAt: new Date().toISOString() }));
  const settings = take(state.attainmentSettings, courseId).map((s) => ({ ...s, courseId: newCourseId }));
  const copy: Course = { ...course, id: newCourseId, semesterId: targetSemesterId, offeringId: undefined, weeklySchedule: course.weeklySchedule.map((s) => ({ ...s })) };
  const next: WorkspaceState = {
    ...state,
    courses: [...state.courses, copy],
    courseOutcomes: [...state.courseOutcomes, ...courseOutcomes],
    programOutcomes: [...state.programOutcomes, ...programOutcomes],
    coPoMappings: [...state.coPoMappings, ...coPoMappings],
    topics: [...state.topics, ...topics],
    qpTemplates: [...state.qpTemplates, ...qpTemplates],
    attainmentSettings: [...state.attainmentSettings, ...settings],
  };
  return { state: next, newCourseId, added: { courses: 1, courseOutcomes: courseOutcomes.length, programOutcomes: programOutcomes.length, coPoMappings: coPoMappings.length, topics: topics.length, questionPaperFormats: qpTemplates.length } };
}

/** Takes back a rollover: removes the new course and everything copied with it. */
export const undoRollover = (state: WorkspaceState, newCourseId: string): WorkspaceState => removeCourses(state, new Set([newCourseId]));
