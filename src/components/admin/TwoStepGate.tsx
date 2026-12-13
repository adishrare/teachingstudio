"use client";

/** Two-step verification for administrators (DA-3, SEC-14): an authenticator app, set up once and asked at every sign-in. */
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";

const field = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm tracking-widest dark:bg-dark-bg";

export function TwoStepGate({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<"loading" | "enrol" | "verify">("loading");
  const [factorId, setFactorId] = useState("");
  const [qr, setQr] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return;
    void (async () => {
      const { data, error: e } = await sb.auth.mfa.listFactors();
      if (e) return setError("Two-step verification could not be loaded. Ask the Wingfold Edu team to check that it is switched on for your project.");
      const verified = data?.totp?.find((f) => f.status === "verified");
      if (verified) {
        setFactorId(verified.id);
        return setMode("verify");
      }
      // An unfinished earlier set-up is removed so a new code can be shown.
      for (const f of data?.totp ?? []) await sb.auth.mfa.unenroll({ factorId: f.id });
      const r = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Wingfold Edu administrator" });
      if (r.error || !r.data) return setError("Two-step verification could not be set up. Ask the Wingfold Edu team to check that it is switched on for your project.");
      setFactorId(r.data.id);
      setQr(r.data.totp.qr_code);
      setSecret(r.data.totp.secret);
      setMode("enrol");
    })();
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const sb = getSupabaseClient();
    if (!sb) return;
    setBusy(true);
    setError("");
    const { error: err } = await sb.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    if (err) {
      setBusy(false);
      return setError("That code is not right. Codes change every 30 seconds: try the new one.");
    }
    await sb.auth.refreshSession();
    onDone();
  }

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-line bg-white p-7 shadow-xs dark:bg-dark-card">
      <div className="flex items-center gap-3">
        <ShieldCheck className="h-6 w-6 text-slate dark:text-sky" aria-hidden />
        <h1 className="text-xl font-black">Two-step verification</h1>
      </div>
      <p className="mt-2 text-sm text-muted">The administration console holds students&apos; records across subjects, so it asks for a code from your authenticator app every time you sign in.</p>
      {mode === "loading" && !error && <p role="status" className="mt-5 text-sm text-muted">Getting ready…</p>}
      {mode === "enrol" && (
        <div className="mt-5 space-y-3 text-sm">
          <p><strong>First time:</strong> scan this picture with an authenticator app (Google Authenticator, Microsoft Authenticator, or similar), then type the 6-digit code it shows.</p>
          {/* The picture is made by the sign-in service for this one account. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="QR code for the authenticator app" className="mx-auto h-44 w-44 rounded-lg border border-line bg-white p-2" />
          <details className="text-xs text-muted"><summary className="cursor-pointer font-semibold">Cannot scan? Type this key instead</summary><code className="mt-1 block break-all rounded bg-mist p-2">{secret}</code></details>
        </div>
      )}
      {mode !== "loading" && (
        <form onSubmit={submit} className="mt-5 space-y-3">
          <label className="block text-xs font-bold">
            6-digit code
            <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} className={`${field} mt-1 font-normal`} />
          </label>
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-slate px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60">{busy ? "Checking…" : "Verify and open the console"}</button>
        </form>
      )}
      {error && <p role="alert" className="mt-4 rounded-xl bg-peach-tint px-3.5 py-2.5 text-sm font-medium text-rose">{error}</p>}
    </div>
  );
}
