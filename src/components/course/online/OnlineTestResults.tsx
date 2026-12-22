"use client";

/** The teacher's view of one online test: who took it, the marks, the warnings log, and marking of the written answers. */
import { useCallback, useEffect, useState } from "react";
import { MathText } from "@/components/MathText";
import { aiCheckTest } from "@/lib/online-test-ai-check";
import { attemptDetail, gradeAnswer, releaseResult, testResults, type AnswerRow, type EventRow, type ResultRow } from "@/lib/online-test-exam";

const STATE: Record<ResultRow["state"], string> = { not_started: "Not started", in_progress: "Writing now", paused: "Paused", submitted: "Submitted", blocked: "Blocked, marks locked" };
const EVENT: Record<string, string> = { head_out: "Head left the frame", object: "Object, another face or covered camera", voice: "Loud voice heard", window_left: "Left the exam window", device_lost: "Camera or microphone stopped", gaze_away: "Looked away from the screen", paste: "Tried to paste", started: "Started", resumed: "Resumed after pause", submitted: "Finished" };
const ACTION: Record<string, string> = { counted: "counted", warn: "WARNING", pause: "PAUSED 15 min", block: "BLOCKED", info: "" };
const when = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const btn = "min-h-9 rounded-lg border border-line px-3 py-1 text-xs font-bold hover:bg-mist dark:hover:bg-dark-bg";

function Detail({ attemptId, name, onDone }: { attemptId: string; name: string; onDone: () => void }) {
  const [d, setD] = useState<{ answers: AnswerRow[]; events: EventRow[]; state: string; released: boolean } | null>(null);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const load = useCallback(() => { void attemptDetail(attemptId).then((r) => (r.ok ? setD(r as never) : setMsg(r.error))); }, [attemptId]);
  useEffect(load, [load]);
  const mark = (a: AnswerRow) => marks[a.questionId] ?? String(a.awarded ?? a.aiMarks ?? "");
  const comment = (a: AnswerRow) => note[a.questionId] ?? a.feedback ?? a.aiComment ?? "";
  async function confirm(a: AnswerRow) {
    const r = await gradeAnswer(attemptId, a.questionId, Number(mark(a)), comment(a));
    setMsg(r.ok ? "Marks confirmed." : `Marks must be from 0 to ${a.marks}.`);
    if (r.ok) load();
  }
  async function confirmAllAi() {
    if (!d) return;
    for (const a of d.answers.filter((x) => x.kind === "descriptive" && x.answerText !== null && x.awarded === null && x.aiMarks !== null)) await gradeAnswer(attemptId, a.questionId, a.aiMarks!, a.aiComment ?? "");
    setMsg("The AI's marks are confirmed for the answers you had not marked."); load();
  }
  async function release(on: boolean) {
    const r = await releaseResult(attemptId, on);
    setMsg(r.ok ? (on ? "Result released: the student can now see marks, correct answers and your comments." : "Result taken back from the student.") : r.error);
    if (r.ok) load();
  }
  const open = d?.answers.filter((x) => x.kind === "descriptive" && x.answerText !== null && x.awarded === null).length ?? 0;
  return (
    <div className="grid gap-4" data-testid="ot-detail">
      <button type="button" className="justify-self-start text-sm font-bold underline" onClick={onDone}>Back to results</button>
      <h3 className="text-lg font-black">{name}</h3>
      {msg && <p role="status" data-testid="ot-detail-msg" className="text-sm font-bold">{msg}</p>}
      {d && (<>
        <div className="flex flex-wrap items-center gap-2">
          {open > 0 && d.answers.some((x) => x.awarded === null && x.aiMarks !== null) && <button type="button" data-testid="ot-confirm-ai" className={btn} onClick={() => void confirmAllAi()}>Confirm the AI&apos;s marks for the {open} unmarked written answer{open === 1 ? "" : "s"}</button>}
          {!d.released ? <button type="button" data-testid="ot-release" className={btn} onClick={() => void release(true)}>Release the result to the student</button> : <button type="button" className={btn} onClick={() => void release(false)}>Take the result back</button>}
          <span className="text-xs text-muted">{d.released ? "The student can see this result." : "The student sees nothing until you release it."}</span>
        </div>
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
              <p className="mt-2 text-xs text-muted">Correct answer: <MathText text={a.modelAnswer} /></p>
              {a.aiMarks !== null && a.awarded === null && <p data-testid="ot-ai-proposal" className="mt-2 rounded-lg bg-violet-50 p-2 text-xs text-violet-950">The AI proposes <b>{a.aiMarks} of {a.marks}</b>: {a.aiComment}. This is a proposal; it counts only when you confirm it.</p>}
              {a.answerText !== null && (
                <div className="mt-2 grid gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <label>Marks (0 to {a.marks}) <input type="number" min={0} max={a.marks} step={0.5} data-testid="ot-grade" value={mark(a)} onChange={(e) => setMarks({ ...marks, [a.questionId]: e.target.value })} className="w-20 rounded-lg border border-line px-2 py-1" /></label>
                    <button type="button" data-testid="ot-confirm" className={btn} onClick={() => void confirm(a)}>{a.awarded === null ? "Confirm marks" : "Update marks"}</button>
                    {a.awarded !== null && <span className="font-bold text-green-800">Confirmed: {a.awarded}</span>}
                  </div>
                  <label className="grid gap-1">Comment or correction for the student (optional)
                    <textarea rows={2} value={comment(a)} maxLength={1000} onChange={(e) => setNote({ ...note, [a.questionId]: e.target.value })} className="rounded-lg border border-line p-2 text-sm" />
                  </label>
                </div>)}
            </>)}
          </li>))}</ol>
      </>)}
    </div>
  );
}

