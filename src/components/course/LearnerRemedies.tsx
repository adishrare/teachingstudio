"use client";

/** Slow and fast learners from assignments and CA (AS-37 to AS-39), and AI remedies for the slow ones (AS-40). */
import { useMemo, useState } from "react";
import { HeartHandshake } from "lucide-react";
import { studentSummaries } from "@/lib/performance";
import { remedialAssignment, remedyRequest, weakSpots, type RemedyDraft } from "@/lib/remedies";
import { AssignmentAiError, draftRemedies } from "@/lib/assignment-ai";
import type { Course, WorkspaceState } from "@/lib/store";

export function LearnerLists({ course, state }: { course: Course; state: WorkspaceState }) {
  const rows = useMemo(() => studentSummaries(state, course), [state, course]);
  const has = (s: (typeof rows)[number], l: string) => s.labels.includes(l);
  const lists: { title: string; names: string[] }[] = [
    { title: "Consistently slow (assignments and CA)", names: rows.filter((r) => has(r, "Consistently slow")).map((r) => r.student.name) },
    { title: "Slow in assignments only", names: rows.filter((r) => has(r, "Slow learner (assignments)")).map((r) => r.student.name) },
    { title: "Slow in CA only", names: rows.filter((r) => has(r, "Slow learner (CA)")).map((r) => r.student.name) },
    { title: "Consistently fast (assignments and CA)", names: rows.filter((r) => has(r, "Consistently fast")).map((r) => r.student.name) },
    { title: "Fast in assignments only", names: rows.filter((r) => has(r, "Fast learner (assignments)")).map((r) => r.student.name) },
    { title: "Fast in CA only", names: rows.filter((r) => has(r, "Fast learner (CA)")).map((r) => r.student.name) },
  ];
  const unclassified = rows.filter((r) => r.assignmentRolling.status === "not yet classified").length;
  return (
    <section aria-label="Slow and fast learners" className="rounded-xl border border-mist p-4 text-xs space-y-2 dark:border-dark-bg">
      <h3 className="text-sm font-bold">Slow and fast learners</h3>
      <p className="text-muted">
        From the mean of each student&apos;s last 3 assignments (slow below 40%, fast from 80%), checked against Continuous Assessment. A student needs 2 published assignments to be classified; {unclassified} not yet classified.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {lists.map((l) => (
          <div key={l.title} className="rounded-lg bg-mist/50 p-2.5 dark:bg-dark-bg">
            <p className="font-bold">
              {l.title}: {l.names.length}
            </p>
            <p className="text-muted">{l.names.length ? l.names.join(", ") : "None"}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function RemediesSection({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void }) {
  const spots = useMemo(() => weakSpots(state, course), [state, course]);
  const topics = useMemo(() => state.topics.filter((t) => t.courseId === course.id && t.kind !== "lab").map((t) => ({ id: t.id, title: t.title })), [state.topics, course.id]);
  const [drafts, setDrafts] = useState<Record<string, RemedyDraft>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const sentTo = (studentId: string, co: string) =>
    state.assignments.some((a) => a.courseId === course.id && a.mode === "remedial" && a.title === `Remedial: ${co} practice` && state.assignmentTargets.some((t) => t.assignmentId === a.id && t.studentId === studentId) && assignmentIsRecent(a.releaseAt));

  async function draftAll() {
    const todo = spots.filter((w) => !drafts[w.studentId]);
    if (!todo.length) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await draftRemedies({ courseId: course.id, ...remedyRequest(todo, topics) });
      const next = { ...drafts };
      for (const d of r.remedies) next[todo[d.i]!.studentId] = d;
      setDrafts(next);
      setNote({ type: "ok", text: `Drafted ${r.remedies.length} remed${r.remedies.length === 1 ? "y" : "ies"}${r.missing.length ? `; ${r.missing.length} could not be drafted, try again` : ""}. Read each one, untick any question you do not want, then send it.` });
    } catch (e) {
      setNote({ type: "err", text: e instanceof AssignmentAiError ? e.message : "The AI could not do that." });
    } finally {
      setBusy(false);
    }
  }

  function send(studentId: string) {
    const w = spots.find((x) => x.studentId === studentId);
    const d = drafts[studentId];
    if (!w || !d) return;
    const kept = { ...d, practice: d.practice.filter((_, i) => !off[`${studentId}:${i}`]) };
    const made = remedialAssignment(course, w, kept, state);
    if (!made) return setNote({ type: "err", text: "Keep at least one practice question." });
    onUpdateState({ ...state, assignments: [...state.assignments, made.assignment], assignmentTargets: [...state.assignmentTargets, ...made.targets] });
    setNote({ type: "ok", text: `Sent “${made.assignment.title}” to ${w.name}. It is open now and due in 7 days; you can change that under Assignments.` });
  }

  return (
    <section aria-label="Remedies for slow learners" className="rounded-xl border border-mist p-4 text-xs space-y-3 dark:border-dark-bg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <HeartHandshake className="h-4 w-4 text-slate" /> Remedies for slow learners
        </h3>
        <button type="button" disabled={busy || spots.every((w) => drafts[w.studentId])} onClick={() => void draftAll()} className="rounded-lg bg-slate px-3 py-1.5 font-bold text-white disabled:opacity-40">
          {busy ? "Drafting…" : "Draft remedies with AI"}
        </button>
      </div>
      <p className="text-muted">
        For each slow learner: their weakest CO and Bloom&apos;s level, the idea likely missed, practice questions at that level, and topics to revisit. Consistently slow students come first. Nothing is sent until you send it, and the AI never sees names.
      </p>
      {note && (
        <p role="status" className={`rounded-lg px-3 py-2 font-bold ${note.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>
          {note.text}
        </p>
      )}
      {spots.length === 0 ? (
        <p>No slow learners yet. Students are classified once they have 2 published assignments (or 3 CA sessions).</p>
      ) : (
        <ul className="space-y-3">
          {spots.map((w) => {
            const d = drafts[w.studentId];
            return (
              <li key={w.studentId} className="rounded-lg border border-mist p-3 dark:border-dark-bg">
                <p className="font-bold">
                  {w.name} {w.consistentlySlow && <span className="ml-1 rounded-full bg-peach-tint px-2 py-0.5 text-rose">Consistently slow</span>}
                </p>
                <p className="text-muted">
                  Weakest: {w.coCode} ({w.coPct}%){w.bloom ? ` · Bloom's level ${w.bloom}` : ""}
                </p>
                {d && (
                  <div className="mt-2 space-y-2">
                    <p>
                      <strong>Idea likely missed:</strong> {d.idea}
                    </p>
                    <ul className="space-y-1">
                      {d.practice.map((p, i) => (
                        <li key={i}>
                          <label className="flex items-start gap-2">
                            <input type="checkbox" checked={!off[`${w.studentId}:${i}`]} onChange={(e) => setOff((o) => ({ ...o, [`${w.studentId}:${i}`]: !e.target.checked }))} />
                            <span>
                              {p.q} <span className="text-muted">({p.m}m)</span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    {d.revisit.length > 0 && <p><strong>Revisit:</strong> {d.revisit.map((id) => topics.find((t) => t.id === id)?.title).filter(Boolean).join("; ")}</p>}
                    {sentTo(w.studentId, w.coCode) ? (
                      <p className="font-bold text-deep-sage">Already sent as a Remedial assignment.</p>
                    ) : (
                      <button type="button" onClick={() => send(w.studentId)} className="rounded-lg bg-sage px-3 py-1.5 font-bold text-white">
                        Send as Remedial assignment to {w.name}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** A remedial assignment sent within the last 14 days counts as already sent. */
function assignmentIsRecent(releaseAt: string): boolean {
  const t = new Date(releaseAt).getTime();
  return Number.isFinite(t) && Date.now() - t < 14 * 86400000;
}
