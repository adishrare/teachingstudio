"use client";

/** Practice (decided 2026-12-16): extra practice only. It never changes marks and never replaces an official test or assignment. */
import { useCallback, useEffect, useState } from "react";
import { gainWords, practiceProgress } from "@/lib/assessment-quality";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import {
  getPracticeSet, orderPack, practiceHistory, practiceMessage, practiceTargets, startAiPractice, startBankPractice, submitPractice, walletBalance, walletOrders, walletPacks,
  type HistoryRow, type OrderRow, type Pack, type PracticeSet, type Targets, type Wallet,
} from "@/lib/practice";
import { startAdaptivePractice } from "@/lib/calibration";

export function PracticePanel({ courseId }: { courseId: string }) {
  const [w, setW] = useState<Wallet | null | undefined>(undefined);
  const [t, setT] = useState<Targets | null>(null);
  const [hist, setHist] = useState<HistoryRow[]>([]);
  const [packs, setPacks] = useState<Pack[]>([]);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [n, setN] = useState(5);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [set, setSet] = useState<PracticeSet | null>(null);
  const [ans, setAns] = useState<number[]>([]);
  const refresh = useCallback(async () => {
    const [a, b, c, d, e] = await Promise.all([walletBalance(), practiceTargets(courseId), practiceHistory(courseId), walletPacks(), walletOrders()]);
    setW(a); setT(b); setHist(c); setPacks(d); setOrders(e);
  }, [courseId]);
  useEffect(() => { void refresh(); }, [refresh]);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  async function open(id: string) { const s = await getPracticeSet(id); if (s) { setSet(s); setAns(s.answers ?? []); } }
  async function go(fresh: boolean) {
    setBusy(true); setMsg("");
    // Questions from the teacher are picked to suit the student (migration 074); if that is not installed yet the plain random set is used.
    let r = fresh ? await startAiPractice(courseId, picked, n) : await startAdaptivePractice(courseId, picked, n);
    if (!fresh && r.error === "failed") r = await startBankPractice(courseId, picked, n);
    setBusy(false);
    if (r.error) { setMsg(practiceMessage(r.error)); return; }
    if (r.id) await open(r.id);
    void refresh();
  }
  async function finish() {
    if (!set) return;
    setBusy(true);
    const s = await submitPractice(set.id, set.questions.map((_, i) => (Number.isInteger(ans[i]) ? ans[i]! : -1)));
    setBusy(false);
    if (s) setSet(s); else setMsg("Your answers could not be saved. Please try again.");
    void refresh();
  }

  if (w === undefined) return <p className="text-sm text-muted">Loading…</p>;
  if (w === null) return <EmptyNote>Practice is not available here.</EmptyNote>;

  if (set) {
    const done = set.submitted;
    return (
      <div className="space-y-4">
        <PanelHeader title={done ? `Practice result: ${set.score} of ${set.questions.length}` : "Practice questions"} note="This is for your own practice. It does not change any marks." />
        <ol className="space-y-4">
          {set.questions.map((q, i) => (
            <li key={i} className="rounded-xl border border-line p-4 text-sm">
              <p className="font-semibold">{i + 1}. {q.text}</p>
              <div className="mt-2 space-y-1">
                {q.options.map((o, j) => (
                  <label key={j} className={`flex items-start gap-2 rounded-lg px-2 py-1 ${done && q.correct === j ? "bg-mint/30" : done && ans[i] === j ? "bg-rose/10" : ""}`}>
                    <input type="radio" name={`q${i}`} disabled={done} checked={ans[i] === j} onChange={() => setAns((a) => { const b = [...a]; b[i] = j; return b; })} />
                    <span>{o}</span>
                  </label>
                ))}
              </div>
              {done && q.explanation && <p className="mt-2 text-xs text-muted">{q.explanation}</p>}
            </li>
          ))}
        </ol>
        {msg && <p className="text-sm text-rose">{msg}</p>}
        <div className="flex gap-2">
          {!done && <button type="button" disabled={busy} onClick={() => void finish()} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Hand in practice</button>}
          <button type="button" onClick={() => { setSet(null); setMsg(""); }} className="rounded-lg border border-line px-4 py-2 text-sm">Back</button>
        </div>
      </div>
    );
  }

  const total = w.free + w.earned + w.purchased;
  const cos = t?.allCos ?? [];
  return (
    <div className="space-y-5">
      <PanelHeader title="Practice" note="Extra practice questions to build your understanding. They never change your marks and never replace a test or an assignment." />
      <section className="rounded-xl border border-line p-4 text-sm">
        <p className="font-semibold">Your practice credits: {total}</p>
        <p className="text-xs text-muted">{w.free} free this month (of {w.freeMonthly}), {w.earned} earned, {w.purchased} bought. Free credits start again each month. Your teacher&apos;s credits are never used.</p>
      </section>
      {t && !t.practiceOn && <EmptyNote>Your teacher has switched practice off for this course.</EmptyNote>}
      {t?.practiceOn && (
        <section className="space-y-3 text-sm">
          <h3 className="font-semibold">Choose what to practise</h3>
          {t.cos.length > 0 && <p className="text-xs text-muted">From your classroom answers, these outcomes may need more practice: {t.cos.slice(0, 3).map((c) => c.code).join(", ")}.</p>}
          <div className="flex flex-wrap gap-2">
            {cos.map((c) => (
              <button key={c.coId} type="button" aria-pressed={picked.includes(c.coId)} title={c.statement} onClick={() => toggle(c.coId)} className={`rounded-full border px-3 py-1 text-xs ${picked.includes(c.coId) ? "border-slate bg-slate text-white" : "border-line"}`}>{c.code}</button>
            ))}
            {t.cos.length > 0 && <button type="button" className="rounded-full border border-line px-3 py-1 text-xs underline" onClick={() => setPicked(t.cos.slice(0, 3).map((c) => c.coId))}>Pick the ones that need practice</button>}
          </div>
          <label className="flex items-center gap-2">Questions
            <select value={n} onChange={(e) => setN(Number(e.target.value))} className="rounded-lg border border-line bg-white px-2 py-1 dark:bg-dark-bg">{[3, 5, 8, 10].map((x) => <option key={x} value={x}>{x}</option>)}</select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void go(false)} className="rounded-lg bg-slate px-4 py-2 font-semibold text-white disabled:opacity-50">Questions from my teacher (free)</button>
            <button type="button" disabled={busy || total < n} onClick={() => void go(true)} className="rounded-lg border border-slate px-4 py-2 font-semibold disabled:opacity-50">Fresh questions ({n} credits)</button>
          </div>
          {msg && <p className="text-rose" role="status">{msg}</p>}
        </section>
      )}
      {hist.length > 0 && (
        <section className="text-sm">
          <h3 className="font-semibold">Your practice sets</h3>
          {(() => {
            const p = practiceProgress(hist);
            return p ? <p className="mt-1 rounded-lg bg-mist px-3 py-2 text-xs dark:bg-dark-bg">Your first finished set scored {p.first}% and your latest {p.latest}%{p.gain !== null ? ` (${gainWords(p.gain)}: you closed ${Math.round(Math.max(0, p.gain) * 100)}% of the gap to full marks)` : ""}. The questions differ each time, so it is a guide, not a grade.</p> : null;
          })()}
          <ul className="mt-2 space-y-1">
            {hist.map((h) => <li key={h.id}><button type="button" className="underline" onClick={() => void open(h.id)}>{new Date(h.at).toLocaleDateString()} · {h.source === "ai" ? "Fresh" : "Teacher's"} · {h.submitted ? `${h.score} of ${h.total}` : "not handed in"}</button></li>)}
          </ul>
        </section>
      )}
      {packs.length > 0 && (
        <section className="space-y-2 text-sm">
          <h3 className="font-semibold">Need more practice credits?</h3>
          <p className="text-xs text-muted">Small packs, bought once, with no auto-renewal. You also earn credits by handing in assignments on time (up to {w.earnCap} a month). Online payment is not switched on yet: when you ask for a pack, it stays pending until your institute confirms your payment.</p>
          <ul className="space-y-2">
            {packs.map((p) => (
              <li key={p.code} className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                <span>{p.label} · ₹{p.price}</span>
                <button type="button" className="rounded-lg border border-line px-3 py-1 text-xs" onClick={async () => { const r = await orderPack(p.code); setMsg(r.ok ? "Your request is noted. Credits are added after your institute confirms the payment." : r.error === "pending" ? "You already have pending requests." : "That did not work. Please try again."); void refresh(); }}>Ask for this pack</button>
              </li>
            ))}
          </ul>
          {orders.length > 0 && <p className="text-xs text-muted">Your requests: {orders.map((o) => `${o.questions} questions (${o.status})`).join("; ")}</p>}
        </section>
      )}
    </div>
  );
}
