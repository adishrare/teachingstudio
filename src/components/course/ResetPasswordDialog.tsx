"use client";

/** A teacher resets a student's forgotten password: a temporary one is shown once, and the student must change it. */
import { useEffect, useState } from "react";
import { Copy, KeyRound } from "lucide-react";
import { resetStudentPassword } from "@/lib/account";

export function ResetPasswordDialog({ studentId, name, onClose }: { studentId: string; name: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tmp, setTmp] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function go() {
    setBusy(true);
    setError("");
    const r = await resetStudentPassword(studentId);
    setBusy(false);
    if (!r.ok || !r.temporaryPassword) return setError(r.message ?? "The password could not be reset. Please try again.");
    setTmp(r.temporaryPassword);
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="rp-title" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 dark:bg-black/60">
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-xl dark:bg-dark-card">
        <h2 id="rp-title" className="flex items-center gap-2 text-lg font-bold">
          <KeyRound className="h-5 w-5" aria-hidden /> Reset password
        </h2>
        {tmp ? (
          <>
            <p className="text-sm text-muted">
              Give this temporary password to <strong>{name}</strong> in person. It is shown only now. They must choose their own password the next time they sign in.
            </p>
            <p className="select-all rounded-lg bg-mist px-3 py-3 text-center font-mono text-lg font-bold tracking-wider" aria-label="Temporary password">
              {tmp}
            </p>
            <div className="flex justify-between gap-3">
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(tmp).then(() => setCopied(true))}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-slate hover:bg-mist dark:text-sky"
              >
                <Copy className="h-4 w-4" aria-hidden /> {copied ? "Copied" : "Copy"}
              </button>
              <button type="button" onClick={onClose} className="rounded-lg bg-ink px-4 py-2 text-sm font-bold text-white">
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">
              Use this when {name} has forgotten the password. (A student can also sign in with the 6-digit code mailed to them.) The old password stops working at once.
            </p>
            {error && (
              <p role="alert" className="rounded-lg bg-peach-tint px-3 py-2 text-sm text-rose">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-muted hover:bg-mist">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={() => void go()} className="rounded-lg bg-ink px-4 py-2 text-sm font-bold text-white disabled:opacity-60">
                {busy ? "Resetting…" : "Reset password"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
