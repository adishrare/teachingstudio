/**
 * The academic calendar and the course completion objective, applied to the lesson plan. Pure functions: the screens show the proposal and the
 * teacher accepts it. Topics already taught keep their dates; only topics still to teach are re-planned, from today, around the days the
 * calendar closes, and the result is checked against the finish date the teacher set.
 */
import { hourSlots } from "./lesson-plan";
import type { ScheduleSlot, SyllabusTopic } from "./store";

export type CalKind = "holiday" | "no_class" | "exam" | "semester_start" | "last_teaching_day" | "event";
export const CAL_KINDS: { id: CalKind; label: string; noTeaching: boolean }[] = [
  { id: "holiday", label: "Holiday", noTeaching: true },
  { id: "no_class", label: "No classes", noTeaching: true },
  { id: "exam", label: "Exam", noTeaching: true },
  { id: "semester_start", label: "Semester starts", noTeaching: false },
  { id: "last_teaching_day", label: "Last teaching day", noTeaching: false },
  { id: "event", label: "Other event", noTeaching: false },
];
export interface CalEvent { from: string; to: string; kind: CalKind; title: string; noTeaching: boolean }

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
}

/** Every date on which the calendar says there is no teaching. */
export function closedDays(events: readonly CalEvent[]): Set<string> {
  const out = new Set<string>();
  for (const e of events) {
    if (!e.noTeaching) continue;
    for (let d = e.from, k = 0; d <= e.to && k <= 121; d = addDays(d, 1), k++) out.add(d);
  }
  return out;
}
/** The last teaching day the calendar names (the latest one if there are several). */
export const lastTeachingDay = (events: readonly CalEvent[]): string | undefined =>
  events.filter((e) => e.kind === "last_teaching_day").map((e) => e.to).sort().pop();
export const semesterStartOf = (events: readonly CalEvent[]): string | undefined =>
  events.filter((e) => e.kind === "semester_start").map((e) => e.from).sort()[0];

/** The institute's calendar and the teacher's own, merged: the teacher's own closed days and dates add to the institute's. */
export const mergeCalendars = (...lists: CalEvent[][]): CalEvent[] => lists.flat().sort((a, b) => a.from.localeCompare(b.from));

export interface Objective { finishBy?: string; revisionDays: number; milestones: { moduleName: string; by: string }[] }
export interface PlanChange { topicId: string; title: string; from?: string; to?: string }
export interface MilestoneResult { moduleName: string; by: string; planned?: string; ok: boolean }
export interface Feasibility {
  hoursToTeach: number;
  hoursAvailable: number;
  deadline?: string;
  lastPlanned?: string;
  onTime: boolean;
  shortHours: number;
  closedTeachingDays: number;
  milestones: MilestoneResult[];
  notes: string[];
}

export function replan(input: { topics: SyllabusTopic[]; schedule: ScheduleSlot[]; start: string; events: readonly CalEvent[]; objective: Objective; today: string }): { topics: SyllabusTopic[]; changes: PlanChange[]; report: Feasibility } {
  const { schedule, events, objective, today } = input;
  const sorted = [...input.topics].sort((a, b) => a.sortOrder - b.sortOrder);
  const empty: Feasibility = { hoursToTeach: 0, hoursAvailable: 0, onTime: false, shortHours: 0, closedTeachingDays: 0, milestones: [], notes: [] };
  const start = semesterStartOf(events) && (!input.start || semesterStartOf(events)! > input.start) ? semesterStartOf(events)! : input.start;
  if (!sorted.length || !schedule.length || !start) {
    return { topics: input.topics, changes: [], report: { ...empty, notes: [!schedule.length ? "Add the weekly timetable of this course first." : !sorted.length ? "Add the syllabus topics first." : "The semester start date is missing."] } };
  }
  const closed = closedDays(events);
  const end = lastTeachingDay(events);
  const wanted = objective.finishBy ?? (end ? addDays(end, -Math.max(0, objective.revisionDays)) : undefined);
  const deadline = wanted && end && wanted > end ? end : wanted;
  const anyTaught = sorted.some((t) => t.actualDate);
  const cursor = anyTaught && today > start ? today : start;
  const todo = sorted.filter((t) => !t.actualDate);
  const hours = todo.reduce((a, t) => a + Math.max(1, t.lectureHours), 0);
  const slots = hourSlots(schedule, cursor, hours, closed, end);
  const unlimited = end ? hourSlots(schedule, cursor, hours, closed) : slots;
  const within = deadline ? hourSlots(schedule, cursor, 4000, closed, deadline).length : slots.length;

  const planned = new Map<string, string | undefined>();
  let i = 0;
  const source = unlimited.length >= hours ? unlimited : slots;
  for (const t of todo) { planned.set(t.id, source[i]?.date); i += Math.max(1, t.lectureHours); }
  const next = input.topics.map((t) => (planned.has(t.id) ? { ...t, plannedDate: planned.get(t.id) ?? t.plannedDate } : t));
  const changes: PlanChange[] = todo.filter((t) => planned.get(t.id) && planned.get(t.id) !== t.plannedDate).map((t) => ({ topicId: t.id, title: t.title, from: t.plannedDate, to: planned.get(t.id) }));

  const lastPlanned = source.length >= hours && hours > 0 ? source[hours - 1]!.date : undefined;
  const shortHours = deadline ? Math.max(0, hours - within) : Math.max(0, hours - slots.length);
  const onTime = hours === 0 || (shortHours === 0 && (!deadline || (lastPlanned !== undefined && lastPlanned <= deadline)));
  const byModule = new Map<string, string>();
  for (const t of next) { const d = t.actualDate ?? t.plannedDate; if (d && (byModule.get(t.moduleName) ?? "") < d) byModule.set(t.moduleName, d); }
  const milestones = objective.milestones.filter((m) => m.moduleName && m.by).map((m) => ({ moduleName: m.moduleName, by: m.by, planned: byModule.get(m.moduleName), ok: !!byModule.get(m.moduleName) && byModule.get(m.moduleName)! <= m.by }));
  const closedTeachingDays = [...closed].filter((d) => d >= cursor && (!end || d <= end) && schedule.some((s) => ({ Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as const)[s.day] === new Date(`${d}T00:00:00`).getDay())).length;
  const notes: string[] = [];
  if (shortHours > 0) notes.push(`There are ${shortHours} lecture hour${shortHours === 1 ? "" : "s"} too few before ${deadline ?? end ?? "the end"}. Options: add about ${shortHours} extra class${shortHours === 1 ? "" : "es"}, merge or shorten topics${lastPlanned ? `, or move the finish date to ${lastPlanned}` : ""}${objective.revisionDays > 0 && !objective.finishBy ? ", or keep fewer revision days" : ""}.`);
  if (!deadline) notes.push("No finish date is set, so the plan only checks that every topic fits before the last teaching day (if the calendar gives one).");
  if (milestones.some((m) => !m.ok)) notes.push("Some module milestones are not met by this plan.");
  if (closedTeachingDays > 0) notes.push(`${closedTeachingDays} of your timetabled class days are closed by the calendar.`);
  return { topics: next, changes, report: { hoursToTeach: hours, hoursAvailable: within, deadline, lastPlanned, onTime, shortHours, closedTeachingDays, milestones, notes } };
}
