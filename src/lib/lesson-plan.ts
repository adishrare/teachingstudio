import type { ScheduleSlot, SyllabusTopic } from "./store";

const DAY_TO_INDEX: Record<ScheduleSlot["day"], number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function formatIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Section 3.11: Generates expected class dates for each topic using the course's
 * weekly timetable, topic lecture hours, and semester commencement date.
 */
export function generateLessonPlanDates(
  topics: SyllabusTopic[],
  weeklySchedule: ScheduleSlot[],
  commencementDate: string
): SyllabusTopic[] {
  if (topics.length === 0 || weeklySchedule.length === 0 || !commencementDate) {
    return topics;
  }

  const allowedWeekdays = new Set(weeklySchedule.map((s) => DAY_TO_INDEX[s.day]));
  const start = new Date(`${commencementDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return topics;

  // Build ordered list of class dates starting from commencementDate
  const classDates: string[] = [];
  const cursor = new Date(start);
  let safety = 0;
  const totalHoursNeeded = topics.reduce((acc, t) => acc + Math.max(1, t.lectureHours), 0);

  while (classDates.length < totalHoursNeeded + 10 && safety < 365) {
    if (allowedWeekdays.has(cursor.getDay())) {
      classDates.push(formatIsoDate(cursor));
    }
    cursor.setDate(cursor.getDate() + 1);
    safety++;
  }

  let dateIdx = 0;
  return topics.map((topic) => {
    const expectedDate = classDates[dateIdx] ?? topic.plannedDate;
    dateIdx += Math.max(1, topic.lectureHours);
    return {
      ...topic,
      plannedDate: expectedDate,
    };
  });
}
