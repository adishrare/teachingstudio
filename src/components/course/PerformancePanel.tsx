"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Download, Printer } from "lucide-react";
import { BLOOM_LEVELS, type BloomLevel } from "@/lib/assessment-framework";
import { getSettings, toCsv } from "@/lib/rubrics";
import {
  ATTENDANCE_THRESHOLD,
  cutsFor,
  PROFILE_TEXT,
  answers as allAnswers,
  classMarksRows,
  classView,
  coTrends,
  possibleGuessing,
  profileFor,
  skillRatings,
  teachingView,
  type Profile,
  type StudentSummary,
} from "@/lib/performance";
import type { Course, WorkspaceState } from "@/lib/store";
import { BarList, DistributionChart, ProfileScatter, TrendChart, heatStyle } from "@/components/charts";
import { useDepartmentSettings } from "@/lib/department-settings";
import { ClassAveragePanel } from "./ClassAveragePanel";
import { downloadText, inputCls, primaryBtn, secondaryBtn, sectionTitle, thCls } from "./ui";
import { PerformanceReport } from "@/components/reports/PerformanceReport";
import { preparedBy, printReport } from "@/components/reports/print";
import { MasteryResults } from "./MasteryResults";
import { AssessmentQuality } from "./AssessmentQuality";
import { NameMissingNote } from "@/components/reports/NameMissingNote";

type Props = { course: Course; state: WorkspaceState; onUpdateState?: (next: WorkspaceState) => void };
type Tab = "class" | "student" | "teaching" | "mastery" | "quality";

