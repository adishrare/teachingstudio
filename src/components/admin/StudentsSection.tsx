"use client";

/** Students across all subjects (DA-6 to DA-17): one identity per student, the department's slow and fast lists, and one student in full. */
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { PROFILE_NAME, adminStudent, adminStudents, studentGroups, studentProfile, type StudentProfile, type StudentGroup, type LearnerStatus, type StudentDetail, type StudentRow } from "@/lib/admin";
import { Bar, Empty, StatusPill, card, input, quiet } from "./ui";

const FILTERS: { id: LearnerStatus | "all"; label: string }[] = [
  { id: "all", label: "All" }, { id: "slow", label: "Slow learners" }, { id: "fast", label: "Fast learners" }, { id: "none", label: "On track" }, { id: "unclassified", label: "Not yet classified" },
];

export function StudentsSection({ dept, year, start }: { dept: string; year: string | null; start?: LearnerStatus | "all" }) {
  const [rows, setRows] = useState<StudentRow[] | null>(null);
  const [filter, setFilter] = useState<LearnerStatus | "all">(start ?? "all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<StudentDetail | null>(null);
  const [groups, setGroups] = useState<StudentGroup[]>([]);
  const [prof, setProf] = useState<StudentProfile | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setRows(null);
    adminStudents(dept, year).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [dept, year]);

  const shown = useMemo(
    () => (rows ?? []).filter((r) => (filter === "all" || r.status === filter) && (!q.trim() || `${r.name} ${r.roll} ${r.email}`.toLowerCase().includes(q.trim().toLowerCase()))),
    [rows, filter, q]
  );
  const count = (s: LearnerStatus | "all") => (s === "all" ? (rows ?? []).length : (rows ?? []).filter((r) => r.status === s).length);

  async function view(roll: string) {
    setError("");
    try {
      const d = await adminStudent(dept, year, roll);
      setGroups(await studentGroups(dept, year, roll).catch(() => []));
      setProf(await studentProfile(dept, year, roll).catch(() => null));
      setOpen(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (open) return <Detail s={open} groups={groups} prof={prof} onBack={() => setOpen(null)} />;
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">Students</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Each student is one record, matched across every teacher by roll number. The combined score is the mean of the student&apos;s percentile in each subject&apos;s class. These lists are for administrators only; students and teachers never see the labels.
        </p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Filter" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} onClick={() => setFilter(f.id)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${filter === f.id ? "border-slate bg-slate text-white" : "border-line hover:bg-mist"}`}>
              {f.label} <span className="opacity-70">{rows ? count(f.id) : ""}</span>
            </button>
          ))}
        </div>
        <label className="relative ml-auto">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, roll number or email" aria-label="Search students" className={`${input} w-64 pl-9`} />
        </label>
      </div>
      {rows === null ? <p className="text-sm text-muted">Loading…</p> : shown.length === 0 ? <Empty>No students match.</Empty> : (
        <div className={`${card} overflow-x-auto p-0`}>
          <table className="rt w-full text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="px-4 py-2">Student</th><th>Roll no</th><th>Subjects</th><th>Combined percentile</th><th>Attendance</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.roll} className="border-b border-line last:border-0 hover:bg-mist/60">
                  <td className="px-4 py-2 font-medium">{r.name}</td>
                  <td className="uppercase text-muted">{r.roll}</td>
                  <td className="tabular-nums">{r.subjects}</td>
                  <td><Bar value={r.combined} label="Combined percentile" /></td>
                  <td><Bar value={r.attendance} label="Attendance" /></td>
                  <td><StatusPill status={r.status} /></td>
                  <td className="pr-4 text-right"><button type="button" className={quiet} onClick={() => void view(r.roll)}>Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Detail({ s, groups, prof, onBack }: { s: StudentDetail; groups: StudentGroup[]; prof: StudentProfile | null; onBack: () => void }) {
  return (
    <section className="space-y-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm font-semibold text-slate underline dark:text-sky"><ArrowLeft className="h-4 w-4" aria-hidden /> All students</button>
      <div className={`${card} flex flex-wrap items-center gap-4`}>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-bold">{s.name}</h2>
          <p className="text-sm text-muted"><span className="uppercase">{s.roll}</span> · {s.email}</p>
        </div>
        <StatusPill status={s.status} />
        <div className="text-right text-sm"><p className="text-xs text-muted">Combined percentile</p><p className="text-2xl font-extrabold tabular-nums">{s.combined ?? "–"}</p></div>
        <div className="text-right text-sm"><p className="text-xs text-muted">Attendance</p><p className="text-2xl font-extrabold tabular-nums">{s.attendance === null ? "–" : `${Math.round(s.attendance)}%`}</p></div>
      </div>
      <p className="text-xs text-muted">
        Opening this page was recorded in the audit log. A percentile is given only for classes with at least 5 scored students. Slow in {s.slowSubjects} subject{s.slowSubjects === 1 ? "" : "s"}.
      </p>
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="rt w-full text-sm">
          <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="px-4 py-2">Subject</th><th>Teacher</th><th>Type</th><th>Class</th><th>Tests</th><th>Percentile</th><th>Attendance</th><th>Assignments</th></tr></thead>
          <tbody>
            {s.subjects.map((x) => (
              <tr key={x.courseId} className="border-b border-line last:border-0">
                <td className="px-4 py-2"><strong>{x.code}</strong> {x.name}<span className="block text-xs text-muted">Semester {x.semester} · {x.year}{x.section ? ` · Section ${x.section}` : ""}</span></td>
                <td>{x.teacher}{groups.filter((g) => g.courseId === x.courseId).map((g) => <span key={g.group} className="block text-xs text-muted">{g.kind === "lab" ? "Lab" : "Team"} {g.group}{g.day ? `, ${g.day}` : ""}{g.time ? ` ${g.time}` : ""}{g.room ? `, ${g.room}` : ""}</span>)}</td>
                <td className="capitalize">{x.type}</td>
                <td className="tabular-nums">{x.classSize}</td>
                <td><Bar value={x.tests} label="Test mean" /></td>
                <td className="tabular-nums">{x.percentile === null ? "–" : x.percentile}</td>
                <td><Bar value={x.attendance} label="Attendance" /></td>
                <td><Bar value={x.assignments} label="Assignments submitted" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {prof && (prof.bloom.length > 0 || prof.subjects.length > 0) && (
        <div className={`${card} space-y-3 text-sm`}>
          <h3 className="font-bold">Bloom&apos;s levels and response time</h3>
          <p className="text-xs text-muted">From live classroom questions only. Speed is compared with the class on the same question. A profile needs at least 10 answers from 3 sessions. Opening this was recorded.</p>
          {prof.bloom.length > 0 && (
            <p>Accuracy by Bloom&apos;s level, all subjects: {prof.bloom.map((b) => <span key={b.level} className="mr-3 whitespace-nowrap"><b>BL{b.level}</b> {b.accuracy}% <span className="text-xs text-muted">({b.answers})</span></span>)}</p>
          )}
          <p>Subjects by profile: {(["FC", "FW", "CC", "CW"] as const).map((k) => <span key={k} className="mr-3 whitespace-nowrap"><b>{k}</b> {prof.profileCounts[k]}</span>)}<span className="text-xs text-muted">{prof.profileCounts.notEnough > 0 ? ` · ${prof.profileCounts.notEnough} without enough data` : ""}{(prof.profileCounts.possibleGuessing ?? 0) > 0 ? ` · possible guessing in ${prof.profileCounts.possibleGuessing} subject(s): the fast-and-wrong label may reflect guessing` : ""}</span></p>
          <table className="rt w-full text-left text-xs">
            <thead><tr className="text-muted"><th className="py-1">Subject</th><th>Answers</th><th>Accuracy</th><th>Mean time</th><th>Median time</th><th>Profile</th></tr></thead>
            <tbody>{prof.subjects.map((x) => (
              <tr key={x.courseId}><td className="py-1"><b>{x.code}</b> {x.name}</td><td>{x.answers}</td><td>{x.accuracy ?? "–"}%</td><td>{x.meanMs == null ? "–" : `${(x.meanMs / 1000).toFixed(1)} s`}</td><td>{x.medianMs == null ? "–" : `${(x.medianMs / 1000).toFixed(1)} s`}</td><td>{x.profile ? `${x.profile} · ${PROFILE_NAME[x.profile]}${x.consistent === true ? " (consistent)" : x.consistent === false ? " (mixed)" : ""}` : "Not enough data"}{(x.guesses ?? 0) > 0 && <span className="block text-muted">{x.guesses} possible rapid guess{x.guesses === 1 ? "" : "es"}</span>}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
