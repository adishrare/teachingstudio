"use client";

/** Slow and fast learners from CA, tests and assignments (AS-37 to AS-39), and AI remedies for the slow ones (AS-40). */
import { useEffect, useMemo, useState } from "react";
import { HeartHandshake } from "lucide-react";
import { cutsFor, studentSummaries } from "@/lib/performance";
import { remedialAssignment, remedialNotes, remedialTest, remediesSent, remedyRequest, weakSpots, type RemedyDraft, type RemedyKind } from "@/lib/remedies";
import { AssignmentAiError, draftRemedies } from "@/lib/assignment-ai";
import type { Course, WorkspaceState } from "@/lib/store";

export function LearnerLists({ course, state }: { course: Course; state: WorkspaceState }) {
  const rows = useMemo(() => studentSummaries(state, course), [state, course]);
  const has = (s: (typeof rows)[number], l: string) => s.labels.includes(l);
  const lists: { title: string; names: string[] }[] = [
    { title: "Consistently slow (two or more of CA, tests, assignments)", names: rows.filter((r) => has(r, "Consistently slow")).map((r) => r.student.name) },
    { title: "Slow in CA only", names: rows.filter((r) => has(r, "Slow learner (CA)")).map((r) => r.student.name) },
    { title: "Slow in tests only", names: rows.filter((r) => has(r, "Slow learner (tests)")).map((r) => r.student.name) },
    { title: "Slow in assignments only", names: rows.filter((r) => has(r, "Slow learner (assignments)")).map((r) => r.student.name) },
    { title: "Consistently fast (two or more of CA, tests, assignments)", names: rows.filter((r) => has(r, "Consistently fast")).map((r) => r.student.name) },
    { title: "Fast in CA only", names: rows.filter((r) => has(r, "Fast learner (CA)")).map((r) => r.student.name) },
    { title: "Fast in tests only", names: rows.filter((r) => has(r, "Fast learner (tests)")).map((r) => r.student.name) },
    { title: "Fast in assignments only", names: rows.filter((r) => has(r, "Fast learner (assignments)")).map((r) => r.student.name) },
  ];
  const unclassified = rows.filter((r) => [r.caRolling, r.testRolling, r.assignmentRolling].every((x) => x.status === "not yet classified")).length;
  return (
    <section aria-label="Slow and fast learners" className="rounded-xl border border-mist p-4 text-xs space-y-2 dark:border-dark-bg">
      <h3 className="text-sm font-bold">Slow and fast learners</h3>
      <p className="text-muted">
        Each student is read three ways: the last 5 CA sessions attended (needs 3), the last 3 tests taken (needs 2) and the last 3 published assignments (needs 2). Slow is a mean below {cutsFor(course).low}%, fast is {cutsFor(course).high}% or more (set under Performance tracking). Slow in any one is a slow learner; slow in two or more is consistently slow. {unclassified} not yet classified in any of them.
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
  // Drafts are kept for the session, so a drafted remedy is not lost (and not paid for twice) when you leave the page.
  const draftKey = `ts_remedy_drafts_${course.id}`;
  const [drafts, setDrafts] = useState<Record<string, RemedyDraft>>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(draftKey) ?? "{}") as Record<string, RemedyDraft>;
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(drafts));
    } catch {
      /* private mode: drafts just stay on this page */
    }
  }, [draftKey, drafts]);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const sent = (studentId: string, co: string) => remediesSent(state, course.id, studentId, co);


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

  function send(studentId: string, kind: RemedyKind) {
    const w = spots.find((x) => x.studentId === studentId);
    const d = drafts[studentId];
    if (!w || !d) return;
    const kept = { ...d, practice: d.practice.filter((_, i) => !off[`${studentId}:${i}`]) };
    if (kind === "assignment") {
      const made = remedialAssignment(course, w, kept, state);
      if (!made) return setNote({ type: "err", text: "Keep at least one practice question." });
      onUpdateState({ ...state, assignments: [...state.assignments, made.assignment], assignmentTargets: [...state.assignmentTargets, ...made.targets] });
      return setNote({ type: "ok", text: `Sent “${made.assignment.title}” to ${w.name} as an assignment. It is open now and due in 7 days; you can change that under Assignments.` });
    }
    if (kind === "test") {
      const test = remedialTest(course, w, kept);
      if (!test) return setNote({ type: "err", text: "Keep at least one practice question." });
      onUpdateState({ ...state, tests: [...state.tests, test] });
      return setNote({ type: "ok", text: `Added “${test.name}” under Tests for ${w.name} only, dated ${test.date}. Enter the marks there after the test; it is left out of the class average.` });
    }
    const notes = remedialNotes(course, w, kept, state);
    if (!notes) return setNote({ type: "err", text: "There is nothing to put in the notes yet." });
    onUpdateState({ ...state, materials: [...state.materials, notes] });
    setNote({ type: "ok", text: `“${notes.title}” is now visible to ${w.name} only, in Study materials.` });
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
        For each slow learner: their weakest CO and Bloom&apos;s level, the idea likely missed, practice questions at that level, and topics to revisit. Consistently slow students come first. Send it as a practice assignment, as a retest, as study notes, or any mix. Nothing is sent until you send it, the student never sees the word remedial, and the AI never sees names.
      </p>
      {note && (
        <p role="status" className={`rounded-lg px-3 py-2 font-bold ${note.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>
          {note.text}
        </p>
      )}
      {spots.length === 0 ? (
        <p>No slow learners yet. Students are classified once they have 3 CA sessions, 2 tests or 2 published assignments.</p>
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
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          ["assignment", "Send as assignment", "Sent as an assignment"],
                          ["test", "Set as retest", "Retest set"],
                          ["notes", "Send as study notes", "Notes sent"],
                        ] as const
                      ).map(([kind, label, done]) =>
                        sent(w.studentId, w.coCode)[kind] ? (
                          <span key={kind} className="rounded-lg bg-sage-tint px-3 py-1.5 font-bold text-deep-sage">
                            {done}
                          </span>
                        ) : (
                          <button key={kind} type="button" onClick={() => send(w.studentId, kind)} className="rounded-lg bg-sage px-3 py-1.5 font-bold text-white" aria-label={`${label} to ${w.name}`}>
                            {label}
                          </button>
                        ),
                      )}
                    </div>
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