export function PerformancePanel({ course, state, onUpdateState }: Props) {
  const [tab, setTab] = useState<Tab>("class");
  const [studentId, setStudentId] = useState<string>("");
  const [questionWise, setQuestionWise] = useState(false);
  const view = useMemo(() => classView(state, course), [state, course]);
  const ans = useMemo(() => allAnswers(state, course.id), [state, course.id]);
  const settings = getSettings(state, course);
  // The printable report exists only while printing: it is copied into the print page at once.
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    if (!printing) return;
    printReport("performance-report", { preparedBy: preparedBy(state.profile) });
    setPrinting(false);
  }, [printing]);

  function exportMarks() {
    downloadText(`${course.code}-class-marks.csv`, toCsv(classMarksRows(state, course, questionWise)));
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-extrabold">Performance tracking</h1>
          <p className="mt-1 text-sm text-muted">
            {view.students.length} students. Figures follow the attainment rule: a student attains a CO at {settings.thresholdPct}%.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={questionWise} onChange={(e) => setQuestionWise(e.target.checked)} className="h-4 w-4 accent-[var(--color-clay)]" />
            Question-wise marks
          </label>
          <button type="button" className={secondaryBtn} onClick={exportMarks}>
            <Download className="h-4 w-4" /> Class marks for Excel
          </button>
          <button type="button" className={primaryBtn} onClick={() => setPrinting(true)}>
            <Printer className="h-4 w-4" /> Print class report
          </button>
        </div>
      </header>
      <NameMissingNote profile={state.profile} />
      {printing && <PerformanceReport id="performance-report" course={course} state={state} />}

      <div role="tablist" aria-label="Views" className="inline-flex rounded-lg border border-line p-0.5 print:hidden">
        {(
          [
            ["class", "The class"],
            ["student", "One student"],
            ["teaching", "My teaching"],
            ["mastery", "Mastery check"],
            ["quality", "Assessment quality"],
          ] as [Tab, string][]
        ).map(([k, l]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`rounded-md px-4 py-1.5 text-sm font-semibold ${tab === k ? "bg-slate text-white" : "text-muted hover:text-ink"}`}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === "class" && <ClassTab course={course} state={state} view={view} ans={ans} onUpdateState={onUpdateState} onPick={(id) => (setStudentId(id), setTab("student"))} />}
      {tab === "student" && <StudentTab course={course} state={state} view={view} ans={ans} studentId={studentId || view.students[0]?.student.id || ""} onPick={setStudentId} />}
      {tab === "teaching" && <TeachingTab course={course} state={state} view={view} />}
      {tab === "mastery" && <MasteryResults courseId={course.id} courseCode={course.code} />}
      {tab === "quality" && <AssessmentQuality course={course} state={state} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
function ClassTab({
  course,
  state,
  view,
  ans,
  onPick,
  onUpdateState,
}: {
  course: Course;
  state: WorkspaceState;
  view: ReturnType<typeof classView>;
  ans: ReturnType<typeof allAnswers>;
  onPick: (id: string) => void;
  onUpdateState?: (next: WorkspaceState) => void;
}) {
  const speedVisible = useDepartmentSettings().speedProfilesVisible;
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const [sortCo, setSortCo] = useState<string | null>(null);
  const settings = getSettings(state, course);
  const cuts = cutsFor(course);
  const heat = sortCo ? [...view.heat].sort((a, b) => (a.byCo[sortCo] ?? -1) - (b.byCo[sortCo] ?? -1)) : view.heat;
  const profiles = view.students.map((s) => ({ s, p: profileFor(ans, s.student.id) }));
  const counts = (["FC", "FW", "CC", "CW"] as Profile[]).map((k) => ({ k, list: profiles.filter((x) => x.p.profile === k) }));
  const guessing = possibleGuessing(ans);
  const trends = coTrends(state, course, ans);
  const ratings = skillRatings(ans);

  return (
    <div className="space-y-10">
      <ClassAveragePanel course={course} state={state} onUpdateState={onUpdateState} />
      <section aria-labelledby="pt-lists" className="space-y-3">
        <h2 id="pt-lists" className={sectionTitle}>
          Who needs attention
        </h2>
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(view.lists).map(([name, list]) => (
            <details key={name} className="rounded-lg border border-line px-3 py-2">
              <summary className="flex cursor-pointer list-none items-baseline justify-between gap-2">
                <dt className="text-sm text-muted">{name}</dt>
                <dd className="text-lg font-bold tabular-nums">{list.length}</dd>
              </summary>
              {list.length > 0 && (
                <ul className="mt-2 space-y-0.5 text-sm">
                  {list.map((s) => (
                    <li key={s.id}>
                      <button type="button" className="text-left hover:underline" onClick={() => onPick(s.id)}>
                        {s.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </details>
          ))}
        </dl>
        <p className="text-xs text-muted">
          Slow below {cuts.low}% and fast from {cuts.high}%, on the last 5 CA sessions (at least 3), the last 3 tests (at least 2) and the last 3 assignments (at least 2). At risk: slow and below {ATTENDANCE_THRESHOLD}% attendance.
        </p>
      </section>

      <section aria-labelledby="pt-dist" className="space-y-3">
        <h2 id="pt-dist" className={sectionTitle}>
          Marks distribution
        </h2>
        <p className="text-xs text-muted">
          Columns are the actual marks. The dashed line is the bell curve (Gaussian) a class with the same mean and SD would follow; the solid line is the shape your class actually has. Where they differ, the sentence says how.
        </p>
        <div className="grid gap-6 md:grid-cols-2">
          {view.components.map((c) => (
            <div key={c.key}>
              <p className="text-sm font-semibold">{c.label}</p>
              {c.dist ? (
                <>
                  <p className="text-xs text-muted">
                    Mean {c.dist.mean}%, SD {c.dist.sd}, variance {c.dist.variance}; quartiles {c.dist.p25}, {c.dist.p50}, {c.dist.p75}; {c.dist.n} students
                  </p>
                  <p className={`mt-1 text-sm ${c.dist.shape.kind === "bell curve" ? "font-semibold" : ""}`}>{c.dist.shape.sentence}</p>
                  <DistributionChart
                    bins={c.dist.bins}
                    values={c.dist.values}
                    mean={c.dist.mean}
                    sd={c.dist.sd}
                    label={`${c.label}: marks distribution with the bell curve for mean ${c.dist.mean}% and SD ${c.dist.sd}. ${c.dist.shape.sentence}`}
                  />
                </>
              ) : (
                <p className="text-sm text-muted">No scores yet.</p>
              )}
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="pt-co" className="space-y-3">
          <h2 id="pt-co" className={sectionTitle}>
            CO attainment so far
          </h2>
          <p className="text-xs text-muted">Share of students reaching {settings.thresholdPct}%, highest first; level in brackets.</p>
          <BarList
            label="CO attainment"
            rows={view.coLevels.map((b) => ({ key: b.key, label: b.label, value: b.sharePct, tooltip: `${b.attained} of ${b.students} students, level ${b.level}` }))}
            extra={(k) => <span className="ml-1 text-xs text-muted">(L{view.coLevels.find((b) => b.key === k)?.level})</span>}
          />
        </section>
        <section aria-labelledby="pt-bl" className="space-y-3">
          <h2 id="pt-bl" className={sectionTitle}>
            Bloom&apos;s levels
          </h2>
          <p className="text-xs text-muted">The same rule, by Bloom&apos;s level of the questions.</p>
          <BarList
            label="Bloom's level attainment"
            rows={view.bloomLevels.map((b) => ({ key: b.key, label: b.label, value: b.sharePct, tooltip: `${b.attained} of ${b.students} students, level ${b.level}` }))}
            extra={(k) => <span className="ml-1 text-xs text-muted">(L{view.bloomLevels.find((b) => b.key === k)?.level})</span>}
          />
        </section>
      </div>

      <section aria-labelledby="pt-heat" className="space-y-3">
        <h2 id="pt-heat" className={sectionTitle}>
          Students by CO
        </h2>
        <p className="text-xs text-muted">Each student&apos;s marks on a CO&apos;s questions so far, in percent; the stronger the colour, the higher. Click a CO to sort weakest first.</p>
        {cos.length === 0 || heat.length === 0 ? (
          <p className="text-sm text-muted">No data yet.</p>
        ) : (
          <div className="max-h-[30rem] overflow-auto">
            <div className="overflow-x-auto"><table className="text-sm">
              <thead className="sticky top-0 bg-white dark:bg-dark-card">
                <tr>
                  <th className={thCls}>Student</th>
                  {cos.map((c) => (
                    <th key={c.id} className="px-1 py-2 text-center text-xs font-semibold text-muted">
                      <button type="button" onClick={() => setSortCo(sortCo === c.id ? null : c.id)} aria-pressed={sortCo === c.id} className="underline-offset-2 hover:underline">
                        {c.code}
                        {sortCo === c.id ? " ↑" : ""}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {heat.map((row) => (
                  <tr key={row.student.id}>
                    <td className="py-0.5 pr-3">
                      <button type="button" className="text-left hover:underline" onClick={() => onPick(row.student.id)}>
                        {row.student.name}
                      </button>
                    </td>
                    {cos.map((c) => (
                      <td key={c.id} className="p-0.5">
                        <span
                          className="flex h-7 w-14 items-center justify-center rounded text-xs tabular-nums"
                          style={heatStyle(row.byCo[c.id])}
                          title={`${row.student.name}, ${c.code}: ${row.byCo[c.id] ?? "no marks"}${row.byCo[c.id] !== undefined ? "%" : ""}`}
                        >
                          {row.byCo[c.id] === undefined ? <span className="text-muted">–</span> : Math.round(row.byCo[c.id]!)}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        )}
      </section>

      <section aria-labelledby="pt-comp" className="space-y-3">
        <h2 id="pt-comp" className={sectionTitle}>
          Where the class drops
        </h2>
        <p className="text-xs text-muted">Class mean on each CO in each kind of assessment.</p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full max-w-2xl text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className={thCls}>CO</th>
              <th className={thCls}>Continuous assessment</th>
              <th className={thCls}>Tests</th>
              <th className={thCls}>Assignments</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {view.componentByCo.map((r) => (
              <tr key={r.coId}>
                <td className="py-2 pr-3 font-bold">{r.code}</td>
                {[r.ca, r.tests, r.assignments].map((v, i) => (
                  <td key={i} className="py-2 pr-3">
                    {v === null ? (
                      <span className="text-muted">–</span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-20 rounded-full bg-mist">
                          <span className="block h-2 rounded-full bg-slate" style={{ width: `${Math.max(2, v)}%` }} />
                        </span>
                        <span className="tabular-nums">{v}%</span>
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      {speedVisible && <section aria-labelledby="pt-rt" className="space-y-3">
        <h2 id="pt-rt" className={sectionTitle}>
          Speed and accuracy in class
        </h2>
        <p className="max-w-[75ch] text-xs text-muted">
          From live CA answers. Speed is compared on the same question (negative is quicker than the class); accuracy is smoothed when a
          student has few answers. A learning profile needs 10 answers from 3 sessions. It describes how a student answers, not who they are.
        </p>
        <div className="grid gap-6 lg:grid-cols-[1fr_16rem]">
          {profiles.some((x) => x.p.profile) ? (
            <ProfileScatter
              label="Students by relative speed and accuracy"
              thresholdPct={settings.thresholdPct}
              dots={profiles
                .filter((x) => x.p.profile && x.p.speed !== null && x.p.accuracyPct !== null)
                .map((x) => ({
                  id: x.s.student.id,
                  name: x.s.student.name,
                  speed: x.p.speed!,
                  accuracy: x.p.accuracyPct!,
                  profile: `${PROFILE_TEXT[x.p.profile!].name} (${x.p.note.toLowerCase()}, ${x.p.answers} answers)`,
                }))}
            />
          ) : (
            <p className="text-sm text-muted">Profiles appear once students have answered at least 10 questions over 3 sessions.</p>
          )}
          <div className="space-y-2">
            {counts.map(({ k, list }) => (
              <details key={k} className="rounded-lg border border-line px-3 py-2">
                <summary className="flex cursor-pointer list-none items-baseline justify-between gap-2">
                  <span className="text-sm">{PROFILE_TEXT[k].name}</span>
                  <span className="font-bold tabular-nums">{list.length}</span>
                </summary>
                <p className="mt-1 text-xs text-muted">Suggested: {PROFILE_TEXT[k].teacherAction}</p>
                {list.length > 0 && <p className="mt-1 text-sm">{list.map((x) => x.s.student.name + (x.p.consistent ? "" : " (mixed)")).join(", ")}</p>}
              </details>
            ))}
            <p className="text-xs text-muted">Not enough data yet: {profiles.filter((x) => !x.p.profile).length}</p>
            {guessing.length > 0 && (
              <p className="flex items-start gap-1.5 text-xs">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-clay" />
                Possible guessing (many answers within a few seconds):{" "}
                {guessing.map((g) => `${view.students.find((s) => s.student.id === g.studentId)?.student.name ?? "?"} (${g.rapid} of ${g.answers})`).join(", ")}
              </p>
            )}
          </div>
        </div>
      </section>}

      <section aria-labelledby="pt-trend" className="space-y-2">
        <h2 id="pt-trend" className={sectionTitle}>
          Trends over the semester
        </h2>
        <ul className="space-y-1 text-sm">
          {trends.map((t) => (
            <li key={t.code}>{t.sentence}</li>
          ))}
        </ul>
        <p className="text-xs text-muted">
          A trend is reported only when its 95% confidence interval excludes zero (Theil–Sen). Skill ratings:{" "}
          {ratings.quality.reliable
            ? `reliable (they predict the next answer better than past accuracy: AUC ${ratings.quality.aucRating} against ${ratings.quality.aucBaseline}).`
            : ratings.quality.answers < 50
              ? `not shown yet; they need at least 50 answers to check (${ratings.quality.answers} so far).`
              : `hidden, because they do not yet predict answers better than past accuracy (AUC ${ratings.quality.aucRating} against ${ratings.quality.aucBaseline}).`}
        </p>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
function StudentTab({
  course,
  state,
  view,
  ans,
  studentId,
  onPick,
}: {
  course: Course;
  state: WorkspaceState;
  view: ReturnType<typeof classView>;
  ans: ReturnType<typeof allAnswers>;
  studentId: string;
  onPick: (id: string) => void;
}) {
  const speedVisible = useDepartmentSettings().speedProfilesVisible;
  const s = view.students.find((x) => x.student.id === studentId);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  if (!s) return <p className="text-sm text-muted">No students in this course yet.</p>;

  const classMean = (kind: "ca" | "assignments" | "tests", id: string) => {
    const vals = view.students.map((x) => x[kind].find((p) => p.id === id)?.pct).filter((v): v is number => v !== undefined);
    return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
  };
  const points = [
    ...s.ca.map((p) => ({ ...p, kind: "Continuous assessment", classPct: classMean("ca", p.id) })),
    ...s.assignments.map((p) => ({ ...p, kind: "Assignment", classPct: classMean("assignments", p.id) })),
    ...s.tests.map((p) => ({ ...p, kind: "Test", classPct: classMean("tests", p.id) })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const overall = profileFor(ans, s.student.id);
  const ratings = skillRatings(ans);
  const blooms = [1, 2, 3, 4, 5, 6] as BloomLevel[];
  const remarks = [
    ...state.attendanceEntries
      .filter((e) => e.studentId === s.student.id && e.remark && state.attendanceSessions.some((a) => a.id === e.sessionId && a.courseId === course.id))
      .map((e) => `Attendance ${state.attendanceSessions.find((a) => a.id === e.sessionId)?.sessionDate}: ${e.remark}`),
    ...state.caParticipants
      .filter((p) => p.studentId === s.student.id && p.lockedAt && state.caSessions.some((c) => c.id === p.sessionId && c.courseId === course.id))
      .map((p) => `Locked out of ${state.caSessions.find((c) => c.id === p.sessionId)?.title}${p.reinstatedBy ? " (reinstated)" : ""}`),
    ...[...new Set(state.assignmentSubmissions.filter((x) => x.studentId === s.student.id && x.status === "late").map((x) => x.assignmentId))]
      .map((id) => state.assignments.find((a) => a.id === id))
      .filter((a) => a && a.courseId === course.id)
      .map((a) => `Late submission: ${a!.title}`),
  ];

  return (
    <div id="student-report" className="space-y-8" data-report-title="Student performance report" data-report-subtitle={`${s.student.name} (${s.student.instituteRollNo}) · ${course.code} ${course.name}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden" data-print-hide>
        <select value={s.student.id} onChange={(e) => onPick(e.target.value)} aria-label="Student" className={`${inputCls} min-w-64`}>
          {view.students.map((x) => (
            <option key={x.student.id} value={x.student.id}>
              {x.student.name} ({x.student.instituteRollNo})
            </option>
          ))}
        </select>
        <button type="button" className={secondaryBtn} onClick={() => printReport("student-report", { preparedBy: preparedBy(state.profile) })}>
          <Printer className="h-4 w-4" /> Print or save as PDF
        </button>
      </div>

      <section aria-label="Summary" className="space-y-3">
        <div>
          <h2 className="text-xl font-bold">{s.student.name}</h2>
          <p className="text-sm text-muted">
            {s.student.instituteRollNo}, {course.code} {course.name}
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-5">
          <Tile label="Attendance" value={s.attendance === null ? "–" : `${s.attendance}%`} />
          <Tile label="CA, last 5 sessions" value={s.caRolling.mean === null ? "–" : `${s.caRolling.mean}%`} />
          <Tile label="Assignments, last 3" value={s.assignmentRolling.mean === null ? "–" : `${s.assignmentRolling.mean}%`} />
          <Tile label="Tests" value={s.testMean === null ? "–" : `${s.testMean}%`} />
          <Tile label="Internal marks so far" value={s.internal ? `${s.internal.obtained} of ${s.internal.full}` : "–"} />
        </dl>
        {s.labels.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {s.labels.map((l) => (
              <li key={l} className="rounded-full border border-line px-2.5 py-0.5 text-xs font-medium">
                {l}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="st-trend" className="space-y-2">
        <h3 id="st-trend" className={sectionTitle}>
          Scores over time
        </h3>
        <TrendChart label={`${s.student.name}'s scores against the class mean`} points={points} />
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="st-co" className="space-y-3">
          <h3 id="st-co" className={sectionTitle}>
            By CO
          </h3>
          <BarList label="Achievement by CO" rows={cos.map((c) => ({ key: c.id, label: c.code, value: s.byCo[c.id] ?? null, tooltip: c.statement }))} />
        </section>
        <section aria-labelledby="st-bl" className="space-y-3">
          <h3 id="st-bl" className={sectionTitle}>
            By Bloom&apos;s level
          </h3>
          <BarList label="Bloom's profile" rows={blooms.map((b) => ({ key: String(b), label: `BL${b} ${BLOOM_LEVELS[b].name}`, value: s.byBloom[b] ?? null }))} />
        </section>
      </div>

      {speedVisible && <section aria-labelledby="st-rt" className="space-y-3">
        <h3 id="st-rt" className={sectionTitle}>
          Learning profile in class
        </h3>
        {overall.profile ? (
          <p className="text-sm">
            <span className="font-semibold">{PROFILE_TEXT[overall.profile].name}</span>{" "}
            <span className="text-muted">
              ({overall.consistent ? "consistent" : "mixed"} over the last sessions; {overall.answers} answers, {overall.sessions} sessions
              {overall.rapid ? `, ${overall.rapid} very quick` : ""})
            </span>
            <br />
            <span className="text-muted">Suggested: {PROFILE_TEXT[overall.profile].teacherAction}</span>
          </p>
        ) : (
          <p className="text-sm text-muted">
            Not enough data yet ({overall.answers} answers from {overall.sessions} sessions; a profile needs 10 from 3).
          </p>
        )}
        {cos.length > 0 && (
          <div className="overflow-x-auto"><table className="text-sm">
            <thead>
              <tr>
                <th className={thCls}>CO</th>
                <th className={thCls}>Profile</th>
                <th className={thCls}>Skill rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {cos.map((c) => {
                const p = profileFor(
                  ans.filter((a) => a.coId === c.id),
                  s.student.id,
                );
                const rating = ratings.student.get(s.student.id)?.get(c.id);
                return (
                  <tr key={c.id}>
                    <td className="py-1.5 pr-4 font-bold">{c.code}</td>
                    <td className="py-1.5 pr-4">{p.profile ? `${PROFILE_TEXT[p.profile].name}${p.consistent ? "" : " (mixed)"}` : <span className="text-muted">Not enough data</span>}</td>
                    <td className="py-1.5 pr-4 tabular-nums">
                      {ratings.quality.reliable && rating !== undefined ? Math.round(rating) : <span className="text-muted">–</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
      </section>}

      {remarks.length > 0 && (
        <section aria-labelledby="st-remarks" className="space-y-2">
          <h3 id="st-remarks" className={sectionTitle}>
            Remarks
          </h3>
          <ul className="list-disc space-y-0.5 pl-5 text-sm marker:text-clay">
            {remarks.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white px-3 py-2.5 dark:bg-dark-card">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
function TeachingTab({ course, state, view }: { course: Course; state: WorkspaceState; view: ReturnType<typeof classView> }) {
  const t = teachingView(state, course);
  const remedial = state.assignments.filter((a) => a.courseId === course.id && a.mode === "remedial");
  const pct = t.coverage.hoursTotal ? Math.round((t.coverage.hoursDone / t.coverage.hoursTotal) * 100) : 0;
  return (
    <div className="space-y-10">
      <section aria-labelledby="tc-cov" className="space-y-3">
        <h2 id="tc-cov" className={sectionTitle}>
          Syllabus coverage
        </h2>
        <p className="text-lg font-semibold">{t.coverage.status}</p>
        <div className="h-2 max-w-xl rounded-full bg-mist" role="img" aria-label={`${pct}% of lecture hours completed`}>
          <div className="h-2 rounded-full bg-slate" style={{ width: `${pct}%` }} />
        </div>
        <p className="text-sm text-muted">
          {t.coverage.topicsDone} of {t.coverage.topicsTotal} topics and {t.coverage.hoursDone} of {t.coverage.hoursTotal} lecture hours done.{" "}
          {t.coverage.hoursRemaining} hours left
          {t.coverage.classesRemaining !== null ? `, ${t.coverage.classesRemaining} timetabled classes left this semester.` : "."}
        </p>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="tc-co" className="space-y-3">
          <h2 id="tc-co" className={sectionTitle}>
            COs attained so far
          </h2>
          <BarList
            label="CO attainment, highest first"
            rows={view.coLevels.map((b) => ({ key: b.key, label: b.label, value: b.sharePct, tooltip: `Level ${b.level}` }))}
            extra={(k) => <span className="ml-1 text-xs text-muted">(L{view.coLevels.find((b) => b.key === k)?.level})</span>}
          />
        </section>
        <section aria-labelledby="tc-bal" className="space-y-3">
          <h2 id="tc-bal" className={sectionTitle}>
            Assessment balance
          </h2>
          <p className="text-xs text-muted">Share of all assessed marks so far, against the year {course.yearOfStudy} norm.</p>
          <div className="overflow-x-auto"><table className="text-sm">
            <tbody className="divide-y divide-line">
              {t.balance.map((b) => (
                <tr key={b.band}>
                  <td className="py-1.5 pr-4 font-semibold">{b.band}</td>
                  <td className="py-1.5 pr-4 tabular-nums">{b.pct}%</td>
                  <td className="py-1.5 pr-4 text-muted">
                    norm {b.norm[0]}–{b.norm[1]}%
                  </td>
                  <td className="py-1.5 text-sm">{t.totalAssessedMarks === 0 ? "" : b.within ? "Within" : b.pct < b.norm[0] ? "Below" : "Above"}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="text-xs text-muted">
            Marks per CO: {t.coCoverage.map((c) => `${c.code} ${c.marks}`).join(", ") || "none yet"}
            {t.coCoverage.some((c) => c.marks === 0) ? ". Some COs have not been assessed yet." : "."}
          </p>
        </section>
      </div>

      <section aria-labelledby="tc-eng" className="space-y-4">
        <h2 id="tc-eng" className={sectionTitle}>
          Engagement
        </h2>
        <div className="grid gap-8 lg:grid-cols-3">
          <div>
            <p className="mb-2 text-sm font-semibold">Attendance by class</p>
            <BarList label="Attendance by class" rows={t.engagement.attendance.slice(-10).map((a, i) => ({ key: `${i}`, label: a.label, value: a.pct }))} />
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold">CA participation</p>
            <BarList label="CA participation" rows={t.engagement.caParticipation.slice(-10).map((a, i) => ({ key: `${i}`, label: a.label, value: a.pct }))} />
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold">Assignment submission</p>
            <BarList label="Assignment submission" rows={t.engagement.submission.map((a, i) => ({ key: `${i}`, label: a.label, value: a.pct }))} />
          </div>
        </div>
      </section>

      <section aria-labelledby="tc-rem" className="space-y-2">
        <h2 id="tc-rem" className={sectionTitle}>
          Remedial work
        </h2>
        <p className="text-sm text-muted">
          {remedial.length === 0
            ? "No remedial assignments yet."
            : `${remedial.length} remedial assignment${remedial.length === 1 ? "" : "s"}: ${remedial.filter((a) => a.state === "draft").length} draft, ${
                remedial.filter((a) => ["scheduled", "open", "closed", "under_evaluation"].includes(a.state)).length
              } delivered, ${remedial.filter((a) => a.state === "results_published").length} completed.`}
        </p>
      </section>
    </div>
  );
}

export type { StudentSummary };
