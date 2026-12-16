"use client";

/** Dashboards (IA-9): PO and PSO attainment by programme, the outcome status of every course, assessment balance and syllabus coverage. */
import { useEffect, useMemo, useState } from "react";
import { adminDashboard, adminStructure, coStatus, type DashboardCourse, type Programme } from "@/lib/admin";
import { attainmentOf, type AttainmentView } from "@/lib/gaps";
import { Empty, Stat, card } from "./ui";

const TONE = { good: "bg-sage-tint text-deep-sage", warn: "bg-sand/50 text-clay", bad: "bg-peach-tint text-rose" } as const;
function Bar({ value, max = 100, label }: { value: number; max?: number; label: string }) {
  const w = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return <div role="img" aria-label={label} className="h-2 w-24 overflow-hidden rounded-full bg-mist"><div className="h-full rounded-full bg-deep-sage" style={{ width: `${w}%` }} /></div>;
}

export function DashboardSection({ dept, year }: { dept: string; year: string | null }) {
  const [courses, setCourses] = useState<DashboardCourse[] | null>(null);
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [att, setAtt] = useState<Record<string, AttainmentView | null>>({});
  const [error, setError] = useState("");
  useEffect(() => {
    setCourses(null); setError("");
    adminDashboard(dept, year).then(setCourses).catch((e) => setError(e instanceof Error ? e.message : String(e)));
    adminStructure(dept).then((r) => setProgrammes(r.programmes)).catch(() => setProgrammes([]));
  }, [dept, year]);
  useEffect(() => {
    if (!year) return;
    let off = false;
    void Promise.all(programmes.map((p) => attainmentOf(p.id, year).then((a) => [p.id, a] as const).catch(() => [p.id, null] as const))).then((rows) => { if (!off) setAtt(Object.fromEntries(rows)); });
    return () => { off = true; };
  }, [programmes, year]);

  const sum = useMemo(() => {
    const c = courses ?? [];
    const topics = c.reduce((n, x) => n + x.topics, 0), taught = c.reduce((n, x) => n + x.taught, 0);
    return { n: c.length, ready: c.filter((x) => coStatus(x).tone === "good").length, coverage: topics ? Math.round((100 * taught) / topics) : null, noCos: c.filter((x) => x.cos === 0).length };
  }, [courses]);

  if (error) return <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>;
  if (!courses) return <p className="text-sm text-muted">Loading…</p>;
  if (courses.length === 0) return <Empty>No courses in this year yet.</Empty>;
  return (
    <section className="space-y-5">
      <div><h2 className="text-xl font-bold">Dashboards</h2><p className="mt-1 text-sm text-muted">The state of every course of the department. Outcome attainment appears once the teacher publishes it for the programme.</p></div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Courses" value={sum.n} />
        <Stat label="Attainment published" value={`${sum.ready} of ${sum.n}`} tone={sum.ready === sum.n ? "good" : "warn"} />
        <Stat label="Syllabus taught" value={sum.coverage === null ? "–" : `${sum.coverage}%`} note="Topics with a teaching date" />
        <Stat label="Courses without COs" value={sum.noCos} tone={sum.noCos ? "warn" : "good"} />
      </div>
      {year && programmes.map((p) => {
        const a = att[p.id];
        return (
          <div key={p.id} className={card}>
            <h3 className="font-bold">{p.name} ({p.code}): PO and PSO attainment, {year}</h3>
            {!a || a.outcomes.length === 0 ? <p className="mt-2 text-sm text-muted">No outcomes or published attainment yet.</p> : (
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {a.outcomes.map((o) => (
                  <li key={o.code} className="flex items-center gap-3 text-sm">
                    <span className="w-14 font-bold">{o.code}</span>
                    <Bar value={o.direct ?? 0} max={3} label={`${o.code} direct attainment ${o.direct ?? "not available"} of 3`} />
                    <span className="tabular-nums">{o.direct ?? "–"}<span className="text-xs text-muted"> / 3 · {o.courses} course{o.courses === 1 ? "" : "s"}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="rt w-full text-sm">
          <thead><tr className="border-b border-line text-left text-xs text-muted">
            <th className="px-4 py-2">Course</th><th>Teacher</th><th>Outcomes</th><th>Syllabus taught</th><th>Assessment balance</th>
          </tr></thead>
          <tbody>
            {courses.map((c) => {
              const st = coStatus(c);
              const pct = c.topics ? Math.round((100 * c.taught) / c.topics) : null;
              const total = c.tests + c.assignments + c.live + c.rubricsInternal;
              return (
                <tr key={c.courseId} className="border-b border-line last:border-0 align-top">
                  <td className="px-4 py-2"><strong>{c.code}</strong> {c.name}<span className="block text-xs text-muted">Semester {Number(c.semester)}{c.section ? ` · ${c.section}` : ""}{c.programme ? ` · ${c.programme}` : " · not linked to a programme"} · {c.students} students</span></td>
                  <td>{c.teacher}</td>
                  <td><span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[st.tone]}`}>{st.label}</span></td>
                  <td>{pct === null ? <span className="text-xs text-muted">No syllabus</span> : <span className="flex items-center gap-2"><Bar value={pct} label={`Syllabus taught ${pct}%`} /><span className="tabular-nums">{pct}%</span></span>}</td>
                  <td className="text-xs">{total === 0 ? <span className="text-muted">Nothing yet</span> : <>Tests {c.tests} · Assignments {c.assignments} · Live {c.live} · Rubrics {c.rubricsInternal}{c.rubricsExternal ? ` (+${c.rubricsExternal} external)` : ""}</>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
