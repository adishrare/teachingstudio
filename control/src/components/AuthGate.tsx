"use client";
/** Sign-in with a password, then a 2-step code (authenticator app). Only staff get past this screen. */
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { supabase, configured } from "@/lib/supabase";
import { api } from "@/lib/api";
import type { Role } from "@/lib/types";
import { Alert, btn, Field, inputCls } from "./ui";

export interface Me { userId: string; email: string; role: Role }
type Phase = "loading" | "signin" | "enrol" | "verify" | "notstaff" | "ready";

export function AuthGate({ children }: { children: (me: Me, signOut: () => void) => ReactNode }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [factor, setFactor] = useState<{ id: string; qr?: string; secret?: string } | null>(null);

  const check = useCallback(async () => {
    const sb = supabase();
    const { data: s } = await sb.auth.getSession();
    if (!s.session) return setPhase("signin");
    const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") {
      const { data: f } = await sb.auth.mfa.listFactors();
      const verified = f?.totp?.find((x) => x.status === "verified");
      if (verified) { setFactor({ id: verified.id }); return setPhase("verify"); }
      // drop any half-finished enrolment, then start a fresh one
      for (const x of f?.totp ?? []) await sb.auth.mfa.unenroll({ factorId: x.id });
      const { data: en, error: e } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Wingfold Control" });
      if (e || !en) { setError(e?.message ?? "Could not start 2-step set-up."); return setPhase("signin"); }
      setFactor({ id: en.id, qr: en.totp.qr_code, secret: en.totp.secret });
      return setPhase("enrol");
    }
    await api.claimInvite().catch(() => undefined);
    const { data: row } = await sb.from("control_staff").select("role,email,active").eq("user_id", s.session.user.id).maybeSingle();
    if (!row || !row.active) return setPhase("notstaff");
    setMe({ userId: s.session.user.id, email: row.email, role: row.role as Role });
    setPhase("ready");
  }, []);

  useEffect(() => {
    if (!configured()) return;
    void check();
    const { data: sub } = supabase().auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") setPhase("signin"); });
    return () => sub.subscription.unsubscribe();
  }, [check]);

  const signOut = () => { void supabase().auth.signOut().then(() => { setMe(null); setPhase("signin"); }); };

  if (!configured()) return <Shell><Alert>This site is not connected to a database yet. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.</Alert></Shell>;
  if (phase === "loading") return <Shell><p className="text-muted">Opening…</p></Shell>;
  if (phase === "ready" && me) return <>{children(me, signOut)}</>;

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const { error: er } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (er) return setError("That email and password do not match.");
    setPassword("");
    await check();
  }
  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!factor) return;
    setBusy(true); setError("");
    const { data: ch, error: e1 } = await supabase().auth.mfa.challenge({ factorId: factor.id });
    if (e1 || !ch) { setBusy(false); return setError(e1?.message ?? "Could not check the code."); }
    const { error: e2 } = await supabase().auth.mfa.verify({ factorId: factor.id, challengeId: ch.id, code: code.trim() });
    setBusy(false);
    if (e2) return setError("That code is wrong or expired. Try the new one.");
    setCode("");
    await check();
  }

  return (
    <Shell>
      <div className="mx-auto w-full max-w-sm rounded-2xl border border-stone bg-card p-6">
        <h1 className="text-xl font-black">Wingfold Control</h1>
        <p className="mt-1 text-sm text-muted">For Wingfold staff only.</p>
        {error && <div className="mt-4"><Alert>{error}</Alert></div>}
        {phase === "signin" && (
          <form onSubmit={signIn} className="mt-4 space-y-3">
            <Field label="Email"><input className={inputCls} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Password"><input className={inputCls} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <button className={`${btn} w-full`} disabled={busy}>Sign in</button>
          </form>
        )}
        {phase === "enrol" && factor && (
          <form onSubmit={verify} className="mt-4 space-y-3">
            <p className="text-sm">Set up 2-step sign-in. Scan this with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy), then type the 6-digit code.</p>
            {factor.qr && <img src={factor.qr} alt="QR code for your authenticator app" className="mx-auto h-44 w-44" />}
            {factor.secret && <p className="break-all text-center text-[11px] text-muted">Or type this key: {factor.secret}</p>}
            <Field label="6-digit code"><input className={inputCls} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} /></Field>
            <button className={`${btn} w-full`} disabled={busy}>Turn on and continue</button>
          </form>
        )}
        {phase === "verify" && (
          <form onSubmit={verify} className="mt-4 space-y-3">
            <Field label="6-digit code from your authenticator app"><input className={inputCls} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></Field>
            <button className={`${btn} w-full`} disabled={busy}>Verify</button>
          </form>
        )}
        {phase === "notstaff" && (
          <div className="mt-4 space-y-3">
            <Alert>This account is not a Wingfold staff account. Ask the owner to invite you.</Alert>
            <button className={`${btn} w-full`} onClick={signOut}>Sign out</button>
          </div>
        )}
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <main className="flex min-h-screen items-center justify-center p-4">{children}</main>;
}
