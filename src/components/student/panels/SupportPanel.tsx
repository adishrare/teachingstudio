"use client";

/** A student's own support note: their average, a few tips, and two ways to ask for help. */
import { useCallback, useEffect, useState } from "react";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { askForHelp, mySupportNotice, supportHeadline, type SupportNotice } from "@/lib/support";

const WHAT = { remedy: "You asked for a remedy", talk: "You asked to talk to your teacher" } as const;

export function SupportNoticeCard({ courseId, onOpen }: { courseId: string; onOpen?: () => void }) {
  const [n, setN] = useState<SupportNotice | null | undefined>(undefined);
  useEffect(() => {
    void mySupportNotice(courseId).then(setN).catch(() => setN(null));
  }, [courseId]);
  if (!n) return null;
  return (
    <button type="button" onClick={onOpen} className="w-full rounded-xl border border-line bg-sand/30 p-4 text-left text-sm" data-testid="support-card">
      <b>A note from your teacher.</b> {supportHeadline(n.cut)}. Tap to see what can help.
    </button>
  );
}

export function SupportPanel({ courseId }: { courseId: string }) {
  const [n, setN] = useState<SupportNotice | null | undefined>(undefined);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => mySupportNotice(courseId).then(setN).catch(() => setN(null)), [courseId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function ask(kind: "remedy" | "talk") {
    setBusy(true);
    setErr(null);
    try {
      await askForHelp(courseId, kind, message);
      setMessage("");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not send. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const r = n?.request;
  const recent = r && Date.now() - new Date(r.at).getTime() < 7 * 24 * 3600 * 1000;
  return (
    <div className="space-y-5">
      <PanelHeader title="Support" note="Help from your teacher, when you need it." />
      {n === undefined && <p className="text-sm text-muted">Loading…</p>}
      {n === null && <EmptyNote>Nothing here. If your teacher sends you a note, it appears here.</EmptyNote>}
      {n && (
        <>
          <div className="space-y-2 rounded-xl border border-line p-4" data-testid="support-notice">
            <p className="text-base font-bold">{supportHeadline(n.cut)}</p>
            <p className="text-sm text-muted">Your average so far is {Math.round(n.average * 10) / 10}%. These can help:</p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {n.tips.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>

          {r && (
            <div className="rounded-xl border border-line p-4 text-sm" data-testid="support-request">
              <p className="font-semibold">
                {WHAT[r.kind]} on {new Date(r.at).toLocaleDateString()}. {r.status === "done" ? "Your teacher marked it done." : "Your teacher has it."}
              </p>
              {r.message && <p className="mt-1 text-muted">“{r.message}”</p>}
              {r.reply && <p className="mt-1">Your teacher wrote: {r.reply}</p>}
            </div>
          )}

          {!recent && (
            <div className="space-y-2 rounded-xl border border-line p-4">
              <label className="block text-sm font-semibold" htmlFor="help-msg">
                Anything you want your teacher to know? (optional)
              </label>
              <textarea id="help-msg" maxLength={300} rows={2} value={message} onChange={(e) => setMessage(e.target.value)} className="w-full rounded-lg border border-line bg-white p-2 text-sm dark:bg-dark-card" />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void ask("remedy")} className="min-h-11 rounded-full bg-slate px-5 text-sm font-bold text-white disabled:opacity-60">
                  Ask for a remedy
                </button>
                <button type="button" disabled={busy} onClick={() => void ask("talk")} className="min-h-11 rounded-full border border-line px-5 text-sm font-bold">
                  Talk to the teacher
                </button>
              </div>
              {err && (
                <p role="alert" className="text-sm text-red-700">
                  {err}
                </p>
              )}
            </div>
          )}
          {recent && <p className="text-xs text-muted">You can ask again after a week.</p>}
        </>
      )}
    </div>
  );
}
