"use client";

/** The teacher's switch for "Ask my course" and the week's most frequent questions (AK-4, AK-5). */
import { useCallback, useEffect, useState } from "react";
import { setPracticeEnabled } from "@/lib/practice";
import { askStatus, saveAskSettings, topAsked, type AskStatus, type TopAsk } from "@/lib/ask-course";

export function AskCourseCard({ courseId }: { courseId: string }) {
  const [st, setSt] = useState<AskStatus | null>(null);
  const [top, setTop] = useState<TopAsk | null>(null);
  const [hours, setHours] = useState("3");
  const [msg, setMsg] = useState("");
  const load = useCallback(() => { void askStatus(courseId).then(setSt); void topAsked(courseId, 7).then(setTop); }, [courseId]);
  useEffect(() => { load(); }, [load]);
  if (!st) return null;
  const save = async (enabled: boolean, off: Date | null, note: string) => { try { await saveAskSettings(courseId, enabled, off); setMsg(note); load(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } };
  return (
    <section aria-label="Ask my course" className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card" data-testid="ask-card">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-bold">Ask my course</h3>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.available ? "bg-sage-tint text-deep-sage" : "bg-sand/50 text-clay"}`}>{st.available ? "On for students" : st.enabled ? "Paused for a test" : "Off"}</span>
        <button type="button" className="rounded-lg border border-line px-3 py-1 font-semibold hover:bg-mist" onClick={() => void save(!st.enabled, null, st.enabled ? "Switched off." : "Switched on.")}>{st.enabled ? "Switch off" : "Switch on"}</button>
        {st.enabled && (
          <span className="flex items-center gap-1">
            <label className="text-xs">Pause for <input type="number" min={1} max={72} value={hours} onChange={(e) => setHours(e.target.value)} className="mx-1 w-14 rounded-lg border border-line px-2 py-1" /> hours</label>
            <button type="button" className="rounded-lg border border-line px-3 py-1 font-semibold hover:bg-mist" onClick={() => void save(true, new Date(Date.now() + Math.min(72, Math.max(1, Number(hours) || 1)) * 3600e3), "Paused for the test.")}>Pause</button>
            {st.offUntil && new Date(st.offUntil) > new Date() && <button type="button" className="rounded-lg border border-line px-3 py-1 font-semibold hover:bg-mist" onClick={() => void save(true, null, "Resumed.")}>Resume now</button>}
          </span>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">Students get answers only from your visible notes, approved class notes and your forum answers, with the source. It never gives marks or answers an open assignment. No student names are kept with the questions.</p>
      <p className="mt-2 text-xs text-muted">Student practice (the Practice tab) is paid for by the student&apos;s own credits, never yours, and never changes marks. During a test you can switch it off:
        <button type="button" className="ml-2 rounded-lg border border-line px-2 py-0.5 font-semibold hover:bg-mist" onClick={async () => { try { await setPracticeEnabled(courseId, false); setMsg("Practice switched off for this course."); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } }}>Switch practice off</button>
        <button type="button" className="ml-1 rounded-lg border border-line px-2 py-0.5 font-semibold hover:bg-mist" onClick={async () => { try { await setPracticeEnabled(courseId, true); setMsg("Practice switched on for this course."); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } }}>Switch on</button></p>
      {msg && <p role="status" className="mt-1 text-xs text-deep-sage">{msg}</p>}
      {top && top.total > 0 && (
        <div className="mt-3">
          <p className="font-semibold">Last 7 days: {top.total} question{top.total === 1 ? "" : "s"}, {top.notCovered} not covered by your material.</p>
          {top.words.length > 0 && <p className="mt-1 text-xs text-muted">Words that come up most: {top.words.map((w) => `${w.word} (${w.count})`).join(", ")}</p>}
          <ul className="mt-2 list-inside list-disc space-y-0.5">{top.questions.slice(0, 8).map((x) => <li key={x.question}>{x.question} <span className="text-xs text-muted">×{x.count}{x.covered ? "" : ", not covered"}</span></li>)}</ul>
        </div>
      )}
    </section>
  );
}
