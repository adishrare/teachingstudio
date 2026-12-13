"use client";

/** "Security" window in the top bar: authenticator-app two-step sign-in, phone lock, and sign out everywhere. */
import { useCallback, useEffect, useState } from "react";
import { Fingerprint, LogOut, ShieldCheck, X } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { disableLock, enableLock, lockEnabled, lockSupported } from "@/lib/app-lock";

export const OPEN_EVENT = "ts-open-security";
const field = "w-full rounded-xl border border-line bg-white px-3 py-2 text-center text-lg tracking-[0.4em] dark:bg-dark-bg";
const card = "rounded-xl border border-line p-4";

export function SecurityButton() {
  if (!getSupabaseClient()) return null;
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}
      aria-label="Account security"
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold text-muted hover:bg-mist hover:text-ink"
    >
      <ShieldCheck className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Security</span>
    </button>
  );
}

type Step = "idle" | "enrolling";

export function SecurityPanel({ onSignedOutEverywhere }: { onSignedOutEverywhere: () => void }) {
  const [open, setOpen] = useState(false);
  const [uid, setUid] = useState("");
  const [email, setEmail] = useState("");
  const [factorId, setFactorId] = useState<string | null>(null); // verified authenticator app, if any
  const [step, setStep] = useState<Step>("idle");
  const [pending, setPending] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [lockOn, setLockOn] = useState(false);
  const [lockOk, setLockOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const sb = getSupabaseClient();
    if (!sb) return;
    const { data: u } = await sb.auth.getUser();
    if (!u.user) return;
    setUid(u.user.id);
    setEmail(u.user.email ?? "");
    const { data } = await sb.auth.mfa.listFactors();
    setFactorId(data?.totp?.find((f) => f.status === "verified")?.id ?? null);
    setLockOn(lockEnabled(u.user.id));
    setLockOk(await lockSupported());
  }, []);

  useEffect(() => {
    const h = () => {
      setNote(null);
      setStep("idle");
      setCode("");
      setOpen(true);
      void load();
    };
    window.addEventListener(OPEN_EVENT, h);
    return () => window.removeEventListener(OPEN_EVENT, h);
  }, [load]);

  async function startEnrol() {
    const sb = getSupabaseClient();
    if (!sb) return;
    setBusy(true);
    setNote(null);
    const { data } = await sb.auth.mfa.listFactors();
    for (const f of data?.totp ?? []) if (f.status !== "verified") await sb.auth.mfa.unenroll({ factorId: f.id });
    const r = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: `Wingfold Edu ${new Date().toISOString().slice(0, 10)}` });
    setBusy(false);
    if (r.error || !r.data) return setNote({ ok: false, text: "Two-step verification could not be set up just now. Please try again later." });
    setPending({ id: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret });
    setStep("enrolling");
  }

  async function finishEnrol(e: React.FormEvent) {
    e.preventDefault();
    const sb = getSupabaseClient();
    if (!sb || !pending) return;
    setBusy(true);
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: pending.id, code: code.trim() });
    if (error) {
      setBusy(false);
      setCode("");
      return setNote({ ok: false, text: "That code is not right. Codes change every 30 seconds: try the new one." });
    }
    await sb.auth.refreshSession();
    setBusy(false);
    setStep("idle");
    setPending(null);
    setCode("");
    setNote({ ok: true, text: "Two-step verification is on. From the next sign-in you will be asked for the code after your password." });
    void load();
  }

  async function turnOff() {
    const sb = getSupabaseClient();
    if (!sb || !factorId) return;
    if (!window.confirm("Turn off two-step verification? Your account will be protected by the password alone.")) return;
    setBusy(true);
    const { error } = await sb.auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (error) return setNote({ ok: false, text: "It could not be turned off. Sign out, sign in again with your code, then try again." });
    await sb.auth.refreshSession();
    setNote({ ok: true, text: "Two-step verification is off." });
    void load();
  }

  async function toggleLock() {
    if (lockOn) {
      disableLock(uid);
      setLockOn(false);
      return setNote({ ok: true, text: "Phone lock is off on this device." });
    }
    setBusy(true);
    const ok = await enableLock(uid, email);
    setBusy(false);
    setLockOn(ok);
    setNote(ok ? { ok: true, text: "Phone lock is on. Wingfold Edu will ask for your fingerprint, face or screen lock when you open it or come back after a few minutes." } : { ok: false, text: "The phone did not set up the lock. Check that a fingerprint, face or screen lock is set on this phone." });
  }

  async function signOutEverywhere() {
    const sb = getSupabaseClient();
    if (!sb) return;
    if (!window.confirm("Sign out of Wingfold Edu on every phone and computer, including this one?")) return;
    await sb.auth.signOut({ scope: "global" });
    setOpen(false);
    onSignedOutEverywhere();
  }

  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Account security" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 print:hidden">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-lg dark:bg-dark-card">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black">Account security</h2>
          <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-mist"><X className="h-4 w-4" /></button>
        </div>
        {note && <p role={note.ok ? "status" : "alert"} className={`mt-3 rounded-xl px-3.5 py-2.5 text-xs font-medium ${note.ok ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>{note.text}</p>}

        <section className={`${card} mt-4`}>
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-slate dark:text-sky" aria-hidden />
            <div className="flex-1">
              <h3 className="text-sm font-black">Two-step verification {factorId && <span className="ml-1 rounded-full bg-sage-tint px-2 py-0.5 text-[10px] font-bold text-deep-sage">On</span>}</h3>
              <p className="mt-1 text-xs text-muted">After your password, you type a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator and similar). Even if someone learns your password, they cannot open your account or your students&apos; records.</p>
              {step === "idle" && !factorId && (
                <button type="button" disabled={busy} onClick={() => void startEnrol()} className="mt-3 rounded-xl bg-slate px-3.5 py-2 text-xs font-bold text-white disabled:opacity-60">Set up</button>
              )}
              {step === "idle" && factorId && (
                <button type="button" disabled={busy} onClick={() => void turnOff()} className="mt-3 rounded-xl border border-line px-3.5 py-2 text-xs font-bold text-rose disabled:opacity-60">Turn off</button>
              )}
              {step === "enrolling" && pending && (
                <form onSubmit={finishEnrol} className="mt-3 space-y-3">
                  <p className="text-xs"><strong>1.</strong> Scan this picture with your authenticator app. <strong>2.</strong> Type the 6-digit code it shows.</p>
                  {/* The picture is made by the sign-in service for this one account. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={pending.qr} alt="QR code for the authenticator app" className="mx-auto h-40 w-40 rounded-lg border border-line bg-white p-2" />
                  <details className="text-xs text-muted"><summary className="cursor-pointer font-semibold">Cannot scan? Type this key instead</summary><code className="mt-1 block break-all rounded bg-mist p-2">{pending.secret}</code></details>
                  <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="6-digit code" className={field} />
                  <div className="flex gap-2">
                    <button type="submit" disabled={busy || code.length !== 6} className="flex-1 rounded-xl bg-sage px-3.5 py-2 text-xs font-bold text-ink disabled:opacity-60">Turn on</button>
                    <button type="button" onClick={() => { setStep("idle"); setPending(null); }} className="rounded-xl border border-line px-3.5 py-2 text-xs font-bold">Cancel</button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </section>

        <section className={`${card} mt-3`}>
          <div className="flex items-start gap-3">
            <Fingerprint className="mt-0.5 h-5 w-5 shrink-0 text-slate dark:text-sky" aria-hidden />
            <div className="flex-1">
              <h3 className="text-sm font-black">Phone lock {lockOn && <span className="ml-1 rounded-full bg-sage-tint px-2 py-0.5 text-[10px] font-bold text-deep-sage">On</span>}</h3>
              <p className="mt-1 text-xs text-muted">Ask for your fingerprint, face or screen lock when Wingfold Edu opens on this device. It stops someone who picks up your unlocked phone. It is set per device and is not a replacement for your password.</p>
              {lockOk ? (
                <button type="button" disabled={busy} onClick={() => void toggleLock()} className="mt-3 rounded-xl bg-slate px-3.5 py-2 text-xs font-bold text-white disabled:opacity-60">{lockOn ? "Turn off on this device" : "Turn on for this device"}</button>
              ) : (
                <p className="mt-2 text-xs font-semibold text-muted">This device or browser does not offer a fingerprint, face or screen-lock check.</p>
              )}
            </div>
          </div>
        </section>

        <section className={`${card} mt-3`}>
          <div className="flex items-start gap-3">
            <LogOut className="mt-0.5 h-5 w-5 shrink-0 text-slate dark:text-sky" aria-hidden />
            <div className="flex-1">
              <h3 className="text-sm font-black">Sign out everywhere</h3>
              <p className="mt-1 text-xs text-muted">Lost a phone or used a shared computer? This signs you out on all devices. Sign in again afterwards.</p>
              <button type="button" onClick={() => void signOutEverywhere()} className="mt-3 rounded-xl border border-line px-3.5 py-2 text-xs font-bold text-rose">Sign out of all devices</button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
