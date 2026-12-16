"use client";

/** Assessment quality: how well each test's questions hang together, and how much students gain from practice. Figures are for the teacher's own use. */
import { useEffect, useMemo, useState } from "react";
import type { Course, WorkspaceState } from "@/lib/store";
import { cronbachAlpha, gainWords, reliabilityNote } from "@/lib/assessment-quality";
import { getSupabaseClient } from "@/lib/supabase";
import { QuestionDifficulty } from "./QuestionDifficulty";

interface Row { id: string; title: string; date: string; kind: string; students: number; items: number; alpha: number | null }
interface Gain { ok: boolean; enough?: boolean; students: number; using: number; meanFirst?: number; meanLatest?: number; gain?: number; high?: number; medium?: number; low?: number }

export function assessmentRows(state: WorkspaceState, courseId: string): Row[] {
  const rows: Row[] = [];
  for (const s of state.caSessions.filter((x) => x.courseId === courseId && x.state === "completed")) {
    const parts = state.caParticipants.filter((p) => p.sessionId === s.id);
    const resp = state.caResponses.filter((r) => r.sessionId === s.id);
    const matrix = parts.map((p) => s.questionIds.map((q) => (resp.find((r) => r.studentId === p.studentId && r.questionId === q)?.isCorrect ? 1 : 0)));
    rows.push({ id: s.id, title: s.title || "Continuous assessment", date: s.date, kind: "Live questions", students: parts.length, items: s.questionIds.length, alpha: cronbachAlpha(matrix) });
  }
  for (const t of state.tests.filter((x) => x.courseId === courseId && !x.forStudentIds && x.items.length >= 2)) {
    const marks = state.testMarks.filter((m) => m.testId === t.id && m.itemId !== "total");
    const byStudent = new Map<string, Map<string, number>>();
    for (const m of marks) (byStudent.get(m.studentId) ?? byStudent.set(m.studentId, new Map()).get(m.studentId)!).set(m.itemId, m.marksObtained);
    const matrix = [...byStudent.values()].filter((v) => t.items.every((i) => v.has(i.id))).map((v) => t.items.map((i) => v.get(i.id) ?? 0));
    rows.push({ id: t.id, title: t.name, date: t.date, kind: "Test", students: matrix.length, items: t.items.length, alpha: cronbachAlpha(matrix) });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

const tone = (l: string) => (l === "Good" ? "bg-sage-tint text-deep-sage" : l === "Acceptable" ? "bg-sky-tint text-sky" : l === "Not enough data" ? "bg-mist text-muted" : "bg-peach-tint text-rose");

export function AssessmentQuality({ course, state }: { course: Course; state: WorkspaceState }) {
  const rows = useMemo(() => assessmentRows(state, course.id), [state, course.id]);
  const [gain, setGain] = useState<Gain | null>(null);
  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return;
    void sb.rpc("practice_gain", { p_course: course.id }).then(({ data }) => { const g = data as Gain | null; setGain(g && g.ok ? g : null); });
  }, [course.id]);
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="text-lg font-bold">Do the questions work together?</h2>
        <p className="text-sm text-muted">Reliability (KR-20, or Cronbach&apos;s alpha for marks) shows whether the questions in one test measure the same thing. About 0.7 or more is good for class use. It is not a judgement of the students, and short tests naturally score lower.</p>
        {rows.length === 0 ? <p className="text-sm text-muted">No finished live assessments or tests with question-wise marks yet.</p> : (
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-sm">
              <thead className="bg-mist text-xs text-muted"><tr><th className="px-3 py-2">Assessment</th><th className="px-3 py-2">Students</th><th className="px-3 py-2">Questions</th><th className="px-3 py-2">Reliability</th><th className="px-3 py-2">In words</th></tr></thead>
              <tbody className="divide-y divide-line">
                {rows.map((r) => {
                  const n = reliabilityNote(r.alpha, r.items);
                  return (
                    <tr key={r.id}>
                      <td className="px-3 py-2"><b>{r.title}</b><div className="text-xs text-muted">{r.kind} · {r.date}</div></td>
                      <td className="px-3 py-2">{r.students}</td><td className="px-3 py-2">{r.items}</td>
                      <td className="px-3 py-2 font-bold">{n.value === null ? "—" : n.value.toFixed(2)}</td>
                      <td className="px-3 py-2"><span className={`rounded px-2 py-0.5 text-xs font-bold ${tone(n.label)}`}>{n.label}</span><div className="mt-1 text-xs text-muted">{n.advice}</div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <QuestionDifficulty courseId={course.id} />
      <section className="space-y-2">
        <h2 className="text-lg font-bold">Learning gain from practice</h2>
        <p className="text-sm text-muted">Normalised gain is the share of the possible improvement that happened: from 40% to 70% is half of the 60 points left to gain (0.5). 0.7 or more is a high gain, 0.3 to 0.7 medium. Students practise on different questions each time, so read this as a sign of progress, not a measured exam result. Shown for the class only, and only when at least 5 students have two finished practice sets.</p>
        {!gain ? <p className="text-sm text-muted">Practice figures are not available yet.</p> : !gain.enough ? (
          <p className="text-sm text-muted">{gain.using} student{gain.using === 1 ? "" : "s"} used practice so far; {gain.students} with two finished sets. The class figure appears at 5.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-4">
            <Tile label="First practice set" value={`${gain.meanFirst}%`} />
            <Tile label="Latest practice set" value={`${gain.meanLatest}%`} />
            <Tile label="Average gain" value={`${gain.gain} (${gainWords(gain.gain ?? null)})`} />
            <Tile label="High / medium / low" value={`${gain.high} / ${gain.medium} / ${gain.low}`} />
          </div>
        )}
      </section>
    </div>
  );
}
const Tile = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-xl bg-mist p-4 dark:bg-dark-bg"><p className="text-xs font-bold text-muted">{label}</p><p className="mt-1 text-xl font-black">{value}</p></div>
);
