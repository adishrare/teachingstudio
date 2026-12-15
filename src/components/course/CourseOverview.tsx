"use client";

/**
 * Course overview: who the course is for, where it stands, and the week at a glance.
 * The timetable is a real grid (days × hours) with each class's room; today and the next class
 * are marked. Progress comes from the lesson plan, which Attendance keeps up to date.
 */
import { CalendarDays, Clock, MapPin, Users } from "lucide-react";
import { useMemo } from "react";
import { DEFAULT_BAND_NORMS } from "@/lib/assessment-framework";
import { courseLabGroups } from "@/lib/lab-groups";
import { groupLabPlan, labProgress, labTopics } from "@/lib/lab-syllabus";
import { lessonPlan, slotHours } from "@/lib/lesson-plan";
import { ClassAverageChart } from "@/components/charts";
import { classAverages, cutsFor, studentSummaries } from "@/lib/performance";
import type { Course, ScheduleSlot, WorkspaceState } from "@/lib/store";

const DAYS: ScheduleSlot["day"][] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAME: Record<ScheduleSlot["day"], string> = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday" };
const JS_DAY: Record<ScheduleSlot["day"], number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const mins = (t: string) => {
  const m = t.match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};
const label12 = (m: number) => {
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}${m % 60 ? `:${String(m % 60).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
};

/** The next class from now: its date, slot and how far away it is. */
export function nextClass(schedule: ScheduleSlot[], now = new Date()): { date: Date; slot: ScheduleSlot } | null {
  for (let d = 0; d < 8; d++) {
    const day = new Date(now);
    day.setDate(now.getDate() + d);
    const slots = schedule.filter((s) => JS_DAY[s.day] === day.getDay()).sort((a, b) => mins(a.startTime) - mins(b.startTime));
    for (const s of slots) {
      if (d > 0 || mins(s.startTime) >= now.getHours() * 60 + now.getMinutes()) {
        const at = new Date(day);
        at.setHours(Math.floor(mins(s.startTime) / 60), mins(s.startTime) % 60, 0, 0);
        return { date: at, slot: s };
      }
    }
  }
  return null;
}

export function CourseOverview({ course, state, top }: { course: Course; state: WorkspaceState; top?: React.ReactNode }) {
  const semester = state.semesters.find((s) => s.id === course.semesterId);
  const students = state.students.filter((s) => s.courseId === course.id);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const sessions = state.attendanceSessions.filter((s) => s.courseId === course.id && !s.labGroupLabel);
  const topics = state.topics.filter((t) => t.courseId === course.id && t.kind !== "lab");
  const plan = useMemo(() => lessonPlan(topics, sessions, course.weeklySchedule, semester?.commencementDate ?? ""), [topics, sessions, course.weeklySchedule, semester?.commencementDate]);
  const lab = useMemo(() => {
    const experiments = labTopics(state, course.id);
    const groups = courseLabGroups(state, course.id);
    if (!experiments.length || !groups.length) return null;
    const labSessions = state.attendanceSessions.filter((s) => s.courseId === course.id && s.labGroupLabel);
    const p = labProgress(groups.map((g) => groupLabPlan(g, experiments, labSessions, semester?.commencementDate ?? "")));
    return { ...p, experiments: experiments.length, groups: groups.length };
  }, [state, course.id, semester?.commencementDate]);
  const norm = DEFAULT_BAND_NORMS[course.yearOfStudy] ?? DEFAULT_BAND_NORMS[1]!;

  const planned = plan.reduce((n, p) => n + Math.max(1, p.topic.lectureHours), 0);
  const taught = plan.reduce((n, p) => n + Math.min(p.taughtHours, Math.max(1, p.topic.lectureHours)), 0);
  const coverage = planned ? Math.round((taught / planned) * 100) : 0;

  const sessionIds = new Set(sessions.map((s) => s.id));
  const entries = state.attendanceEntries.filter((e) => sessionIds.has(e.sessionId) && students.some((s) => s.id === e.studentId));
  const attendance = entries.length ? Math.round((entries.filter((e) => e.present).length / entries.length) * 100) : null;
  const learners = useMemo(() => studentSummaries(state, course), [state, course]);
  const slowCount = learners.filter((l) => l.labels.some((x) => x.startsWith("Slow learner") || x === "Consistently slow")).length;
  const fastCount = learners.filter((l) => l.labels.some((x) => x.startsWith("Fast learner") || x === "Consistently fast")).length;
  const consistent = learners.filter((l) => l.labels.includes("Consistently slow")).length;
  const weeklyHours = course.weeklySchedule.reduce((n, s) => n + slotHours(s), 0);
  const next = nextClass(course.weeklySchedule);

  const modules = useMemo(() => {
    const out: { name: string; planned: number; taught: number }[] = [];
    for (const p of plan) {
      let m = out.find((x) => x.name === p.topic.moduleName);
      if (!m) out.push((m = { name: p.topic.moduleName, planned: 0, taught: 0 }));
      m.planned += Math.max(1, p.topic.lectureHours);
      m.taught += Math.min(p.taughtHours, Math.max(1, p.topic.lectureHours));
    }
    return out;
  }, [plan]);

  const upcoming = useMemo(() => {
    const out: { title: string; n: number; of: number; date?: string; time?: string }[] = [];
    for (const p of plan) for (const r of p.rows) if (r.kind === "planned" && !r.actual && out.length < 4) out.push({ title: p.topic.title, n: r.n, of: r.of, date: r.planned?.date, time: r.planned?.time });
    return out;
  }, [plan]);

  const type = course.courseType === "theory" ? "Theory" : course.courseType === "sessional" ? "Sessional (laboratory)" : "Laboratory integrated (theory + laboratory)";
  const credits = [course.theoryCredits ? `${course.theoryCredits} theory` : "", course.labCredits ? `${course.labCredits} lab` : ""].filter(Boolean).join(" + ");

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
        <div className="min-w-0">
          <p className="font-heading text-sm font-bold tracking-wide text-clay dark:text-sand">{course.code}</p>
          <h1 className="mt-0.5 font-heading text-2xl font-bold leading-tight tracking-[-0.02em] sm:text-[28px]">{course.name}</h1>
          <p className="mt-1.5 text-sm text-muted">
            {[
              semester ? `${semester.name} semester` : "",
              `Semester ${course.semesterNumber}`,
              `Year ${course.yearOfStudy}`,
              course.section ? `Section ${course.section}` : "",
              type,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-right text-xs">
          {credits && (
            <>
              <dt className="text-muted">Credits</dt>
              <dd className="font-semibold">{credits}</dd>
            </>
          )}
          <dt className="text-muted">Marks</dt>
          <dd className="font-semibold">
            {course.internalFullMarks ?? "–"} internal · {course.externalFullMarks ?? "–"} external
          </dd>
          {semester?.commencementDate && (
            <>
              <dt className="text-muted">Classes began</dt>
              <dd className="font-semibold">{new Date(`${semester.commencementDate}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</dd>
            </>
          )}
        </dl>
      </header>

      {top}

      {students.length > 0 && <AverageCard course={course} state={state} />}

      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure label="Students enrolled" value={String(students.length)} icon={<Users className="h-4 w-4" />} note={`${cos.length} course outcome${cos.length === 1 ? "" : "s"}`} />
        <Figure label="Syllabus covered" value={`${coverage}%`} note={`${taught} of ${planned} lecture hours`} bar={coverage} />
        <Figure label="Average attendance" value={attendance === null ? "–" : `${attendance}%`} note={`${sessions.length} class${sessions.length === 1 ? "" : "es"} recorded`} bar={attendance ?? undefined} warn={attendance !== null && attendance < 75} />
        <Figure
          label="Next class"
          value={next ? next.date.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }) : "–"}
          note={next ? `${next.slot.startTime}–${next.slot.endTime}${next.slot.room ? ` · ${next.slot.room}` : ""}` : "Add the timetable"}
          icon={<CalendarDays className="h-4 w-4" />}
        />
      </dl>

      <dl className={`grid gap-3 sm:grid-cols-2 ${lab ? "lg:grid-cols-3" : ""}`}>
        {lab && (
          <Figure
            label="Lab syllabus covered"
            value={`${lab.planned ? Math.round((100 * lab.done) / lab.planned) : 0}%`}
            note={`${lab.done} of ${lab.planned} lab classes · ${lab.experiments} experiments, ${lab.groups} groups`}
            bar={lab.planned ? Math.round((100 * lab.done) / lab.planned) : 0}
          />
        )}
        <Figure label="Slow learners" value={String(slowCount)} note={`${consistent} consistently slow (CA, tests, assignments)`} warn={slowCount > 0} />
        <Figure label="Fast learners" value={String(fastCount)} note="from CA, tests and assignments" />
      </dl>

      <section aria-labelledby="ov-timetable" className="rounded-2xl border border-line bg-white p-5 dark:bg-dark-card">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="ov-timetable" className="text-base font-bold">
            Weekly timetable
          </h2>
          <p className="text-xs text-muted">
            {course.weeklySchedule.length} class{course.weeklySchedule.length === 1 ? "" : "es"} · {weeklyHours} contact hour{weeklyHours === 1 ? "" : "s"} a week
          </p>
        </div>
        {course.weeklySchedule.length ? <Timetable schedule={course.weeklySchedule} next={next} /> : <p className="mt-3 text-sm text-muted">No timetable yet. Add the weekly classes when editing the course.</p>}
      </section>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <section aria-labelledby="ov-progress" className="rounded-2xl border border-line bg-white p-5 dark:bg-dark-card">
          <h2 id="ov-progress" className="text-base font-bold">
            Syllabus progress by module
          </h2>
          {modules.length ? (
            <ul className="mt-4 space-y-3.5">
              {modules.map((m) => {
                const pct = m.planned ? Math.round((m.taught / m.planned) * 100) : 0;
                return (
                  <li key={m.name}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate font-medium">{m.name}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted">
                        {m.taught}/{m.planned} h
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-mist dark:bg-dark-bg" role="progressbar" aria-label={m.name} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                      <div className="h-full rounded-full bg-slate" style={{ width: `${pct}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted">Add the syllabus to see progress.</p>
          )}
        </section>

        <section aria-labelledby="ov-next" className="rounded-2xl border border-line bg-white p-5 dark:bg-dark-card">
          <h2 id="ov-next" className="text-base font-bold">
            Coming up in the lesson plan
          </h2>
          {upcoming.length ? (
            <ol className="mt-3 divide-y divide-line">
              {upcoming.map((u, i) => (
                <li key={i} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{u.title}</span>
                    <span className="text-xs text-muted">
                      Lecture {u.n} of {u.of}
                    </span>
                  </span>
                  {u.date && (
                    <span className="shrink-0 text-right text-xs text-muted">
                      {new Date(`${u.date}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}
                      <br />
                      {u.time}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-muted">{plan.length ? "Every planned lecture hour has been taught." : "Add the syllabus to plan lectures."}</p>
          )}
          <div className="mt-4 border-t border-line pt-3">
            <p className="text-xs font-semibold text-muted">Year {course.yearOfStudy} question balance (Bloom’s bands)</p>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
              {(
                [
                  ["Lower order", "LOCQ", norm.locq],
                  ["Intermediate", "IOCQ", norm.iocq],
                  ["Higher order", "HOCQ", norm.hocq],
                ] as const
              ).map(([name, code, r]) => (
                <div key={code} className="rounded-lg bg-mist/70 px-2 py-2 dark:bg-dark-bg">
                  <p className="font-heading text-sm font-bold tabular-nums">
                    {r[0]}–{r[1]}%
                  </p>
                  <p className="text-[10.5px] text-muted">
                    {name} ({code})
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function Figure({ label, value, note, icon, bar, warn }: { label: string; value: string; note: string; icon?: React.ReactNode; bar?: number; warn?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-white px-4 py-3.5 dark:bg-dark-card">
      <dt className="flex items-center justify-between text-xs font-semibold text-muted">
        {label}
        {icon && <span className="text-clay dark:text-sand">{icon}</span>}
      </dt>
      <dd className="mt-1 font-heading text-2xl font-bold tabular-nums tracking-[-0.01em]">{value}</dd>
      <dd className="text-xs text-muted">{note}</dd>
      {bar !== undefined && (
        <dd className="mt-2 h-1.5 overflow-hidden rounded-full bg-mist dark:bg-dark-bg" aria-hidden="true">
          <div className={`h-full rounded-full ${warn ? "bg-clay" : "bg-slate"}`} style={{ width: `${Math.max(0, Math.min(100, bar))}%` }} />
        </dd>
      )}
    </div>
  );
}

/** Days across, hours down; each class a block spanning its hours, with its room. */
function Timetable({ schedule, next }: { schedule: ScheduleSlot[]; next: { date: Date; slot: ScheduleSlot } | null }) {
  const days = DAYS.filter((d, i) => i < 5 || schedule.some((s) => s.day === d));
  const start = Math.floor(Math.min(...schedule.map((s) => mins(s.startTime))) / 60) * 60;
  const end = Math.ceil(Math.max(...schedule.map((s) => mins(s.endTime))) / 60) * 60;
  const rows = Math.max(1, (end - start) / 60);
  const ROW = 56;
  const today = new Date().getDay();
  return (
    <div className="mt-4 overflow-x-auto">
      <div className="grid min-w-[560px]" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` }} role="table" aria-label="Weekly timetable">
        <div role="row" className="contents">
          <div role="columnheader" />
          {days.map((d) => (
            <div key={d} role="columnheader" className={`pb-2 text-center text-xs font-bold ${JS_DAY[d] === today ? "text-slate dark:text-sand" : "text-muted"}`}>
              {d}
              {JS_DAY[d] === today && <span className="ml-1 rounded-full bg-sand/60 px-1.5 py-0.5 text-[9px] font-bold text-cocoa">Today</span>}
            </div>
          ))}
        </div>
        <div className="relative" style={{ height: rows * ROW }}>
          {Array.from({ length: rows }, (_, i) => (
            <span key={i} className="absolute right-2 -translate-y-1/2 text-[10px] tabular-nums text-muted" style={{ top: i * ROW }}>
              {label12(start + i * 60)}
            </span>
          ))}
        </div>
        {days.map((d) => (
          <div key={d} role="cell" aria-label={DAY_NAME[d]} className={`relative border-l border-line ${JS_DAY[d] === today ? "bg-sand/10" : ""}`} style={{ height: rows * ROW }}>
            {Array.from({ length: rows }, (_, i) => (
              <span key={i} aria-hidden="true" className="absolute inset-x-0 border-t border-dashed border-line/70" style={{ top: i * ROW }} />
            ))}
            {schedule
              .filter((s) => s.day === d)
              .map((s, i) => {
                const top = ((mins(s.startTime) - start) / 60) * ROW;
                const h = Math.max(ROW * 0.75, ((mins(s.endTime) - mins(s.startTime)) / 60) * ROW);
                const isNext = next?.slot === s;
                return (
                  <div
                    key={i}
                    className={`absolute inset-x-1 overflow-hidden rounded-lg border px-2 py-1.5 text-[11px] leading-tight ${isNext ? "border-cocoa bg-cocoa text-linen dark:border-sand dark:bg-sand dark:text-cocoa" : "border-sand bg-sand/25 text-ink dark:bg-sand/15 dark:text-dark-text"}`}
                    style={{ top: top + 2, height: h - 4 }}
                    aria-label={`${DAY_NAME[d]} ${s.startTime} to ${s.endTime}${s.room ? `, room ${s.room}` : ""}${isNext ? ", next class" : ""}`}
                  >
                    <p className="flex items-center gap-1 font-bold tabular-nums">
                      <Clock className="h-3 w-3 shrink-0" /> {s.startTime}–{s.endTime}
                    </p>
                    {s.room && (
                      <p className="mt-0.5 flex items-center gap-1 font-semibold">
                        <MapPin className="h-3 w-3 shrink-0" /> {s.room}
                      </p>
                    )}
                    {isNext && <p className="mt-0.5 text-[9.5px] font-bold uppercase tracking-wide opacity-90">Next class</p>}
                  </div>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The shaded class-average curve on the Dashboard; zones and support notes are under Performance tracking. */
function AverageCard({ course, state }: { course: Course; state: WorkspaceState }) {
  const cuts = cutsFor(course);
  const data = useMemo(() => classAverages(studentSummaries(state, course), cuts), [state, course, cuts.veryLow, cuts.low, cuts.high]); // eslint-disable-line react-hooks/exhaustive-deps
  if (data.values.length === 0) return null;
  return (
    <section aria-label="Class average marks" className="rounded-xl border border-line p-4">
      <h2 className="text-sm font-bold">Class average marks</h2>
      <p className="mb-2 text-xs text-muted">CA, tests and assignments together. Zones and support notes are under Performance tracking.</p>
      <ClassAverageChart data={data} />
    </section>
  );
}
