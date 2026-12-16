"use client";

/** "Ask my course" (AK-1, AK-2, AK-3): answers come only from the course's own material, always with the source. */
import { useEffect, useState } from "react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { askCourse, askStatus, type AskReply, type AskStatus } from "@/lib/ask-course";

interface Turn { q: string; r?: AskReply; err?: string }

export function AskPanel({ courseId, onForum }: { courseId: string; onForum?: () => void }) {
  const [st, setSt] = useState<AskStatus | null | undefined>(undefined);
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void askStatus(courseId).then(setSt).catch(() => setSt(null)); }, [courseId]);
  async function send() {
    const text = q.trim();
    if (text.length < 3 || busy) return;
    setBusy(true); setQ("");
    const i = turns.length;
    setTurns((t) => [...t, { q: text }]);
    try {
      const r = await askCourse(courseId, text);
      setTurns((t) => t.map((x, j) => (j === i ? { ...x, r } : x)));
      void askStatus(courseId).then(setSt);
    } catch (e) { setTurns((t) => t.map((x, j) => (j === i ? { ...x, err: e instanceof Error ? e.message : String(e) } : x))); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-4">
      <PanelHeader title="Ask my course" note="Answers come only from this course's notes, class notes and your teacher's forum answers, and each one shows where it came from. It does not give marks or answer open assignments." />
      {st === undefined && <p className="text-sm text-muted">Loading…</p>}
      {st === null && <EmptyNote>Ask my course is not available for this course.</EmptyNote>}
      {st && !st.available && <EmptyNote>{st.enabled ? "Ask my course is paused for now, for example during a test. It will be back soon." : "Your teacher has switched Ask my course off for this course."}</EmptyNote>}
      {st?.available && (
        <>
          <ul className="space-y-4" aria-live="polite">
            {turns.map((t, i) => (
              <li key={i} className="space-y-2">
                <p className="ml-auto max-w-[85%] rounded-2xl bg-slate px-4 py-2 text-sm text-white">{t.q}</p>
                <div className="max-w-[92%] rounded-2xl border border-line bg-mist p-4 text-sm">
                  {t.err ? <span className="text-rose">{t.err}</span> : !t.r ? <span className="text-muted">Looking through the course material…</span> : t.r.refused ? <span>{t.r.message}</span> : (
                    <>
                      <p className="whitespace-pre-wrap">{t.r.answer}</p>
                      {t.r.covered && t.r.sources && t.r.sources.length > 0 && <p className="mt-2 text-xs text-muted">Source: {t.r.sources.map((s) => `${s.title} (${s.type})`).join("; ")}</p>}
                      {t.r.covered === false && <p className="mt-2 text-xs">You can ask it in the forum for your teacher. <button type="button" className="font-semibold underline" onClick={onForum}>Open the forum</button></p>}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} aria-label="Your question" placeholder="Ask about a topic in this course" className="min-w-0 flex-1 rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg" />
            <button type="submit" disabled={busy || q.trim().length < 3} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Ask</button>
          </form>
          <p className="text-xs text-muted">{st.left} question{st.left === 1 ? "" : "s"} left today. Your name is not sent to the AI.</p>
        </>
      )}
    </div>
  );
}
