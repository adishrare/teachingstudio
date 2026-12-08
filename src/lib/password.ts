/**
 * Setting a password after a one-time-code sign-in (SEC: users may add or reset a password).
 * Supabase does not tell the app whether an account has a password, so the app keeps a flag,
 * user_metadata.password_set, set when the user saves a password or signs in with one.
 */

export type SignInMethod = "otp" | "password" | "oauth" | "other";

/** Map Supabase's authentication method names to ours. */
export function methodOf(raw: string | undefined): SignInMethod {
  if (raw === "otp" || raw === "magiclink" || raw === "email/signup" || raw === "recovery") return "otp";
  if (raw === "password") return "password";
  if (raw === "oauth" || raw === "sso/saml") return "oauth";
  return "other";
}

/**
 * After a sign-in:
 * - "ask": signed in with a one-time code and has no password yet (and has not said "Not now" for this sign-in);
 * - "mark": signed in with a password, so the account has one; record that without asking;
 * - "none": nothing to do (Google sign-in, or a password is already set).
 */
export function promptDecision(o: { lastMethod: SignInMethod; passwordSet: boolean; dismissed: boolean }): "ask" | "mark" | "none" {
  if (o.passwordSet) return "none";
  if (o.lastMethod === "password") return "mark";
  if (o.lastMethod === "otp" && !o.dismissed) return "ask";
  return "none";
}

/** Rules for a new password; returns the problem in plain words, or null when it is fine. */
export function validateNewPassword(password: string, confirm: string, email = ""): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (password.length > 72) return "Use at most 72 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use at least one letter and one number.";
  const name = email.split("@")[0]?.toLowerCase() ?? "";
  if (name.length >= 4 && password.toLowerCase().includes(name)) return "Do not use your email name in the password.";
  if (password !== confirm) return "The two passwords do not match.";
  return null;
}

/** Plain-language versions of Supabase's password errors. */
export function passwordErrorMessage(e: { message?: string; code?: string } | null | undefined): string {
  const m = `${e?.code ?? ""} ${e?.message ?? ""}`.toLowerCase();
  if (m.includes("same_password") || m.includes("different from the old")) return "Choose a password different from your current one.";
  if (m.includes("weak_password") || m.includes("weak")) return "That password is too easy to guess. Try a longer one with letters, numbers and symbols.";
  if (m.includes("reauthentication")) return "For security, sign out, sign in again with a one-time code, and then set your password.";
  if (m.includes("session") || m.includes("jwt")) return "Your sign-in has expired. Sign in again, then set your password.";
  return "The password could not be saved. Please try again.";
}
