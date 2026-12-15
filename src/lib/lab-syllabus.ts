/**
 * Laboratory syllabus and lab lesson plan.
 *
 * A course has a theory syllabus and a lab syllabus. Lab topics are the experiments; the number on
 * each is its lab classes (sessions), one per weekly class of a lab group. Every lab group follows
 * the same list on its own day, so the lab plan is read group by group: expected dates come from
 * the group's weekly day and time, actual dates from that group's lab attendance.
 */
import { coveredDates, lessonPlan, type TopicPlan } from "./lesson-plan";
import type { AttendanceSession, ScheduleSlot, StudentGroup, SyllabusKind, SyllabusTopic, WorkspaceState } from "./store";

export const isLabTopic = (t: Pick<SyllabusTopic, "kind">): boolean => t.kind === "lab";

export const topicKind = (t: Pick<SyllabusTopic, "kind">): SyllabusKind => (t.kind === "lab" ? "lab" : "theory");

export function courseTopicsOf(state: WorkspaceState, courseId: string, kind: SyllabusKind): SyllabusTopic[] {
  return state.topics.filter((t) => t.courseId === courseId && topicKind(t) === kind).sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Topics taught in theory classes: everything outside the lab syllabus. */
export const theoryTopics = (state: WorkspaceState, courseId: string): SyllabusTopic[] => courseTopicsOf(state, courseId, "theory");

export const labTopics = (state: WorkspaceState, courseId: string): SyllabusTopic[] => courseTopicsOf(state, courseId, "lab");

/** The lab classes held for one group (matched by the group's name, as lab attendance records them). */
export function groupSessions(sessions: AttendanceSession[], group: Pick<StudentGroup, "name" | "courseId">): AttendanceSession[] {
  return sessions.filter((s) => s.courseId === group.courseId && s.labGroupLabel === group.name);
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const addHour = (time: string): string => {
  const m = time.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return time;
  const mins = (Number(m[1]) * 60 + Number(m[2]) + 60) % (24 * 60);
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
};

/**
 * A group's weekly lab class as a one-hour timetable slot, so every lab class counts as one "hour" of
 * the plan. Empty when the group's day or time has not been set.
 */
export function groupSlot(group: Pick<StudentGroup, "labDay" | "labTime" | "room">): ScheduleSlot[] {
  // The day is typed by hand ("Fri", "friday"), so read its first three letters.
  const typed = (group.labDay ?? "").trim().slice(0, 3).toLowerCase();
  const day = DAYS.find((d) => d.toLowerCase() === typed);
  if (!day || !group.labTime || !/^\d{1,2}:\d{2}/.test(group.labTime)) return [];
  const start = group.labTime.slice(0, 5).padStart(5, "0");
  return [{ day, startTime: start, endTime: addHour(start), room: group.room ?? "" }];
}

/** The lab lesson plan of one group: each experiment's classes with expected and actual dates. */
export function groupLabPlan(group: StudentGroup, topics: SyllabusTopic[], sessions: AttendanceSession[], commencementDate: string): TopicPlan[] {
  return lessonPlan(topics, groupSessions(sessions, group), groupSlot(group), commencementDate);
}

export interface LabProgress {
  planned: number;
  done: number;
}

/** Lab classes planned and held across all groups: each group is expected to do every experiment once. */
export function labProgress(plans: TopicPlan[][]): LabProgress {
  let planned = 0;
  let done = 0;
  for (const plan of plans) {
    for (const p of plan) {
      const hours = Math.max(1, p.topic.lectureHours);
      planned += hours;
      done += Math.min(p.taughtHours, hours);
    }
  }
  return { planned, done };
}

/**
 * Keep every topic's "actual date covered" in step with Attendance: theory topics from the theory
 * classes, lab experiments from the lab classes (the latest date any group did the experiment).
 */
export function withCoverage(state: WorkspaceState, courseId: string): WorkspaceState {
  const course = state.courses.find((c) => c.id === courseId);
  const mine = state.attendanceSessions.filter((x) => x.courseId === courseId);
  const theory = coveredDates(courseTopicsOf(state, courseId, "theory"), mine.filter((x) => !x.labGroupLabel), course?.weeklySchedule ?? []);
  const lastLab = new Map<string, string>();
  for (const s of mine) {
    if (!s.labGroupLabel) continue;
    for (const id of s.topicIds ?? []) if ((lastLab.get(id) ?? "") < s.sessionDate) lastLab.set(id, s.sessionDate);
  }
  const lab = courseTopicsOf(state, courseId, "lab").map((t) => {
    const date = lastLab.get(t.id);
    return date && date !== t.actualDate ? { ...t, actualDate: date } : t;
  });
  const updated = new Map([...theory, ...lab].map((t) => [t.id, t]));
  return { ...state, topics: state.topics.map((t) => updated.get(t.id) ?? t) };
}
