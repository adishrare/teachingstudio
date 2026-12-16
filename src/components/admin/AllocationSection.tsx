"use client";

/** Who studies what, with whom (DA-10, DA-11): the students-by-subjects matrix, with gaps and possible duplicate records. */
import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { adminAllocation, adminDuplicates, resolveDuplicate, type DuplicateRecord, allocationChecks, allocationCsv, type Allocation, type AllocationChecks } from "@/lib/admin";
import { allocationPdf, allocationXlsx } from "@/lib/allocation-export";
import { saveBlob } from "@/lib/material-storage";
import { Empty, card, input, quiet } from "./ui";

export function AllocationSection({ dept, year }: { dept: string; year: string | null }) {
  const [a, setA] = useState<Allocation | null>(null);
  const [dups, setDups] = useState<DuplicateRecord[]>([]);
  const [checks, setChecks] = useState<AllocationChecks | null>(null);
  const [sem, setSem] = useState("all");
  const [error, setError] = useState("");
  useEffect(() => {
    setA(null); setChecks(null);
    adminDuplicates(dept, year).then(setDups).catch(() => setDups([]));
    allocationChecks(dept, year).then(setChecks).catch(() => setChecks(null));
    adminAllocation(dept, year).then(setA).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [dept, year]);

  const semesters = useMemo(() => [...new Set((a?.courses ?? []).map((c) => c.semester))].sort(), [a]);
  const view = useMemo(() => {
    if (!a) return null;
    const courses = a.courses.filter((c) => sem === "all" || c.semester === sem);
    const ids = new Set(courses.map((c) => c.courseId));
    return { courses, students: a.students.filter((s) => s.courses.some((c) => ids.has(c))) };
  }, [a, sem]);

  if (error) return <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>;
  if (!a || !view) return <p className="text-sm text-muted">Loading…</p>;
  const gaps = a.emptyCourses.length + a.teachersWithoutCourses.length + dups.filter((d) => d.decision !== "same").length + (checks ? checks.offeringsWithoutCourse.length + checks.rosterNotEnrolled.length + checks.missingFromSubject.length : 0);
  const shown = { ...a, courses: view.courses, students: view.students };
  const title = `Allocation ${dept} ${year ?? ""}`.trim();
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1"><h2 className="text-xl font-bold">Allocation</h2><p className="mt-1 text-sm text-muted">Students (rows) by subjects (columns), with the teacher of each subject.</p></div>
        <label className="text-xs font-bold">Semester
          <select value={sem} onChange={(e) => setSem(e.target.value)} className={`${input} ml-2 font-normal`}>
            <option value="all">All</option>
            {semesters.map((s) => <option key={s} value={s}>{Number(s)}</option>)}
          </select>
        </label>
        <button type="button" className={`${quiet} inline-flex items-center gap-2`} onClick={() => saveBlob(new Blob(["﻿", allocationCsv({ ...a, courses: view.courses, students: view.students })], { type: "text/csv;charset=utf-8" }), `Allocation ${dept} ${year ?? ""}.csv`.replace(/\s+/g, " "))}>
          <Download className="h-4 w-4" aria-hidden /> CSV
        </button>
        <button type="button" className={`${quiet} inline-flex items-center gap-2`} onClick={async () => saveBlob(await allocationXlsx(shown, checks), `${title}.xlsx`)}><Download className="h-4 w-4" aria-hidden /> Excel</button>
        <button type="button" className={`${quiet} inline-flex items-center gap-2`} onClick={async () => saveBlob(await allocationPdf(shown, checks, title), `${title}.pdf`)}><Download className="h-4 w-4" aria-hidden /> PDF</button>
      </div>
      {gaps > 0 && (
        <div className="rounded-xl border border-clay/40 bg-sand/40 p-4 text-sm">
          <h3 className="font-bold">Needs attention</h3>
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            {a.emptyCourses.map((c, i) => <li key={`e${i}`}>{c.code} {c.name}{c.section ? ` (${c.section})` : ""} by {c.teacher} has no students enrolled.</li>)}
            {a.teachersWithoutCourses.map((t, i) => <li key={`t${i}`}>{t} has no course in this year.</li>)}
            {checks?.offeringsWithoutCourse.map((o, i) => <li key={`o${i}`}>{o.code} {o.name} (semester {o.semester}{o.section ? `, section ${o.section}` : ""}) is offered, but no teacher has linked a course to it.</li>)}
            {checks?.rosterNotEnrolled.map((r) => <li key={`r${r.roll}`}>{r.name} (<span className="uppercase">{r.roll}</span>, semester {r.semester}) is on the roster but is in no course this year.</li>)}
            {checks?.missingFromSubject.map((m) => <li key={`m${m.roll}${m.semester}`}>{m.name} (<span className="uppercase">{m.roll}</span>) is not in {m.missing.join(", ")}, which other students of semester {m.semester}{m.section ? ` section ${m.section}` : ""} take. Check whether this is intended.</li>)}
            {dups.filter((d) => d.decision !== "same").map((d) => (
              <li key={d.roll}>Roll number <span className="uppercase">{d.roll}</span> appears with different emails ({d.emails.join(", ")}).{" "}
                {d.decision === "different" ? <b>Marked as different students: the teachers must correct the roll number. </b> : "Are these one student? "}
                {d.emails.map((e) => <button key={e} type="button" className="mr-2 underline" onClick={async () => { try { await resolveDuplicate(dept, d.roll, "same", e, ""); setDups(await adminDuplicates(dept, year)); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } }}>Same student, use {e}</button>)}
                {d.decision !== "different" && <button type="button" className="underline" onClick={async () => { try { await resolveDuplicate(dept, d.roll, "different", "", ""); setDups(await adminDuplicates(dept, year)); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } }}>Different students</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {view.courses.length === 0 ? <Empty>No courses in this selection.</Empty> : (
        <div className={`${card} max-h-[34rem] overflow-auto p-0`}>
          <table className="rt min-w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 top-0 z-20 border-b border-line bg-mist px-3 py-2 text-left text-xs">Student</th>
                {view.courses.map((c) => (
                  <th key={c.courseId} className="sticky top-0 z-10 min-w-28 border-b border-line bg-mist px-3 py-2 text-left align-bottom text-xs">
                    <span className="block font-bold">{c.code}{c.section ? ` (${c.section})` : ""}</span>
                    <span className="block font-normal text-muted">{c.teacher}</span>
                    <span className="block font-normal text-muted">{c.students} students</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.students.map((s) => (
                <tr key={s.roll} className="hover:bg-mist/60">
                  <th scope="row" className="sticky left-0 border-b border-line bg-white px-3 py-1.5 text-left font-medium dark:bg-dark-card">{s.name}<span className="block text-[11px] font-normal uppercase text-muted">{s.roll}</span></th>
                  {view.courses.map((c) => <td key={c.courseId} className="border-b border-line px-3 py-1.5 text-center">{s.courses.includes(c.courseId) ? <span aria-label="Enrolled" className="font-bold text-deep-sage">●</span> : <span className="text-line" aria-label="Not enrolled">·</span>}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
