"use client";

/** Awards a collaborator gives to students. They show beside the student's name on the course leaderboard. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Award, Trash2 } from "lucide-react";
import { collabAwards, collabRoster, giveAward, takeBackAward, type GivenAward } from "@/lib/collab";

const input = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";

export function AwardsTab({ courseId }: { courseId: string }) {
  const [roster, setRoster] = useState<{ id: string; name: string; rollNo: string }[]>([]);
  const [given, setGiven] = useState<GivenAward[] | null>(null);
  const [q, setQ] = useState("");
  const [student, setStudent] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    try {
      const [r, g] = await Promise.all([collabRoster(courseId), collabAwards(courseId)]);
      setRoster(r);
      setGiven(g);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [courseId]);
  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => roster.filter((s) => !q.trim() || `${s.name} ${s.rollNo}`.toLowerCase().includes(q.trim().toLowerCase())), [roster, q]);

  async function give(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setDone("");
    if (!student) return setError("Choose a student.");
    setBusy(true);
    try {
      await giveAward(courseId, student, title.trim(), note.trim());
      setDone(`Awarded to ${roster.find((s) => s.id === student)?.name ?? "the student"}.`);
      setTitle(""); setNote("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-5">
      <form onSubmit={give} className="space-y-3 rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
        <h2 className="flex items-center gap-2 text-base font-bold"><Award className="h-4 w-4" aria-hidden /> Give an award</h2>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a student by name or roll number" aria-label="Find a student" className={input} />
        <select value={student} onChange={(e) => setStudent(e.target.value)} size={Math.min(6, Math.max(2, shown.length))} aria-label="Student" className={input}>
          {shown.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.rollNo})</option>)}
        </select>
        <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Award title, for example Best circuit design" aria-label="Award title" minLength={2} maxLength={60} className={input} />
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="A line about why (optional)" aria-label="Why" maxLength={300} className={input} />
        <p className="text-xs text-muted">The award appears next to the student&apos;s name on the leaderboard, with your name and organisation.</p>
        {error && <p role="alert" className="text-sm text-rose">{error}</p>}
        {done && <p role="status" className="text-sm font-semibold text-deep-sage">{done}</p>}
        <div className="flex justify-end"><button type="submit" disabled={busy} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Give award"}</button></div>
      </form>
      <div>
        <h3 className="mb-2 text-sm font-bold">Awards you have given</h3>
        {given === null ? <p className="text-sm text-muted">Loading…</p> : given.length === 0 ? <p className="text-sm text-muted">None yet.</p> : (
          <ul className="space-y-2">
            {given.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white p-3 text-sm dark:bg-dark-card">
                <div className="min-w-0 flex-1"><strong>{a.title}</strong> to {a.student} ({a.rollNo}){a.note ? <span className="block text-xs text-muted">{a.note}</span> : null}</div>
                <button type="button" aria-label={`Take back ${a.title}`} className="rounded-lg border border-line px-3 py-1.5 hover:bg-mist" onClick={async () => { if (window.confirm("Take this award back?")) { await takeBackAward(a.id).catch(() => undefined); void load(); } }}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
