"use client";

/** Requests from students who were sent a support note: "Ask for a remedy" and "Talk to the teacher". */
import { useCallback, useEffect, useState } from "react";
import { answerHelpRequest, listHelpRequests, type HelpRequestRow } from "@/lib/support";
import type { Course } from "@/lib/store";
import { inputCls, primaryBtn, secondaryBtn, sectionTitle } from "./ui";

const KIND = { remedy: "Asked for a remedy", talk: "Wants to talk to you" } as const;

export function HelpInbox({ course }: { course: Course }) {
  const [rows, setRows] = useState<HelpRequestRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await listHelpRequests(course.id));
      setErr(null);
    } catch (e) {
      setRows([]);
      setErr(e instanceof Error ? e.message : "Could not load.");
    }
  }, [course.id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function answer(r: HelpRequestRow, done: boolean) {
    setBusy(r.id);
    try {
      await answerHelpRequest(r.id, replies[r.id] ?? r.reply ?? "", done);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(null);
    }
  }

  const open = (rows ?? []).filter((r) => r.status === "open");
  return (
    <section aria-labelledby="help-title" className="space-y-4" data-testid="help-inbox">
      <h1 id="help-title" className={sectionTitle}>
        Help requests
      </h1>
      <p className="text-sm text-muted">
        Students below the low cut who were sent a support note can ask for a remedy or to talk to you, once a week. To send a remedy, open Assignments, then Slow and fast learners.
      </p>
      {err && (
        <p role="alert" className="text-sm text-red-700">
          {err}
        </p>
      )}
      {rows === null && <p className="text-sm text-muted">Loading…</p>}
      {rows && rows.length === 0 && !err && <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">No requests yet.</p>}
      {rows && rows.length > 0 && <p className="text-sm font-semibold">{open.length} open</p>}
      <ul className="space-y-3">
        {(rows ?? []).map((r) => (
          <li key={r.id} className="rounded-xl border border-line p-3 text-sm">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span>
                <b>{r.name}</b> <span className="text-muted">{r.rollNo}</span> · {KIND[r.kind]}
              </span>
              <span className="text-xs text-muted">
                {new Date(r.at).toLocaleDateString()} · {r.status === "open" ? "Open" : "Done"}
              </span>
            </p>
            {r.message && <p className="mt-1">“{r.message}”</p>}
            {r.status === "open" ? (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="min-w-48 flex-1 text-xs text-muted">
                  Your reply (the student sees it)
                  <input className={`${inputCls} mt-1 w-full`} maxLength={600} value={replies[r.id] ?? r.reply ?? ""} onChange={(e) => setReplies({ ...replies, [r.id]: e.target.value })} />
                </label>
                <button type="button" className={primaryBtn} disabled={busy === r.id} onClick={() => void answer(r, true)}>
                  Mark done
                </button>
                <button type="button" className={secondaryBtn} disabled={busy === r.id} onClick={() => void answer(r, false)}>
                  Save reply
                </button>
              </div>
            ) : (
              r.reply && <p className="mt-1 text-muted">You replied: {r.reply}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
