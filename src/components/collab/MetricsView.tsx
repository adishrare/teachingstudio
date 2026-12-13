"use client";

/** What a collaborator may see of the course: class-level figures only, read only. Figures for fewer than 3 students are hidden. */
import { useEffect, useState } from "react";
import { collabMetrics, type CollabMetrics } from "@/lib/collab";

const card = "rounded-xl border border-line bg-white p-4 dark:bg-dark-card";
const pct = (v: number | null) => (v === null || v === undefined ? "Hidden (under 3 students)" : `${v}%`);

export function MetricsView({ courseId }: { courseId: string }) {
  const [m, setM] = useState<CollabMetrics | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    collabMetrics(courseId).then(setM).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [courseId]);
  if (error) return <p role="alert" className="text-sm text-rose">{error}</p>;
  if (!m) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <section className="space-y-4">
      <p className="text-sm text-muted">Class-level figures, read only. You cannot see any single student&apos;s marks.</p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={card}><p className="text-xs text-muted">Students</p><p className="text-2xl font-extrabold">{m.students}</p></div>
        <div className={card}><p className="text-xs text-muted">Classes held</p><p className="text-2xl font-extrabold">{m.attendance.classes}</p><p className="text-xs text-muted">Average attendance: {pct(m.attendance.averagePercent)}</p></div>
        <div className={card}><p className="text-xs text-muted">Syllabus taught</p><p className="text-2xl font-extrabold">{m.syllabus.taught}/{m.syllabus.topics}</p><p className="text-xs text-muted">topics</p></div>
        <div className={card}><p className="text-xs text-muted">Live class questions</p><p className="text-2xl font-extrabold">{m.continuous.sessions}</p><p className="text-xs text-muted">Answered correctly: {pct(m.continuous.correctPercent)}</p></div>
      </div>
      <div className={card}>
        <h3 className="text-sm font-bold">Tests</h3>
        {m.tests.length === 0 ? <p className="mt-1 text-sm text-muted">No tests yet.</p> : (
          <div className="overflow-x-auto"><table className="mt-2 w-full text-sm"><thead><tr className="text-left text-xs text-muted"><th className="py-1">Test</th><th>Students</th><th>Class average</th></tr></thead>
            <tbody>{m.tests.map((t, i) => <tr key={i} className="border-t border-line"><td className="py-1">{t.name}</td><td>{t.students}</td><td>{pct(t.meanPercent)}</td></tr>)}</tbody></table></div>
        )}
      </div>
      <div className={card}>
        <h3 className="text-sm font-bold">Assignments</h3>
        {m.assignments.length === 0 ? <p className="mt-1 text-sm text-muted">None yet.</p> : (
          <ul className="mt-2 space-y-1 text-sm">{m.assignments.map((a, i) => <li key={i}>{a.title}: {a.submitted} of {m.students} submitted</li>)}</ul>
        )}
      </div>
      <div className={card}>
        <h3 className="text-sm font-bold">Mastery checks</h3>
        {m.mastery.length === 0 ? <p className="mt-1 text-sm text-muted">None released yet.</p> : (
          <ul className="mt-2 space-y-1 text-sm">{m.mastery.map((s, i) => <li key={i}>{s.title}{s.fromCollaborator ? " (added by a collaborator)" : ""}: {s.started} started, {s.finished} finished, {s.passed} passed</li>)}</ul>
        )}
      </div>
      <div className={card}>
        <h3 className="text-sm font-bold">Course outcomes</h3>
        {m.syllabus.outcomes.length === 0 ? <p className="mt-1 text-sm text-muted">Not set yet.</p> : (
          <ul className="mt-2 space-y-1 text-sm">{m.syllabus.outcomes.map((o) => <li key={o.code}><strong>{o.code}</strong> {o.statement}</li>)}</ul>
        )}
      </div>
      <div className={card}>
        <h3 className="text-sm font-bold">Study materials</h3>
        <p className="mt-1 text-sm">{m.materials.visible} shared with students, {m.materials.byCollaborators} added by collaborators.</p>
      </div>
    </section>
  );
}
