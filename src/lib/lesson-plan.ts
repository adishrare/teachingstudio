/**
 * Lesson plan (3.11): one row for every lecture hour of every topic.
 *
 * - Expected dates come from the weekly timetable, counted in one-hour lectures from the semester's
 *   start: a 2-hour slot holds two lecture hours.
 * - Actual dates come from Attendance: each class records the topics taught, and its hours are
 *   given to those topics in order.
 * - When a topic is taught for more hours than the syllabus allots, the extra hours appear as
 *   "Extended / remedial" rows of that topic.
 */
import type { AttendanceSession, ScheduleSlot, SyllabusTopic } from "./store";

const DAY_TO_INDEX: Record<ScheduleSlot["day"], number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function formatIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const minutes = (t: string) => {
  const m = t.match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const hhmm = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;

/** Lecture hours in a timetable slot: 13:00–15:00 is 2; anything under 1.5 h counts as 1. */
export function slotHours(slot: Pick<ScheduleSlot, "startTime" | "endTime">): number {
  const d = minutes(slot.endTime) - minutes(slot.startTime);
  return Number.isFinite(d) && d > 0 ? Math.max(1, Math.round(d / 60)) : 1;
}

export interface HourSlot {
  date: string;
  time: string;
  room?: string;
}

/**
 * The next `count` one-hour lectures from the timetable, starting on the commencement date.
 * `skip` lists dates with no teaching (holidays, exams); `until` stops the search after that date.
 */
export function hourSlots(schedule: ScheduleSlot[], commencementDate: string, count: number, skip?: ReadonlySet<string>, until?: string): HourSlot[] {
  const out: HourSlot[] = [];
  if (!schedule.length || !commencementDate || count <= 0) return out;
  const cursor = new Date(`${commencementDate}T00:00:00`);
  if (Number.isNaN(cursor.getTime())) return out;
  for (let safety = 0; out.length < count && safety < 700; safety++) {
    const date = formatIsoDate(cursor);
    if (until && date > until) break;
    const day = cursor.getDay();
    const slots = skip?.has(date) ? [] : schedule.filter((s) => DAY_TO_INDEX[s.day] === day).sort((a, b) => minutes(a.startTime) - minutes(b.startTime));
    for (const s of slots) {
      for (let k = 0; k < slotHours(s) && out.length < count; k++) {
        out.push({ date, time: hhmm(minutes(s.startTime) + 60 * k), room: s.room || undefined });
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}

/** How many lecture hours a recorded class was: its timetable slot's length, else 1. */
export function sessionHours(schedule: ScheduleSlot[], date: string, time: string): number {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return 1;
  const slot = schedule.find((s) => DAY_TO_INDEX[s.day] === d.getDay() && minutes(s.startTime) === minutes(time));
  return slot ? slotHours(slot) : 1;
}

/** Expected date of each topic's first lecture hour (stored on the topic for other screens). */
export function generateLessonPlanDates(topics: SyllabusTopic[], weeklySchedule: ScheduleSlot[], commencementDate: string): SyllabusTopic[] {
  if (topics.length === 0 || weeklySchedule.length === 0 || !commencementDate) return topics;
  const total = topics.reduce((acc, t) => acc + Math.max(1, t.lectureHours), 0);
  const slots = hourSlots(weeklySchedule, commencementDate, total);
  let i = 0;
  return topics.map((topic) => {
    const first = slots[i];
    i += Math.max(1, topic.lectureHours);
    return { ...topic, plannedDate: first?.date ?? topic.plannedDate };
  });
}

export interface TaughtHour {
  date: string;
  time: string;
  sessionId: string;
}

export interface PlanRow {
  kind: "planned" | "extended";
  /** 1-based lecture number within the topic. */
  n: number;
  /** The topic's allotted hours. */
  of: number;
  planned?: HourSlot;
  actual?: TaughtHour;
}

export interface TopicPlan {
  topic: SyllabusTopic;
  rows: PlanRow[];
  taughtHours: number;
  status: "not started" | "in progress" | "completed" | "extended";
}

/**
 * Hours taught per topic, from the classes in Attendance in date order. A class of H hours that
 * covered T topics gives each topic max(1, ⌊H / T⌋) hours.
 */
export function taughtHours(sessions: AttendanceSession[], schedule: ScheduleSlot[]): Map<string, TaughtHour[]> {
  const out = new Map<string, TaughtHour[]>();
  const sorted = [...sessions].filter((s) => s.topicIds?.length).sort((a, b) => `${a.sessionDate} ${a.sessionTime}`.localeCompare(`${b.sessionDate} ${b.sessionTime}`));
  for (const s of sorted) {
    const ids = s.topicIds!;
    const hours = sessionHours(schedule, s.sessionDate, s.sessionTime);
    const per = Math.max(1, Math.floor(hours / ids.length));
    let offset = 0;
    for (const id of ids) {
      const list = out.get(id) ?? [];
      for (let k = 0; k < per; k++) {
        const m = minutes(s.sessionTime);
        list.push({ date: s.sessionDate, time: Number.isFinite(m) ? hhmm(m + 60 * Math.min(offset + k, hours - 1)) : s.sessionTime, sessionId: s.id });
      }
      out.set(id, list);
      offset += per;
    }
  }
  return out;
}

/** The whole lesson plan, topic by topic, one row per lecture hour plus any extended hours. */
export function lessonPlan(topics: SyllabusTopic[], sessions: AttendanceSession[], schedule: ScheduleSlot[], commencementDate: string): TopicPlan[] {
  const ordered = [...topics].sort((a, b) => a.sortOrder - b.sortOrder);
  const total = ordered.reduce((acc, t) => acc + Math.max(1, t.lectureHours), 0);
  const slots = hourSlots(schedule, commencementDate, total);
  const taught = taughtHours(sessions, schedule);
  let i = 0;
  return ordered.map((topic) => {
    const hours = Math.max(1, topic.lectureHours);
    const done = taught.get(topic.id) ?? [];
    const rows: PlanRow[] = [];
    for (let k = 0; k < hours; k++) rows.push({ kind: "planned", n: k + 1, of: hours, planned: slots[i + k], actual: done[k] });
    for (let k = hours; k < done.length; k++) rows.push({ kind: "extended", n: k + 1, of: hours, actual: done[k] });
    i += hours;
    const status = done.length === 0 ? "not started" : done.length < hours ? "in progress" : done.length === hours ? "completed" : "extended";
    return { topic, rows, taughtHours: done.length, status };
  });
}

/**
 * Each topic's "actual date covered" from Attendance: the date its last taught hour was given.
 * Topics never chosen in a class keep the date the teacher typed, if any.
 */
export function coveredDates(topics: SyllabusTopic[], sessions: AttendanceSession[], schedule: ScheduleSlot[]): SyllabusTopic[] {
  const taught = taughtHours(sessions, schedule);
  return topics.map((t) => {
    const list = taught.get(t.id);
    if (!list?.length) return t;
    const last = list[list.length - 1]!.date;
    return t.actualDate === last ? t : { ...t, actualDate: last };
  });
}
