"use client";

/**
 * Laboratory lesson plan: the lab syllabus's experiments, with the lab classes of each group.
 * Expected dates follow each group's weekly lab day from the semester start; actual dates come from
 * Lab Attendance, where each class records the experiments done.
 */
import { CalendarCheck2, CalendarClock, Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { courseLabGroups } from "@/lib/lab-groups";
import { groupLabPlan, groupSlot, labProgress, labTopics } from "@/lib/lab-syllabus";
import type { TopicPlan } from "@/lib/lesson-plan";
import type { Course, StudentGroup, WorkspaceState } from "@/lib/store";
import { preparedBy, printReport } from "@/components/reports/print";
import { NameMissingNote } from "@/components/reports/NameMissingNote";
import { STATUS, fmtDay } from "./LessonPlanPanel";

const cell = "px-3 py-2 align-top";
const ALL = "all";

export function LabLessonPlan({ course, state }: { course: Course; state: WorkspaceState }) {
  const [view, setView] = useState(ALL);
  const start = state.semesters.find((s) => s.id === course.semesterId)?.commencementDate ?? "";
  const experiments = useMemo(() => labTopics(state, course.id), [state, course.id]);
  const groups = useMemo(() => courseLabGroups(state, course.id), [state, course.id]);
  const courseSessions = useMemo(() => state.attendanceSessions.filter((s) => s.courseId === course.id && s.labGroupLabel), [state.attendanceSessions, course.id]);
  const plans = useMemo(() => groups.map((g) => ({ group: g, plan: groupLabPlan(g, experiments, courseSessions, start) })), [groups, experiments, courseSessions, start]);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const today = new Date().toLocaleDateString("en-CA");
  const progress = labProgress(plans.map((p) => p.plan));
  const chosen = plans.find((p) => p.group.id === view);
  const withoutSlot = groups.filter((g) => groupSlot(g).length === 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">Laboratory Lesson Plan</h1>
          <p className="mt-1 max-w-2xl text-xs text-muted">
            One row for every lab class of an experiment. Each group has its own plan: expected dates follow the group&apos;s weekly lab day from the semester start (
            {start ? fmtDay(start) : "not set"}), one class a week in syllabus order. Actual dates fill in from Lab Attendance: when you add a lab class there, choose the experiments done.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {groups.length > 0 && (
            <select aria-label="Lab group" value={view} onChange={(e) => setView(e.target.value)} className="rounded-lg border border-line bg-white px-3 py-2 text-xs font-bold dark:bg-dark-card">
              <option value={ALL}>All groups</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                  {g.labDay ? ` · ${g.labDay} ${g.labTime ?? ""}` : ""}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => printReport("lab-plan-report", { preparedBy: preparedBy(state.profile) })}
            disabled={!experiments.length || !groups.length}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            <Printer className="h-4 w-4" /> Print / PDF
          </button>
        </div>
      </div>
      {experiments.length > 0 && <NameMissingNote profile={state.profile} />}

      {experiments.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-muted">
          <b className="block text-sm text-ink dark:text-dark-text">No lab experiments yet.</b>
          Add the laboratory syllabus first (Syllabus → Laboratory syllabus); its experiments become this plan.
        </p>
      ) : groups.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-muted">
          <b className="block text-sm text-ink dark:text-dark-text">No lab groups yet.</b>
          Divide the students into lab groups in Attendance → Settings. Each group gets its own plan, with the day and time you set there.
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Experiments", experiments.length],
              ["Lab groups", groups.length],
              ["Lab classes planned", progress.planned],
              ["Lab classes held", `${progress.done} of ${progress.planned}`],
            ].map(([k, v]) => (
              <div key={String(k)} className="rounded-xl border border-line bg-white px-4 py-3 dark:bg-dark-card">
                <dt className="text-[11px] font-semibold text-muted">{k}</dt>
                <dd className="mt-0.5 font-heading text-xl font-bold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          {withoutSlot.length > 0 && (
            <p className="rounded-lg bg-butter-tint p-3 text-xs">
              {withoutSlot.map((g) => g.name).join(", ")} {withoutSlot.length === 1 ? "has" : "have"} no valid lab day and time, so no expected dates. Set a day such as Fri and a time such as 14:00 in Attendance → Settings.
            </p>
          )}
          <div id="lab-plan-report" data-report-title={`Laboratory lesson plan · ${course.code} ${course.name}${chosen ? ` · ${chosen.group.name}` : ""}`} className="overflow-x-auto rounded-xl border border-line">
            {chosen ? <GroupTable group={chosen.group} plan={chosen.plan} cos={cos} today={today} /> : <AllGroupsTable plans={plans} cos={cos} today={today} />}
          </div>
        </>
      )}
    </div>
  );
}

type Plans = { group: StudentGroup; plan: TopicPlan[] }[];
type Cos = WorkspaceState["courseOutcomes"];

function CoChips({ ids, cos }: { ids: string[]; cos: Cos }) {
  const mine = cos.filter((c) => ids.includes(c.id));
  if (!mine.length) return <span className="text-muted">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {mine.map((co) => (
        <span key={co.id} className="rounded-md bg-lavender-tint px-1.5 py-0.5 text-[10px] font-bold text-ink">
          {co.code}
        </span>
      ))}
    </div>
  );
}

