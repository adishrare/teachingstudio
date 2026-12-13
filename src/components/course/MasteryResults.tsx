"use client";

/** Performance tracking, Mastery check tab: who finished fastest, how far each student is, and what was missed. */
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { duration, masteryReport, type MasteryReport } from "@/lib/mastery";
import { toCsv } from "@/lib/rubrics";
import { downloadText, secondaryBtn, sectionTitle, tdCls, thCls } from "./ui";

export function MasteryResults({ courseId, courseCode }: { courseId: string; courseCode: string }) {
  const [rep, setRep] = useState<MasteryReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!getSupabaseClient()) return;
    void masteryReport(courseId).then(setRep).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [courseId]);

  if (!getSupabaseClient()) return <p className="rounded-lg bg-mist p-3 text-sm text-muted">Mastery check results appear when Wingfold Edu is connected to its database.</p>;
  if (error) return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>;
  if (!rep) return <p className="text-sm text-muted">Loading…</p>;
  if (rep.sets.length === 0) return <p className="rounded-lg border border-line p-4 text-sm text-muted">No Mastery check has been released for this course yet.</p>;

  const total = Math.max(1, rep.students);
  const csv = () =>
    downloadText(
      `${courseCode}-mastery-check.csv`,
      toCsv([
        ["Rank", "Name", "Roll no", "Points", "Checks finished", "Progress %", "Working time (s)", ...rep.sets.map((s) => `${s.title} (status, round, right)`)],
        ...rep.rows.map((r) => [
          r.rank ?? "",
          r.name,
          r.rollNo,
          r.points,
          r.finished,
          r.progress,
          r.seconds,
          ...rep.sets.map((s) => {
            const x = r.perSet.find((p) => p.setId === s.id);
            return x ? `${x.status}, round ${x.round}, ${x.correct}/${x.total}` : "not started";
          }),
        ]),
      ])
    );

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className={sectionTitle}>Each check</h2>
          <button type="button" className={secondaryBtn} onClick={csv}>
            <Download className="h-4 w-4" /> Results for Excel
          </button>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {rep.sets.map((s) => (
            <article key={s.id} className="rounded-xl border border-line p-4">
              <h3 className="font-semibold">{s.title}</h3>
              <p className="text-xs text-muted">{s.status === "ready" ? "Released" : "Switched off"}</p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted">Finished</dt>
                <dd>
                  {s.finished} of {rep.students} ({Math.round((100 * s.finished) / total)}%)
                </dd>
                <dt className="text-muted">Started, not finished</dt>
                <dd>{s.started - s.finished}</dd>
                <dt className="text-muted">Not started</dt>
                <dd>{rep.students - s.started}</dd>
                <dt className="text-muted">Passed first round</dt>
                <dd>{s.firstTry}</dd>
                <dt className="text-muted">Ended early</dt>
                <dd>{s.forced}</dd>
                <dt className="text-muted">Average rounds</dt>
                <dd>{s.avgRounds ?? "–"}</dd>
                <dt className="text-muted">Average working time</dt>
                <dd>{s.avgSeconds === null ? "–" : duration(s.avgSeconds)}</dd>
                <dt className="text-muted">Fastest pass</dt>
                <dd>{s.fastest ? `${s.fastest.name} (${duration(s.fastest.seconds)})` : "–"}</dd>
              </dl>
              {s.missed.length > 0 && (
                <div className="mt-3">
                  <p className="text-xs font-semibold text-muted">Most missed on the first try</p>
                  <ul className="mt-1 space-y-1 text-sm">
                    {s.missed.map((m) => (
                      <li key={m.slot}>
                        <span className="font-semibold tabular-nums">{m.wrongPct}%</span> {m.text}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className={sectionTitle}>Ranking and progress</h2>
        <p className="text-xs text-muted">No marks are given. Rank follows game points and moves live: every right answer counts at once, and first-round passes, speed and finishing early add more. Students with no answers yet are not ranked. Students see this ranking by first name and the last 4 characters of the roll number.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={thCls}>Rank</th>
                <th className={thCls}>Student</th>
                <th className={thCls}>Points</th>
                <th className={thCls}>Progress</th>
                <th className={thCls}>Finished</th>
                <th className={thCls}>Working time</th>
                <th className={thCls}>Badges</th>
              </tr>
            </thead>
            <tbody>
              {rep.rows.map((r) => (
                <tr key={r.studentId} className="border-t border-line">
                  <td className={`${tdCls} font-bold tabular-nums`}>{r.rank ?? "–"}</td>
                  <td className={tdCls}>
                    {r.name} <span className="text-xs text-muted">{r.rollNo}</span>
                  </td>
                  <td className={`${tdCls} tabular-nums`}>{r.points}</td>
                  <td className={tdCls}>
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-28 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={r.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${r.name} progress`}>
                        <div className="h-full bg-slate" style={{ width: `${r.progress}%` }} />
                      </div>
                      <span className="text-xs tabular-nums text-muted">{r.progress}%</span>
                    </div>
                  </td>
                  <td className={`${tdCls} tabular-nums`}>
                    {r.finished} / {rep.sets.length}
                  </td>
                  <td className={`${tdCls} tabular-nums`}>{r.finished ? duration(r.seconds) : "–"}</td>
                  <td className={tdCls}>{[r.gold && `Gold ×${r.gold}`, r.diamond && `Diamond ×${r.diamond}`, r.mastery && `Mastery ×${r.mastery}`].filter(Boolean).join(", ") || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
