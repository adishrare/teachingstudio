"use client";

/**
 * After a one-time-code sign-in, ask the user to set a password if they have not set one yet.
 * The same window changes the password later (the "Password" button in the top bar).
 * Only on the live site: the local preview has no accounts.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { changePassword } from "@/lib/account";
import { methodOf, passwordErrorMessage, promptDecision, validateNewPassword } from "@/lib/password";

export const OPEN_EVENT = "ts-open-password";

/** Top-bar button that opens the window to change the password. */
export function PasswordButton() {
  if (!getSupabaseClient()) return null;
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}
      aria-label="Set or change password"
      className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold text-muted hover:bg-mist hover:text-ink"
    >
      <KeyRound className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Password</span>
    </button>
  );
}

export function PasswordPrompt() {
  const [mode, setMode] = useState<null | "set" | "change">(null);
  const [email, setEmail] = useState("");
  const [hasPassword, setHasPassword] = useState(false);
  // Decided when the window opens, so saving does not change the window under the user.
  const [askCurrent, setAskCurrent] = useState(false);
  // A teacher reset this password: the person must choose their own before going on.
  const [forced, setForced] = useState(false);
  const hasPasswordRef = useRef(false);
  hasPasswordRef.current = hasPassword;
  const [dismissKey, setDismissKey] = useState("");

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return;
    let cancelled = false;
    void (async () => {
      const { data: u } = await client.auth.getUser();
      const user = u.user;
      if (!user || cancelled) return;
      setEmail(user.email ?? "");
      setHasPassword(user.user_metadata?.password_set === true);
      const { data: aal } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
      // Entries are objects ({ method, timestamp }) or, in older tokens, bare method names.
      const methods = (aal?.currentAuthenticationMethods ?? [])
        .map((m) => (typeof m === "string" ? { method: m, timestamp: 0 } : m))
        .sort((a, b) => b.timestamp - a.timestamp);
      const last = methods[0];
      // "Not now" lasts for this sign-in only; the next one-time-code sign-in asks again.
      const key = `ts_pw_prompt_dismissed:${user.id}:${last?.timestamp ?? 0}`;
      setDismissKey(key);
      let dismissed = false;
      try {
        dismissed = sessionStorage.getItem(key) === "1";
      } catch {
        /* storage unavailable */
      }
      const decision = promptDecision({
        lastMethod: methodOf(last?.method),
        passwordSet: user.user_metadata?.password_set === true,
        dismissed,
      });
      if (cancelled) return;
      if (decision === "mark") {
        await client.auth.updateUser({ data: { password_set: true } });
        if (!cancelled) setHasPassword(true);
      }
      if (user.user_metadata?.must_change_password === true) {
        setAskCurrent(true);
        setForced(true);
        setMode("change");
        return;
      }
      if (decision === "ask") setMode("set");
    })();
    const open = () => {
      setAskCurrent(hasPasswordRef.current);
      setMode("change");
    };
    window.addEventListener(OPEN_EVENT, open);
    return () => {
      cancelled = true;
      window.removeEventListener(OPEN_EVENT, open);
    };
  }, []);

  const close = useCallback(() => {
    if (mode === "set" && dismissKey) {
      try {
        sessionStorage.setItem(dismissKey, "1");
      } catch {
        /* storage unavailable */
      }
    }
    setMode(null);
  }, [mode, dismissKey]);

  if (!mode) return null;
  // Changing an existing password asks for the current one; an account that only used one-time
  // codes has none, so it simply sets one.
  return (
    <PasswordDialog
      mode={mode === "change" && !askCurrent ? "set" : mode}
      fromButton={mode === "change"}
      forced={forced}
      needsCurrent={mode === "change" && askCurrent}
      email={email}
      onClose={close}
      onSaved={() => {
        setHasPassword(true);
        setForced(false);
      }}
    />
  );
}

export function PasswordDialog({
  mode,
  email,
  onClose,
  needsCurrent = false,
  fromButton = false,
  forced = false,
  onSaved,
}: {
  mode: "set" | "change";
  email: string;
  onClose: () => void;
  needsCurrent?: boolean;
  fromButton?: boolean;
  forced?: boolean;
  onSaved?: () => void;
}) {
  const [current, setCurrent] = useState("");
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !forced && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, forced]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (needsCurrent && !current) return setError("Enter your current password.");
    const problem = validateNewPassword(pw, confirm, email);
    if (problem) return setError(problem);
    if (needsCurrent && pw === current) return setError("Choose a password different from your current one.");
    setBusy(true);
    setError("");
    // The server checks the current password and its rules, then saves.
    const r = await changePassword(pw, needsCurrent ? current : undefined);
    setBusy(false);
    if (!r.ok) return setError(r.message ?? "The password could not be saved. Please try again.");
    onSaved?.();
    setDone(true);
    setTimeout(onClose, 1800);
  }

  const input =
    "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-clay focus:outline-none dark:bg-dark-bg";
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="pw-title" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 dark:bg-black/60">
      <form onSubmit={save} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-xl dark:bg-dark-card">
        <div>
          <h2 id="pw-title" className="text-lg font-bold">
            {mode === "set" ? "Set a password" : "Change your password"}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {mode === "set"
              ? fromButton
                ? `For ${email}. You have signed in with one-time codes so far; set a password to sign in with it next time. Codes will still work.`
                : "You signed in with a one-time code. Set a password so next time you can sign in with your email and password. Codes will still work."
              : forced
                ? `For ${email}. Your teacher gave you a temporary password. Enter it as the current password, then choose your own.`
                : `For ${email}. Enter your current password, then the new one twice.`}
          </p>
        </div>
        {done ? (
          <p role="status" className="rounded-lg bg-sage-tint px-3 py-2.5 text-sm font-medium text-deep-sage">
            Password saved.
          </p>
        ) : (
          <>
            {needsCurrent && (
              <label className="block space-y-1 text-sm font-medium">
                <span>Current password</span>
                <input
                  ref={first}
                  type={show ? "text" : "password"}
                  autoComplete="current-password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                  className={input}
                />
              </label>
            )}
            <label className="block space-y-1 text-sm font-medium">
              <span>New password</span>
              <input
                ref={needsCurrent ? undefined : first}
                type={show ? "text" : "password"}
                autoComplete="new-password"
                value={pw}
                onChange={(e) => setPw(e.target.value)}
                className={input}
              />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              <span>Re-enter new password</span>
              <input type={show ? "text" : "password"} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
            </label>
            <div className="flex items-center justify-between gap-3 text-xs text-muted">
              <span>At least 8 characters, with a letter and a number.</span>
              <button type="button" onClick={() => setShow((s) => !s)} className="inline-flex shrink-0 items-center gap-1 font-semibold hover:text-ink" aria-pressed={show}>
                {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />} {show ? "Hide" : "Show"}
              </button>
            </div>
            {error && (
              <p role="alert" className="text-sm text-rose">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              {!forced && (
                <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-muted hover:bg-mist hover:text-ink">
                {mode === "set" && !fromButton ? "Not now" : "Cancel"}
              </button>
              )}
              <button type="submit" disabled={busy} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50">
                {busy ? "Saving…" : "Save password"}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
