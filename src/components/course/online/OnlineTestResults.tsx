"use client";

/** The teacher's view of one online test: who took it, the marks, the warnings log, and marking of the written answers. */
import { useCallback, useEffect, useState } from "react";
import { MathText } from "@/components/MathText";
import { attemptDetail, gradeAnswer, testResults, type AnswerRow, type EventRow, type ResultRow } from "@/lib/online-test-exam";

const STATE: Record<ResultRow["state"], string> = { not_started: "Not started", in_progress: "Writing now", paused: "Paused", submitted: "Submitted", blocked: "Blocked, marks locked" };
const EVENT: Record<string, string> = { head_out: "Head left the frame", object: "Object, another face or covered camera", voice: "Loud voice heard", window_left: "Left the exam window", device_lost: "Camera or microphone stopped", gaze_away: "Looked away from the screen", paste: "Tried to paste", started: "Started", resumed: "Resumed after pause", submitted: "Finished" };
const ACTION: Record<string, string> = { counted: "counted", warn: "WARNING", pause: "PAUSED 15 min", block: "BLOCKED", info: "" };
const when = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const btn = "min-h-9 rounded-lg border border-line px-3 py-1 text-xs font-bold hover:bg-mist dark:hover:bg-dark-bg";

function Detail({ attemptId, name, onDone }: { attemptId: string; name: string; onDone: () => void }) {
  const [d, setD] = useState<{ answers: AnswerRow[]; events: EventRow[]; state: string } | null>(null);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const load = useCallback(() => { void attemptDetail(attemptId).then((r) => (r.ok ? setD(r) : setMsg(r.error))); }, [attemptId]);
  useEffect(load, [load]);
  async function grade(a: AnswerRow) {
    const v = Number(marks[a.questionId]);
    const r = await gradeAnswer(attemptId, a.questionId, v);
    setMsg(r.ok ? "Marks saved." : r.error === "marks" ? `Marks must be from 0 to ${a.marks}.` : r.error);
    if (r.ok) load();
  }
  return (
    <div className="grid gap-4" data-testid="ot-detail">
      <button type="button" className="justify-self-start text-sm font-bold underline" onClick={onDone}>Back to results</button>
      <h3 className="text-lg font-black">{name}</h3>
      {msg && <p role="status" className="text-sm font-bold">{msg}</p>}
      {d && (<>
        <section aria-label="Warnings and events" className="rounded-2xl border border-line p-4">
          <h4 className="text-sm font-black">Event log (no picture, video or sound is stored)</h4>
          <ul className="mt-2 space-y-1 text-xs" data-testid="ot-events">{d.events.map((e, i) => (
            <li key={i} className={e.action === "block" || e.action === "pause" || e.action === "warn" ? "font-bold text-red-800" : ""}>{when(e.at)} · {EVENT[e.kind] ?? e.kind}{e.detail && e.kind !== "submitted" ? ` (${e.detail})` : ""} {ACTION[e.action] ? `· ${ACTION[e.action]}` : ""}</li>))}</ul>
        </section>
        <ol className="grid gap-3">{d.answers.map((a) => (
          <li key={a.questionId} className="rounded-2xl border border-line p-4 text-sm">
            <p className="font-semibold"><MathText text={a.text} /></p>
            {a.kind === "objective" ? (
              <p className="mt-1 text-xs">{a.answerIndex === null ? "Not answered." : `Chose ${"ABCD"[a.answerIndex]}.`} Correct: {a.correct === null ? "" : "ABCD"[a.correct]}. Marks: {a.awarded ?? 0} of {a.marks}.</p>
            ) : (<>
              <p className="mt-2 whitespace-pre-wrap rounded-lg bg-sand/30 p-2" data-testid="ot-student-answer">{a.answerText ?? "Not answered."}</p>
              {a.modelAnswer && <p className="mt-2 text-xs text-muted">Model answer: <MathText text={a.modelAnswer} /></p>}
              {a.answerText !== null && (
                <div className="mt-2 flex items-center gap-2 text-xs">
                  <label>Marks (0 to {a.marks}) <input type="number" min={0} max={a.marks} step={0.5} data-testid="ot-grade" value={marks[a.questionId] ?? a.awarded ?? ""} onChange={(e) => setMarks({ ...marks, [a.questionId]: e.target.value })} className="w-20 rounded-lg border border-line px-2 py-1" /></label>
                  <button type="button" className={btn} onClick={() => void grade(a)}>Save marks</button>
                </div>)}
            </>)}
          </li>))}</ol>
      </>)}
    </div>
  );
}

export function OnlineTestResults({ testId, title, onBack }: { testId: string; title: string; onBack: () => void }) {
  const [rows, setRows] = useState<ResultRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<ResultRow | null>(null);
  const load = useCallback(() => { void testResults(testId).then((r) => (r.ok ? (setRows(r.rows), setTotal(r.totalMarks)) : setErr(r.error))); }, [testId]);
  useEffect(load, [load]);
  if (open?.attemptId) return <Detail attemptId={open.attemptId} name={`${open.name} (${open.roll})`} onDone={() => { setOpen(null); load(); }} />;
  return (
    <div className="grid gap-4" data-testid="ot-results">
      <button type="button" className="justify-self-start text-sm font-bold underline" onClick={onBack}>Back to all online tests</button>
      <div className="flex items-center justify-between"><h3 className="text-lg font-black">{title}: results</h3><button type="button" className={btn} onClick={load}>Refresh</button></div>
      {err && <p role="alert" className="text-sm font-bold text-red-800">{err}</p>}
      {rows === null && !err && <p className="text-sm">Loading…</p>}
      {rows && (
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-sand/30 text-xs"><tr><th className="p-2">Roll</th><th className="p-2">Name</th><th className="p-2">Status</th><th className="p-2">Objective</th><th className="p-2">Written</th><th className="p-2">Total / {total}</th><th className="p-2">Warnings</th><th className="p-2" /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.roll + r.name} data-testid="ot-result-row" className="border-t border-line">
                <td className="p-2">{r.roll}</td><td className="p-2">{r.name}</td><td className="p-2">{STATE[r.state]}</td>
                <td className="p-2">{r.objective ?? "—"}</td><td className="p-2">{r.descriptive ?? (r.ungraded ? "to mark" : "—")}</td>
                <td className="p-2 font-bold">{r.attemptId ? Number(r.objective ?? 0) + Number(r.descriptive ?? 0) : "—"}{r.ungraded ? " *" : ""}</td>
                <td className={`p-2 ${r.events ? "font-bold text-red-800" : ""}`}>{r.events}</td>
                <td className="p-2">{r.attemptId && <button type="button" className={btn} onClick={() => setOpen(r)}>Open</button>}</td>
              </tr>))}</tbody>
          </table>
        </div>)}
      <p className="text-xs text-muted">* Written answers still to be marked. Objective questions are marked by the system. A blocked test keeps the marks from the answers given before it was blocked.</p>
    </div>
  );
}
