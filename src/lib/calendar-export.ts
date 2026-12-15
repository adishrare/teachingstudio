/**
 * Calendar file for the teacher's timetable and deadlines (DPR DP-2, the part that needs no Google permission).
 * One .ics file the teacher imports once into Google, Outlook or Apple Calendar: each weekly class repeats until the
 * semester ends, and each assignment deadline and live-assessment day is its own event. Class times are "floating"
 * (no time zone), so they show at the same clock time wherever the calendar is.
 */
import { groupSlot } from "./lab-syllabus";
import type { ScheduleSlot, WorkspaceState } from "./store";

const BYDAY: Record<ScheduleSlot["day"], string> = { Mon: "MO", Tue: "TU", Wed: "WE", Thu: "TH", Fri: "FR", Sat: "SA" };
const DAY_INDEX: Record<ScheduleSlot["day"], number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const local = (date: string, time: string) => `${date.replace(/-/g, "")}T${time.replace(":", "").slice(0, 4)}00`;

/** Folds a line to 75 characters, as the format requires. */
const fold = (line: string) => {
  const out: string[] = [];
  let rest = line;
  while (rest.length > 75) { out.push(rest.slice(0, 75)); rest = ` ${rest.slice(75)}`; }
  out.push(rest);
  return out.join("\r\n");
};

/** The first date on or after `from` (YYYY-MM-DD) that falls on `day`. */
function firstOn(from: string, day: ScheduleSlot["day"]): string {
  const d = new Date(`${from}T00:00:00`);
  while (d.getDay() !== DAY_INDEX[day]) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function buildIcs(state: WorkspaceState, now: Date = new Date()): string {
  const ev: string[] = [];
  const stamp = utc(now);
  const add = (lines: string[]) => ev.push(["BEGIN:VEVENT", ...lines, "END:VEVENT"].map(fold).join("\r\n"));

  for (const c of state.courses) {
    const sem = state.semesters.find((s) => s.id === c.semesterId);
    if (!sem || sem.status === "finalised" || !sem.commencementDate) continue;
    const end = new Date(`${sem.commencementDate}T00:00:00`);
    end.setDate(end.getDate() + (sem.durationWeeks ?? 18) * 7);
    const until = `${end.getFullYear()}${String(end.getMonth() + 1).padStart(2, "0")}${String(end.getDate()).padStart(2, "0")}T235959`;
    const slots: { slot: ScheduleSlot; name: string }[] = [
      ...(c.weeklySchedule ?? []).map((slot) => ({ slot, name: `${c.code} ${c.courseType === "theory" ? "lecture" : "lab"}` })),
      ...(state.studentGroups ?? []).filter((g) => g.courseId === c.id).flatMap((g) => groupSlot(g).map((slot) => ({ slot, name: `${c.code} lab, ${g.name}` }))),
    ];
    slots.forEach(({ slot, name }, i) => {
      const day = firstOn(sem.commencementDate, slot.day);
      add([`UID:class-${c.id}-${slot.day}-${slot.startTime}-${i}@wingfold-edu`, `DTSTAMP:${stamp}`, `SUMMARY:${esc(name)}`, `DTSTART:${local(day, slot.startTime)}`, `DTEND:${local(day, slot.endTime)}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY[slot.day]};UNTIL=${until}`, ...(slot.room ? [`LOCATION:${esc(slot.room)}`] : []), `DESCRIPTION:${esc(c.name)}`]);
    });
  }
  const code = (id: string) => state.courses.find((c) => c.id === id)?.code;
  for (const a of state.assignments ?? []) {
    const due = a.dueAt ? new Date(a.dueAt) : null;
    if (!code(a.courseId) || a.state === "draft" || !due || Number.isNaN(due.getTime())) continue;
    add([`UID:due-${a.id}@wingfold-edu`, `DTSTAMP:${stamp}`, `SUMMARY:${esc(`Due: ${a.title} (${code(a.courseId)})`)}`, `DTSTART:${utc(new Date(due.getTime() - 30 * 60000))}`, `DTEND:${utc(due)}`]);
  }
  for (const s of state.caSessions ?? []) {
    if (!code(s.courseId) || s.state === "draft" || s.state === "cancelled" || !s.date) continue;
    add([`UID:ca-${s.id}@wingfold-edu`, `DTSTAMP:${stamp}`, `SUMMARY:${esc(`Assessment: ${s.title} (${code(s.courseId)})`)}`, `DTSTART;VALUE=DATE:${s.date.replace(/-/g, "")}`]);
  }
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Wingfold Edu//Teacher calendar//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Wingfold Edu", ...ev, "END:VCALENDAR"].join("\r\n") + "\r\n";
}
