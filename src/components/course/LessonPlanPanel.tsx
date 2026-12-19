"use client";

/**
 * Lesson plan (3.11): every topic repeated once per lecture hour, each hour with its expected date
 * from the timetable and its actual date from Attendance. Extra hours on a topic appear as
 * "Extended / remedial" rows.
 */
import { BookOpen, CalendarCheck2, CalendarClock, FlaskConical, Printer, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { LabLessonPlan } from "./LabLessonPlan";
import { CalendarPlanPanel } from "./CalendarPlanPanel";
import { theoryTopics } from "@/lib/lab-syllabus";
import { coveredDates, generateLessonPlanDates, lessonPlan, type TopicPlan } from "@/lib/lesson-plan";
import { materialCountByTopic } from "@/lib/materials";
import { type Course, type WorkspaceState } from "@/lib/store";
import { preparedBy, printReport } from "@/components/reports/print";
import { NameMissingNote } from "@/components/reports/NameMissingNote";
import { primaryBtn, secondaryBtn } from "./ui";

export const fmtDay = (iso?: string) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }) : "";

export const STATUS: Record<TopicPlan["status"], { label: string; cls: string }> = {
  "not started": { label: "Not started", cls: "bg-mist text-muted dark:bg-dark-bg" },
  "in progress": { label: "In progress", cls: "bg-butter-tint text-ink" },
  completed: { label: "Completed", cls: "bg-sage-tint text-deep-sage" },
  extended: { label: "Extended", cls: "bg-peach-tint text-ink" },
};