/** Every experiment against every group: when each group did it, or when it is due. */
function AllGroupsTable({ plans, cos, today }: { plans: Plans; cos: Cos; today: string }) {
  const experiments = plans[0]?.plan ?? [];
  return (
    <table className="w-full border-collapse text-left text-xs">
      <thead className="bg-mist text-[11px] font-semibold text-muted dark:bg-dark-bg">
        <tr>
          <th className={`${cell} w-[28%]`}>Experiment</th>
          <th className={cell}>COs</th>
          {plans.map(({ group }) => (
            <th key={group.id} className={cell}>
              {group.name}
              <span className="block text-[10px] font-normal">{group.labDay ? `${group.labDay} ${group.labTime ?? ""}` : "no day set"}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {experiments.map((e, i) => (
          <tr key={e.topic.id} className={`print-keep border-t border-line ${i % 2 ? "bg-mist/25 dark:bg-dark-bg/40" : "bg-white dark:bg-dark-card"}`}>
            <td className={cell}>
              <p className="font-bold text-ink dark:text-dark-text">{e.topic.title}</p>
              <p className="mt-0.5 text-[11px] text-muted">
                {e.topic.moduleName} · {Math.max(1, e.topic.lectureHours)} {Math.max(1, e.topic.lectureHours) === 1 ? "class" : "classes"}
              </p>
            </td>
            <td className={cell}>
              <CoChips ids={e.topic.coIds} cos={cos} />
            </td>
            {plans.map(({ group, plan }) => {
              const p = plan.find((x) => x.topic.id === e.topic.id)!;
              const hours = Math.max(1, p.topic.lectureHours);
              const last = p.rows.filter((r) => r.actual).pop()?.actual;
              const next = p.rows.find((r) => !r.actual && r.planned)?.planned;
              const complete = p.taughtHours >= hours;
              return (
                <td key={group.id} className={`${cell} whitespace-nowrap`}>
                  {complete && last ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-deep-sage">
                      <CalendarCheck2 className="h-3 w-3" /> {fmtDay(last.date)}
                    </span>
                  ) : (
                    <span className="block">
                      {p.taughtHours > 0 && (
                        <span className="block font-semibold text-ink dark:text-dark-text">
                          {p.taughtHours} of {hours} done
                        </span>
                      )}
                      {next ? (
                        <span className={next.date < today ? "text-clay" : "text-muted"}>
                          {next.date < today ? "Pending since " : "Expected "}
                          {fmtDay(next.date)}
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </span>
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One group's plan: a row for each lab class of each experiment. */
function GroupTable({ group, plan, cos, today }: { group: StudentGroup; plan: TopicPlan[]; cos: Cos; today: string }) {
  return (
    <table className="w-full border-collapse text-left text-xs">
      <thead className="bg-mist text-[11px] font-semibold text-muted dark:bg-dark-bg">
        <tr>
          <th className={`${cell} w-[30%]`}>Experiment</th>
          <th className={cell}>Lab class</th>
          <th className={cell}>Expected</th>
          <th className={cell}>Actual (from Lab Attendance)</th>
          <th className={cell}>COs</th>
        </tr>
      </thead>
      {plan.map((p, gi) => {
        const st = STATUS[p.status];
        return (
          <tbody key={p.topic.id} className={`print-keep border-t border-line ${gi % 2 ? "bg-mist/25 dark:bg-dark-bg/40" : "bg-white dark:bg-dark-card"}`} aria-label={p.topic.title}>
            {p.rows.map((r, ri) => {
              const overdue = r.kind === "planned" && !r.actual && r.planned && r.planned.date < today;
              return (
                <tr key={ri} className={r.kind === "extended" ? "bg-peach-tint/40" : ""}>
                  {ri === 0 && (
                    <td rowSpan={p.rows.length} className={`${cell} border-r border-line`}>
                      <p className="font-bold text-ink dark:text-dark-text">{p.topic.title}</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {p.topic.moduleName} · {Math.max(1, p.topic.lectureHours)} {Math.max(1, p.topic.lectureHours) === 1 ? "class" : "classes"}
                      </p>
                      <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${st.cls}`}>
                        {st.label}
                        {p.taughtHours ? ` · ${p.taughtHours} held` : ""}
                      </span>
                    </td>
                  )}
                  <td className={`${cell} whitespace-nowrap`}>
                    {r.kind === "extended" ? (
                      <span className="rounded-md bg-peach-tint px-1.5 py-0.5 text-[10px] font-bold">Repeat / extra {r.n - r.of}</span>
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
                    ) : (
                      <span className={overdue ? "text-clay" : "text-muted"}>{overdue ? "Pending" : "—"}</span>
                    )}
                  </td>
                  {ri === 0 && (
                    <td rowSpan={p.rows.length} className={cell}>
                      <CoChips ids={p.topic.coIds} cos={cos} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        );
      })}
      <caption className="sr-only">Lab plan of {group.name}</caption>
    </table>
  );
}
