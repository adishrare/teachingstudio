"use client";

import { useState } from "react";

/**
 * Two-step delete confirmation, the same as for semesters and courses:
 * step 1 explains what will be lost ("OK, Continue"), step 2 asks for an auto-generated code.
 */
export function ConfirmDeleteDialog({
  title,
  message,
  code,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: React.ReactNode;
  code: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState("");
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 backdrop-blur-xs"
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-dark-card">
        <h2 id="confirm-delete-title" className="text-lg font-black text-rose">
          {title}
        </h2>
        {step === 1 ? (
          <div className="mt-3 space-y-4">
            <p className="text-sm text-muted dark:text-dark-text/80">{message}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={onCancel}
                className="rounded-xl border border-mist px-4 py-2 text-xs font-bold text-muted hover:bg-mist dark:border-dark-bg"
              >
                Cancel
              </button>
              <button type="button" onClick={() => setStep(2)} className="rounded-xl bg-rose px-4 py-2 text-xs font-bold text-white">
                OK, Continue
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-4">
            <p className="text-sm text-muted dark:text-dark-text/80">
              To confirm, type or paste the auto-generated confirmation code below:
            </p>
            <div className="select-all rounded-xl bg-mist px-3 py-2 text-center font-mono text-sm font-black tracking-wider text-ink dark:bg-dark-bg dark:text-dark-text">
              {code}
            </div>
            <input
              type="text"
              autoFocus
              aria-label="Confirmation code"
              placeholder="Paste confirmation code here"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 font-mono text-sm dark:border-dark-bg dark:bg-dark-bg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="rounded-xl border border-mist px-4 py-2 text-xs font-bold text-muted hover:bg-mist dark:border-dark-bg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={typed.trim() !== code}
                onClick={onConfirm}
                className="rounded-xl bg-rose px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
              >
                {confirmLabel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