/** Lesson plans of a course: Theory (lectures) and Laboratory (the lab classes of each group). */
export function LessonPlanPanel({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void }) {
  const [kind, setKind] = useState<"theory" | "lab">("theory");
  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Lesson plan" className="flex w-fit rounded-xl bg-mist p-1 text-xs font-bold dark:bg-dark-bg">
        {([["theory", "Theory lesson plan", BookOpen], ["lab", "Laboratory lesson plan", FlaskConical]] as const).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={kind === id}
            onClick={() => setKind(id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${kind === id ? "bg-white text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text" : "text-muted"}`}
          >
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
      </div>
      {kind === "lab" ? <LabLessonPlan course={course} state={state} /> : <TheoryLessonPlan course={course} state={state} onUpdateState={onUpdateState} />}
    </div>
  );
}

function TheoryLessonPlan({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void }) {
  const semester = state.semesters.find((s) => s.id === course.semesterId);
  const start = semester?.commencementDate ?? "";
  const materialCounts = materialCountByTopic(state, course.id);
  const courseTopics = useMemo(() => theoryTopics(state, course.id), [state, course.id]);
  const sessions = useMemo(() => state.attendanceSessions.filter((s) => s.courseId === course.id && !s.labGroupLabel), [state.attendanceSessions, course.id]);
  const plan = useMemo(() => lessonPlan(courseTopics, sessions, course.weeklySchedule, start), [courseTopics, sessions, course.weeklySchedule, start]);
  const courseCos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const today = new Date().toLocaleDateString("en-CA");

  const totals = plan.reduce(
    (a, p) => ({
      planned: a.planned + Math.max(1, p.topic.lectureHours),
      taught: a.taught + Math.min(p.taughtHours, Math.max(1, p.topic.lectureHours)),
      extended: a.extended + Math.max(0, p.taughtHours - Math.max(1, p.topic.lectureHours)),
      done: a.done + (p.status === "completed" || p.status === "extended" ? 1 : 0),
    }),
    { planned: 0, taught: 0, extended: 0, done: 0 }
  );

  function saveExpectedDates() {
    const updated = new Map(coveredDates(generateLessonPlanDates(courseTopics, course.weeklySchedule, start || today), sessions, course.weeklySchedule).map((t) => [t.id, t]));
    onUpdateState({ ...state, topics: state.topics.map((t) => updated.get(t.id) ?? t) });
  }

  function patchTopic(id: string, patch: Partial<(typeof courseTopics)[number]>) {
    onUpdateState({ ...state, topics: state.topics.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  }

  const cell = "px-3 py-2 align-top";
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">Lesson Plan</h1>
          <p className="mt-1 max-w-2xl text-xs text-muted">
            One row for every lecture hour. Expected dates follow your weekly timetable from the semester start ({start ? fmtDay(start) : "not set"}). Actual dates fill in
            from Attendance: when you add a class there, choose the topics you taught.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={saveExpectedDates} disabled={!courseTopics.length || !course.weeklySchedule.length} className={secondaryBtn}>
            <RefreshCw className="h-4 w-4" /> Update dates
          </button>
          <button type="button" onClick={() => printReport("lesson-plan-report", { preparedBy: preparedBy(state.profile) })} disabled={!courseTopics.length} className={primaryBtn}>
            <Printer className="h-4 w-4" /> Print / PDF
          </button>
        </div>
      </div>
      {courseTopics.length > 0 && <NameMissingNote profile={state.profile} />}
      <CalendarPlanPanel course={course} state={state} onUpdateState={onUpdateState} />

      {courseTopics.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Lecture hours planned", totals.planned],
            ["Hours taught", `${totals.taught} of ${totals.planned}`],
            ["Topics completed", `${totals.done} of ${plan.length}`],
            ["Extended / remedial hours", totals.extended],
          ].map(([k, v]) => (
            <div key={String(k)} className="rounded-xl border border-line bg-white px-4 py-3 dark:bg-dark-card">
              <dt className="text-[11px] font-semibold text-muted">{k}</dt>
              <dd className="mt-0.5 font-heading text-xl font-bold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {!course.weeklySchedule.length && courseTopics.length > 0 && (
        <p className="rounded-lg bg-butter-tint p-3 text-xs">Add the weekly timetable (Overview → Edit course) to get expected dates.</p>
      )}

      <div id="lesson-plan-report" data-report-title={`Lesson plan · ${course.code} ${course.name}`} className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="bg-mist text-[11px] font-semibold text-muted dark:bg-dark-bg">
            <tr>
              <th className={`${cell} w-[30%]`}>Topic</th>
              <th className={cell}>Study material</th>
              <th className={cell}>Lecture</th>
              <th className={cell}>Expected</th>
              <th className={cell}>Actual (from Attendance)</th>
              <th className={cell}>COs</th>
              <th className={cell}>Assessment given</th>
            </tr>
          </thead>
          {plan.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted">
                  Add or upload your Syllabus first to generate the Lesson Plan.
                </td>
              </tr>
            </tbody>
          ) : (
            plan.map((p, gi) => {
              const t = p.topic;
              const st = STATUS[p.status];
              const cos = courseCos.filter((c) => t.coIds.includes(c.id));
              const span = p.rows.length;
              return (
                <tbody key={t.id} className={`print-keep border-t border-line ${gi % 2 ? "bg-mist/25 dark:bg-dark-bg/40" : "bg-white dark:bg-dark-card"}`} aria-label={t.title}>
                  {p.rows.map((r, ri) => {
                    const overdue = r.kind === "planned" && !r.actual && r.planned && r.planned.date < today;
                    return (
                      <tr key={ri} className={r.kind === "extended" ? "bg-peach-tint/40" : ""}>
                        {ri === 0 && (
                          <td rowSpan={span} className={`${cell} border-r border-line`}>
                            <p className="font-bold text-ink dark:text-dark-text">{t.title}</p>
                            <p className="mt-0.5 text-[11px] text-muted">
                              {t.moduleName} · {Math.max(1, t.lectureHours)} h
                            </p>
                            <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>
                              {st.label}
                              {p.taughtHours ? ` · ${p.taughtHours} h taught` : ""}
                            </span>
                          </td>
                        )}
                        {ri === 0 && (
                          <td rowSpan={span} className={`${cell} border-r border-line whitespace-nowrap align-top`} data-testid={`material-${t.id}`}>
                            {materialCounts[t.id] ? (
                              <span className="font-semibold text-deep-sage">Available<span className="block text-[10px] font-normal text-muted">{materialCounts[t.id]} item{materialCounts[t.id] === 1 ? "" : "s"}</span></span>
                            ) : (
                              <span className="text-muted">Not available</span>
                            )}
                          </td>
                        )}
                        <td className={`${cell} whitespace-nowrap`}>
                          {r.kind === "extended" ? (
                            <span className="rounded-md bg-peach-tint px-1.5 py-0.5 text-[10px] font-bold">Extended / remedial {r.n - r.of}</span>
                          ) : (
                            <span className="text-muted">
                              {r.n} of {r.of}
                            </span>
                          )}
                        </td>
                        <td className={`${cell} whitespace-nowrap`}>
                          {r.planned ? (
                            <span className="inline-flex items-center gap-1">
                              <CalendarClock className="h-3 w-3 text-muted" /> {fmtDay(r.planned.date)} · {r.planned.time}
                              {r.planned.room ? <span className="text-muted"> · {r.planned.room}</span> : null}
                            </span>
                          ) : (
                            <span className="text-muted">{r.kind === "extended" ? "beyond the plan" : "—"}</span>
                          )}
                        </td>
                        <td className={`${cell} whitespace-nowrap`}>
                          {r.actual ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-deep-sage">
                              <CalendarCheck2 className="h-3 w-3" /> {fmtDay(r.actual.date)} · {r.actual.time}
                            </span>
                          ) : ri === 0 && p.taughtHours === 0 ? (
                            <label className="inline-flex items-center gap-1 text-muted">
                              <span className="sr-only">Actual date covered for {t.title}</span>
                              <input
                                type="date"
                                value={t.actualDate ?? ""}
                                onChange={(e) => patchTopic(t.id, { actualDate: e.target.value })}
                                className="rounded-md border border-line bg-white px-1.5 py-0.5 text-[11px] dark:bg-dark-bg"
                                title="Enter by hand, or choose the topic when adding the class in Attendance"
                              />
                            </label>
                          ) : (
                            <span className={overdue ? "text-clay" : "text-muted"}>{overdue ? "Pending" : "—"}</span>
                          )}
                        </td>
                        {ri === 0 && (
                          <td rowSpan={span} className={cell}>
                            <div className="flex flex-wrap gap-1">
                              {cos.length ? (
                                cos.map((co) => (
                                  <span key={co.id} className="rounded-md bg-lavender-tint px-1.5 py-0.5 text-[10px] font-bold text-ink">
                                    {co.code}
                                  </span>
                                ))
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </div>
                          </td>
                        )}
                        {ri === 0 && (
                          <td rowSpan={span} className={cell}>
                            <button
                              type="button"
                              onClick={() => patchTopic(t.id, { assessmentGiven: !t.assessmentGiven })}
                              aria-pressed={Boolean(t.assessmentGiven)}
                              aria-label={`Assessment given for ${t.title}`}
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${t.assessmentGiven ? "bg-sage-tint text-deep-sage" : "bg-mist text-muted dark:bg-dark-bg"}`}
                            >
                              {t.assessmentGiven ? "Yes" : "No"}
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              );
            })
          )}
        </table>
      </div>
    </div>
  );
}
