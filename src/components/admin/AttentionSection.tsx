"use client";

/** Students who need attention (DA-24 to DA-28): rule-based list, plan with optional AI draft, approval and teacher requests, follow-up. Admin only. */
import { useCallback, useEffect, useState } from "react";
import { CASE_STATUS_LABEL, CATEGORY_LABEL, approveCase, attentionCases, closeCase, draftAttention, refreshAttention, type AttentionCase } from "@/lib/attention";
import { Empty, btn, card, input, quiet } from "./ui";

function Case({ c, onChanged, fail }: { c: AttentionCase; onChanged: () => void; fail: (e: unknown) => void }) {
  const [open, setOpen] = useState(c.status === "proposed");
  const weak = c.evidence.subjects.filter((s) => s.weak || c.category === "attendance");
  const [plan, setPlan] = useState(c.plan);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [mentor, setMentor] = useState(c.mentor);
  const [counselling, setCounselling] = useState(c.counselling);
  const [ai, setAi] = useState(c.aiUsed);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState("");
  const editable = c.status === "proposed" || c.status === "approved";
  const askAi = async () => {
    setBusy(true); setInfo("");
    try {
      const d = await draftAttention(c.id);
      setPlan(d.plan); setMentor(d.mentor); setCounselling(d.counselling); setAi(true);
      const n: Record<string, string> = {};
      for (const x of d.notes) { const s = c.evidence.subjects.find((y) => y.code.toLowerCase() === x.code.toLowerCase()); if (s) n[s.courseId] = x.note; }
      setNotes(n); setInfo("Draft ready. Read it, edit it and approve it. It was made from numbers only, with no name or roll number.");
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const approve = async () => {
    setBusy(true);
    try {
      const reqs = weak.map((s) => ({ courseId: s.courseId, note: (notes[s.courseId] ?? "").trim() })).filter((r) => r.note);
      const n = await approveCase(c.id, plan, reqs, mentor, counselling, ai);
      setInfo(`Approved. ${n} request${n === 1 ? "" : "s"} sent to teachers.`); onChanged();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <li className={card}>
      <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span><span className="font-bold">{c.name}</span> <span className="text-sm text-muted">({c.roll})</span></span>
        <span className="text-xs font-semibold"><span className="rounded-full bg-mist px-2.5 py-0.5">{CATEGORY_LABEL[c.category]}</span> <span className="ml-1 rounded-full bg-sand/50 px-2.5 py-0.5 text-clay">{CASE_STATUS_LABEL[c.status]}</span></span>
      </button>
      {open && (
        <div className="mt-3 space-y-3 text-sm">
          <table className="w-full text-left text-xs">
            <thead><tr className="text-muted"><th className="py-1">Subject</th><th>Percentile</th><th>Attendance</th><th>Tests</th><th>Assignments</th></tr></thead>
            <tbody>{c.evidence.subjects.map((s) => (
              <tr key={s.courseId} className={s.weak ? "font-semibold text-rose" : ""}><td className="py-1">{s.code} {s.name}</td><td>{s.percentile ?? "–"}</td><td>{s.attendance ?? "–"}%</td><td>{s.tests ?? "–"}%</td><td>{s.assignments ?? "–"}%</td></tr>
            ))}</tbody>
          </table>
          {c.now && c.baseline != null && <p className="text-xs text-muted">Combined percentile {c.baseline} when found, {c.now.combined ?? "–"} now. Attendance now {c.now.attendance ?? "–"}%.</p>}
          {editable ? (
            <>
              <label className="block text-xs font-bold">Support plan
                <textarea value={plan} onChange={(e) => setPlan(e.target.value)} rows={3} maxLength={3000} className={`${input} mt-1 w-full font-normal`} />
              </label>
              {weak.map((s) => {
                const sent = c.requests.find((r) => r.courseId === s.courseId && r.status === "sent");
                const done = c.requests.filter((r) => r.courseId === s.courseId && r.status !== "sent");
                return (
                  <div key={s.courseId} className="rounded-lg bg-mist p-3">
                    <p className="text-xs font-bold">Request to the teacher of {s.code}</p>
                    {sent ? <p className="mt-1 text-xs text-muted">Sent: {sent.note}</p> : (
                      <textarea value={notes[s.courseId] ?? ""} onChange={(e) => setNotes({ ...notes, [s.courseId]: e.target.value })} rows={2} maxLength={1000} placeholder="Leave empty to send no request for this subject." className={`${input} mt-1 w-full`} />
                    )}
                    {done.map((r) => <p key={r.id} className="mt-1 text-xs"><b>{r.teacher}</b> {r.status === "accepted" ? "accepted" : "declined"}{r.reply ? `: ${r.reply}` : ""}</p>)}
                  </div>
                );
              })}
              <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                <label><input type="checkbox" checked={mentor} onChange={(e) => setMentor(e.target.checked)} /> Meet a mentor</label>
                <label><input type="checkbox" checked={counselling} onChange={(e) => setCounselling(e.target.checked)} /> Offer counselling</label>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={quiet} disabled={busy} onClick={askAi}>Draft with AI</button>
                <button type="button" className={btn} disabled={busy || plan.trim() === ""} onClick={approve}>{c.status === "approved" ? "Send new requests" : "Approve and send"}</button>
                <button type="button" className={quiet} disabled={busy} onClick={async () => { try { await closeCase(c.id, c.status === "proposed" ? "Not needed" : "Closed by the department", c.status === "proposed"); onChanged(); } catch (e) { fail(e); } }}>{c.status === "proposed" ? "Dismiss" : "Close case"}</button>
              </div>
            </>
          ) : <p className="text-xs text-muted">{c.closedReason}{c.plan ? ` Plan was: ${c.plan}` : ""}</p>}
          {info && <p role="status" className="text-xs text-deep-sage">{info}</p>}
        </div>
      )}
    </li>
  );
}

export function AttentionSection({ dept, year }: { dept: string; year: string | null }) {
  const [cases, setCases] = useState<AttentionCase[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const load = useCallback(async () => { if (!year) return; try { setCases(await attentionCases(dept, year)); } catch (e) { fail(e); } }, [dept, year]);
  useEffect(() => { void load(); }, [load]);
  if (!year) return <Empty>Choose an academic year first.</Empty>;
  const groups = [["To review", cases.filter((c) => c.status === "proposed")], ["Being followed", cases.filter((c) => c.status === "approved")], ["Closed", cases.filter((c) => c.status === "closed" || c.status === "dismissed")]] as const;
  return (
    <div className="space-y-4">
      <div className={card}>
        <p className="text-sm">Finds students who are weak in a subject (below the slow percentile), weak in two or more, or have low attendance. Nothing is sent until you approve a plan. Students never see these cases.</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className={btn} disabled={busy} onClick={async () => { setBusy(true); setError(""); try { const r = await refreshAttention(dept, year); setInfo(`${r.new ?? 0} new, ${r.recovered ?? 0} recovered.`); await load(); } catch (e) { fail(e); } finally { setBusy(false); } }}>Find students who need attention</button>
          {info && <span role="status" className="text-sm text-deep-sage">{info}</span>}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose">{error}</p>}
      {cases.length === 0 ? <Empty>No cases yet. Press the button to look for students who need attention.</Empty> : groups.map(([title, list]) => list.length > 0 && (
        <section key={title}><h3 className="mb-2 font-bold">{title} ({list.length})</h3><ul className="space-y-3">{list.map((c) => <Case key={c.id + c.status} c={c} onChanged={load} fail={fail} />)}</ul></section>
      ))}
    </div>
  );
}
