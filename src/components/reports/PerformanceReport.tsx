/**
 * The class performance report for printing (PT-10 to PT-14): a formal document for the course file
 * and accreditation — course details, summary, marks distribution against the bell curve, CO and
 * Bloom's attainment, student-wise results, students needing attention, and signatures.
 * It is printed with the Wingfold Edu header and the bird watermark (printReport).
 */
import { DistributionChart } from "@/components/charts";
import { getSettings } from "@/lib/rubrics";
import { ATTENDANCE_THRESHOLD, classView, cutsFor, teachingView } from "@/lib/performance";
import type { Course, WorkspaceState } from "@/lib/store";

const pct = (v: number | null | undefined) => (v === null || v === undefined || Number.isNaN(v) ? "–" : `${Math.round(v)}%`);
const LEVEL_TEXT = ["0 (not attained)", "1 (low)", "2 (medium)", "3 (high)"];

export function PerformanceReport({ id, course, state }: { id: string; course: Course; state: WorkspaceState }) {
  const view = classView(state, course);
  const teach = teachingView(state, course);
  const settings = getSettings(state, course);
  const semester = state.semesters.find((s) => s.id === course.semesterId);
  const year = state.academicYears.find((y) => y.id === semester?.academicYearId);
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const overall = view.components.find((c) => c.key === "overall")?.dist ?? null;
  const students = [...view.students].sort((a, b) => a.student.instituteRollNo.localeCompare(b.student.instituteRollNo, "en", { numeric: true }));
  const attendanceAvg = students.filter((s) => s.attendance !== null);
  const avgAtt = attendanceAvg.length ? attendanceAvg.reduce((n, s) => n + s.attendance!, 0) / attendanceAvg.length : null;
  const attained = view.coLevels.filter((c) => c.level >= 2).length;
  const teacher = state.profile.fullName;

  return (
    <div id={id} className="hidden perf-report" data-report-title="Class performance report" data-report-subtitle={`${course.code} · ${course.name}`}>
      <table className="perf-meta">
        <tbody>
          <tr>
            <th>Course</th>
            <td>
              {course.code} · {course.name}
            </td>
            <th>Academic year</th>
            <td>{year?.label ?? "–"}</td>
          </tr>
          <tr>
            <th>Semester</th>
            <td>
              {semester?.name ?? ""} semester {course.semesterNumber} · Year {course.yearOfStudy}
              {course.section ? ` · Section ${course.section}` : ""}
            </td>
            <th>Course teacher</th>
            <td>{teacher || "–"}</td>
          </tr>
          <tr>
            <th>Students</th>
            <td>{students.length}</td>
            <th>Attainment rule</th>
            <td>
              A student attains a CO at {settings.thresholdPct}% of its marks; level 3 / 2 / 1 when at least {settings.levelCutsPct[2]}% / {settings.levelCutsPct[1]}% / {settings.levelCutsPct[0]}% of students attain it
            </td>
          </tr>
        </tbody>
      </table>

      <h2 className="perf-h2">1. Summary</h2>
      <div className="perf-kpis">
        <div>
          <p className="perf-kpi">{overall ? `${overall.mean}%` : "–"}</p>
          <p>Class mean (overall)</p>
        </div>
        <div>
          <p className="perf-kpi">{overall ? overall.sd : "–"}</p>
          <p>Standard deviation</p>
        </div>
        <div>
          <p className="perf-kpi">{pct(avgAtt)}</p>
          <p>Average attendance</p>
        </div>
        <div>
          <p className="perf-kpi">
            {attained} of {cos.length}
          </p>
          <p>COs at level 2 or 3</p>
        </div>
        <div>
          <p className="perf-kpi">
            {teach.coverage.hoursDone} of {teach.coverage.hoursTotal} h
          </p>
          <p>Syllabus taught</p>
        </div>
      </div>
      {overall && <p className="perf-note">{overall.shape.sentence}</p>}

      <h2 className="perf-h2">2. Marks distribution</h2>
      <table className="perf-table">
        <thead>
          <tr>
            <th>Component</th>
            <th>Students</th>
            <th>Mean</th>
            <th>SD</th>
            <th>Q1</th>
            <th>Median</th>
            <th>Q3</th>
            <th>Shape</th>
          </tr>
        </thead>
        <tbody>
          {view.components.map((c) => (
            <tr key={c.key}>
              <td>{c.label}</td>
              <td>{c.dist?.n ?? 0}</td>
              <td>{c.dist ? `${c.dist.mean}%` : "–"}</td>
              <td>{c.dist?.sd ?? "–"}</td>
              <td>{c.dist?.p25 ?? "–"}</td>
              <td>{c.dist?.p50 ?? "–"}</td>
              <td>{c.dist?.p75 ?? "–"}</td>
              <td>{c.dist ? c.dist.shape.kind.replace(/^./, (x) => x.toUpperCase()) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="perf-charts">
        {view.components
          .filter((c) => c.dist)
          .map((c) => (
            <figure key={c.key}>
              <figcaption>{c.label}</figcaption>
              <DistributionChart bins={c.dist!.bins} values={c.dist!.values} mean={c.dist!.mean} sd={c.dist!.sd} label={`${c.label} marks distribution`} />
            </figure>
          ))}
      </div>

      <h2 className="perf-h2">3. Course outcome attainment (internal assessment so far)</h2>
      <table className="perf-table">
        <thead>
          <tr>
            <th>CO</th>
            <th>Statement</th>
            <th>Students assessed</th>
            <th>Attained</th>
            <th>Share</th>
            <th>Level</th>
          </tr>
        </thead>
        <tbody>
          {cos.map((co) => {
            const l = view.coLevels.find((x) => x.key === co.id);
            return (
              <tr key={co.id}>
                <td>
                  <b>{co.code}</b>
                </td>
                <td>{co.statement}</td>
                <td>{l?.students ?? 0}</td>
                <td>{l?.attained ?? 0}</td>
                <td>{l ? `${l.sharePct}%` : "–"}</td>
                <td>{l ? LEVEL_TEXT[l.level] : "Not assessed"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {view.bloomLevels.length > 0 && (
        <>
          <h2 className="perf-h2">4. Attainment by Bloom's level</h2>
          <table className="perf-table">
            <thead>
              <tr>
                <th>Level</th>
                <th>Students assessed</th>
                <th>Attained</th>
                <th>Share</th>
                <th>Level</th>
              </tr>
            </thead>
            <tbody>
              {view.bloomLevels.map((b) => (
                <tr key={b.key}>
                  <td>{b.label}</td>
                  <td>{b.students}</td>
                  <td>{b.attained}</td>
                  <td>{b.sharePct}%</td>
                  <td>{LEVEL_TEXT[b.level]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2 className="perf-h2">5. Student-wise results</h2>
      <table className="perf-table perf-students">
        <thead>
          <tr>
            <th>Roll no.</th>
            <th>Name</th>
            <th>Attendance</th>
            <th>CA (last 5)</th>
            <th>Assignments</th>
            <th>Tests</th>
            <th>Internal</th>
            <th>Remarks</th>
          </tr>
        </thead>
        <tbody>
          {students.map((s) => {
            const asg = s.assignments.length ? s.assignments.reduce((n, a) => n + a.pct, 0) / s.assignments.length : null;
            return (
              <tr key={s.student.id}>
                <td>{s.student.instituteRollNo}</td>
                <td>{s.student.name}</td>
                <td className={s.attendance !== null && s.attendance < ATTENDANCE_THRESHOLD ? "perf-low" : ""}>{pct(s.attendance)}</td>
                <td>{pct(s.caRolling.mean)}</td>
                <td>{pct(asg)}</td>
                <td>{pct(s.testMean)}</td>
                <td>{s.internal ? `${s.internal.obtained} / ${s.internal.full}` : "–"}</td>
                <td>{s.labels.join(", ") || "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h2 className="perf-h2">6. Students needing attention</h2>
      <table className="perf-table">
        <tbody>
          {(["At risk", "Consistently slow", "Slow learners", "Low attendance", "Fast learners"] as const).map((k) => (
            <tr key={k}>
              <th style={{ width: "22%" }}>{k}</th>
              <td>{view.lists[k]?.length ? view.lists[k]!.map((s) => `${s.name} (${s.instituteRollNo})`).join("; ") : "None"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="perf-note">
        Slow below {cutsFor(course).low}% and fast from {cutsFor(course).high}% on the last 5 CA sessions (at least 3), the last 3 tests (at least 2) and the last 3 assignments (at least 2). At risk: slow and below {ATTENDANCE_THRESHOLD}% attendance.
      </p>

      <div className="perf-sign">
        <div>
          <p className="perf-line" />
          <p>Course teacher{teacher ? `: ${teacher}` : ""}</p>
        </div>
        <div>
          <p className="perf-line" />
          <p>Head of the Department</p>
        </div>
      </div>
    </div>
  );
}
