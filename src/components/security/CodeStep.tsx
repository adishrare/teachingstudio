"use client";

/** The authenticator-app code step: shown after the password when a teacher has two-step sign-in switched on. */
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";

const field = "w-full rounded-xl border border-mist bg-mist/40 px-3 py-2 text-center text-lg tracking-[0.4em] dark:border-dark-bg dark:bg-dark-bg";

export function CodeStep({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [factorId, setFactorId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return;
    void sb.auth.mfa.listFactors().then(({ data, error: e }) => {
      const f = data?.totp?.find((x) => x.status === "verified");
      if (e || !f) setError("Two-step verification could not be loaded. Sign out and try again.");
      else setFactorId(f.id);
    });
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const sb = getSupabaseClient();
    if (!sb || !factorId) return;
    setBusy(true);
    setError("");
    const { error: err } = await sb.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    if (err) {
      setBusy(false);
      setCode("");
      setTries((n) => n + 1);
      return setError("That code is not right. Codes change every 30 seconds: wait for the next one and try again.");
    }
    await sb.auth.refreshSession();
    onDone();
  }

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Two-step verification">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 text-slate dark:text-sky" aria-hidden />
        <h2 className="text-base font-black">Enter your authenticator code</h2>
      </div>
      <p className="text-xs text-muted">Open your authenticator app and type the 6-digit code it shows for Wingfold Edu.</p>
      <input
        required
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        aria-label="6-digit authenticator code"
        className={field}
      />
      {error && <p role="alert" className="rounded-xl bg-peach-tint px-3.5 py-2.5 text-xs font-medium text-rose">{error}</p>}
      {tries >= 3 && <p className="text-xs text-muted">Lost your phone? Ask your institute&apos;s Wingfold Edu administrator to remove the two-step set-up on your account.</p>}
      <button type="submit" disabled={busy || code.length !== 6 || !factorId} className="w-full rounded-xl bg-sage px-4 py-2.5 text-sm font-bold text-ink disabled:opacity-60">
        {busy ? "Checking…" : "Verify"}
      </button>
      <button type="button" onClick={onCancel} className="w-full text-xs font-bold text-muted underline">Sign out</button>
    </form>
  );
}
