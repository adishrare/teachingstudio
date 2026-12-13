"use client";

/** Profile → Google Drive: connect the teacher's own Drive, move existing files there, or disconnect. */
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, HardDrive, Loader2 } from "lucide-react";
import { audioToMove, materialsToMove, moveToDrive, type MoveReport } from "@/lib/drive-move";
import { connectDrive, disconnectDrive, driveStatus, type DriveStatus } from "@/lib/google-drive";
import type { WorkspaceState } from "@/lib/store";
import { applyToWorkspace } from "@/lib/workspace";

const btn = "inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-50";

export function DriveCard({ state, email }: { state: WorkspaceState; email: string }) {
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [report, setReport] = useState<MoveReport | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const stop = useRef(false);
  const waiting = materialsToMove(state).length;

  useEffect(() => {
    void driveStatus(true).then(setStatus);
  }, []);

  async function connect() {
    setError(null);
    setBusy("connect");
    try {
      setStatus(await connectDrive(email));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    setError(null);
    setBusy("disconnect");
    try {
      await disconnectDrive();
      setStatus(await driveStatus());
      setConfirmOff(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function move() {
    setError(null);
    setReport(null);
    setBusy("move");
    stop.current = false;
    try {
      setProgress({ done: 0, total: 0, label: "Finding your files…" });
      const items = [...materialsToMove(state), ...(await audioToMove(state.courses.map((c) => c.id)))];
      const r = await moveToDrive(state, items, applyToWorkspace, (done, total, label) => setProgress({ done, total, label }), () => stop.current);
      setReport(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
      setBusy(null);
    }
  }

  return (
    <section id="drive" aria-labelledby="drive-title" className="space-y-3 rounded-2xl border border-line bg-white p-6 dark:bg-dark-card">
      <h2 id="drive-title" className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-slate dark:text-sky">
        <HardDrive className="h-4 w-4" /> Google Drive storage
      </h2>
      <p className="max-w-3xl text-xs text-muted">
        Keep your study materials, lecture recordings and class-note PDFs in your own Google Drive, in a folder called <b>Wingfold Edu</b> (one sub-folder per course).
        Wingfold Edu can see and change only the files it puts there, nothing else in your Drive. Students open study materials through Wingfold Edu; lecture recordings are
        never shared.
      </p>

      {!status && <p className="text-xs text-muted">Checking…</p>}
      {status && !status.configured && (
        <p className="rounded-lg bg-mist p-3 text-xs dark:bg-dark-bg">
          Google Drive is not set up on the server yet. Until it is, files are kept in Wingfold Edu&apos;s own storage. (Set-up: docs/AI_SETUP.md, part D.)
        </p>
      )}
      {status?.configured && !status.connected && (
        <div className="space-y-2">
          <p className="text-xs">Not connected: your files are in Wingfold Edu&apos;s own storage (1 GB shared by everyone).</p>
          <button type="button" onClick={connect} disabled={busy !== null} className={`${btn} bg-slate text-white`}>
            {busy === "connect" ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardDrive className="h-4 w-4" />} Connect Google Drive
          </button>
        </div>
      )}
      {status?.connected && (
        <div className="space-y-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-deep-sage">
            <CheckCircle2 className="h-4 w-4" /> Connected{status.email ? ` as ${status.email}` : ""}. New files are saved in your Drive.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={move} disabled={busy !== null} className={`${btn} bg-slate text-white`}>
              {busy === "move" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Move my files to Drive
              {waiting > 0 && busy !== "move" ? ` (${waiting} study material file${waiting === 1 ? "" : "s"} and any lecture audio)` : ""}
            </button>
            {busy === "move" && (
              <button type="button" onClick={() => (stop.current = true)} className={`${btn} border border-line`}>
                Stop after this file
              </button>
            )}
            {!confirmOff ? (
              <button type="button" onClick={() => setConfirmOff(true)} disabled={busy !== null} className={`${btn} border border-line text-rose`}>
                Disconnect
              </button>
            ) : (
              <span className="inline-flex flex-wrap items-center gap-2 text-xs">
                <span>Files already in Drive stay there, and Wingfold Edu can no longer open them until you connect again.</span>
                <button type="button" onClick={disconnect} className={`${btn} bg-rose text-white`}>
                  Disconnect
                </button>
                <button type="button" onClick={() => setConfirmOff(false)} className={`${btn} border border-line`}>
                  Cancel
                </button>
              </span>
            )}
          </div>
        </div>
      )}

      {progress && (
        <p role="status" className="rounded-lg bg-sky-tint p-2.5 text-xs">
          {progress.total ? `Moving ${Math.min(progress.done + 1, progress.total)} of ${progress.total}: ${progress.label}` : progress.label}
        </p>
      )}
      {report && (
        <div role="status" className={`rounded-lg p-2.5 text-xs ${report.failed.length ? "bg-butter-tint" : "bg-sage-tint text-deep-sage"}`}>
          {report.moved === 0 && report.failed.length === 0 ? "Everything is already in your Drive." : `Moved ${report.moved} file${report.moved === 1 ? "" : "s"} to your Drive.`}
          {report.failed.length > 0 && (
            <ul className="mt-1 list-disc pl-4">
              {report.failed.slice(0, 8).map((f) => (
                <li key={f.label}>
                  {f.label}: {f.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-peach-tint p-2.5 text-xs text-rose">
          {error}
        </p>
      )}
    </section>
  );
}