export function OnlineTestResults({ courseId, testId, title, onBack }: { courseId: string; testId: string; title: string; onBack: () => void }) {
  const [rows, setRows] = useState<ResultRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<ResultRow | null>(null);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  async function ai() {
    setBusy("The AI is reading the written answers…"); setMsg("");
    const r = await aiCheckTest(courseId, testId);
    setBusy("");
    setMsg(r.ok ? (r.proposed ? `The AI proposed marks for ${r.proposed} written answer${r.proposed === 1 ? "" : "s"}${r.left ? `, and left ${r.left} for you` : ""}. Open each student to review, change and confirm them.` : "There are no unmarked written answers for the AI to check.") : r.error);
    load();
  }
  async function releaseAll() {
    const ready = (rows ?? []).filter((r) => r.attemptId && !r.released && !r.ungraded && (r.state === "submitted" || r.state === "blocked"));
    for (const r of ready) await releaseResult(r.attemptId!, true);
    setMsg(ready.length ? `Released ${ready.length} result${ready.length === 1 ? "" : "s"}.` : "No result is ready: confirm the marks of the written answers first."); load();
  }
  const load = useCallback(() => { void testResults(testId).then((r) => (r.ok ? (setRows(r.rows), setTotal(r.totalMarks)) : setErr(r.error))); }, [testId]);
  useEffect(load, [load]);
  if (open?.attemptId) return <Detail attemptId={open.attemptId} name={`${open.name} (${open.roll})`} onDone={() => { setOpen(null); load(); }} />;
  return (
    <div className="grid gap-4" data-testid="ot-results">
      <button type="button" className="justify-self-start text-sm font-bold underline" onClick={onBack}>Back to all online tests</button>
      <div className="flex items-center justify-between"><h3 className="text-lg font-black">{title}: results</h3><button type="button" className={btn} onClick={load}>Refresh</button></div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" data-testid="ot-ai-check" disabled={!!busy} className={btn} onClick={() => void ai()}>Check written answers with AI</button>
        <button type="button" data-testid="ot-release-all" className={btn} onClick={() => void releaseAll()}>Release every result that is ready</button>
        <span className="text-xs text-muted">The AI only proposes marks. You review and confirm them, and students see nothing until you release.</span>
      </div>
      {busy && <p role="status" className="text-sm font-bold">{busy}</p>}
      {msg && <p role="status" data-testid="ot-results-msg" className="text-sm font-bold">{msg}</p>}
      {err && <p role="alert" className="text-sm font-bold text-red-800">{err}</p>}
      {rows === null && !err && <p className="text-sm">Loading…</p>}
      {rows && (
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full text-left text-sm">
            <thead className="bg-sand/30 text-xs"><tr><th className="p-2">Roll</th><th className="p-2">Name</th><th className="p-2">Status</th><th className="p-2">Objective</th><th className="p-2">Written</th><th className="p-2">Total / {total}</th><th className="p-2">Warnings</th><th className="p-2">Result</th><th className="p-2" /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.roll + r.name} data-testid="ot-result-row" className="border-t border-line">
                <td className="p-2">{r.roll}</td><td className="p-2">{r.name}</td><td className="p-2">{STATE[r.state]}</td>
                <td className="p-2">{r.objective ?? "—"}</td><td className="p-2">{r.descriptive ?? (r.ungraded ? "to mark" : "—")}</td>
                <td className="p-2 font-bold">{r.attemptId ? Number(r.objective ?? 0) + Number(r.descriptive ?? 0) : "—"}{r.ungraded ? " *" : ""}</td>
                <td className={`p-2 ${r.events ? "font-bold text-red-800" : ""}`}>{r.events}</td>
                <td className="p-2 text-xs">{r.attemptId ? (r.released ? "Released" : r.ungraded ? "To mark" : "Ready") : ""}</td>
                <td className="p-2">{r.attemptId && <button type="button" className={btn} onClick={() => setOpen(r)}>Open</button>}</td>
              </tr>))}</tbody>
          </table>
        </div>)}
      <p className="text-xs text-muted">* Written answers still to be marked. Objective questions are marked by the system. A blocked test keeps the marks from the answers given before it was blocked.</p>
    </div>
  );
}
