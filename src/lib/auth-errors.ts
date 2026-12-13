/**
 * When Google or an email link fails, Supabase sends the browser back with the reason in the
 * address (?error_description=… or #error_description=…). Without this, the person lands on a
 * page that silently sends them to /login/ and sign-in looks like it "does nothing".
 */

/** The raw reason Supabase put in the address, if any. */
export function authErrorFromUrl(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const pick = (p: URLSearchParams) => p.get("auth_error") || p.get("error_description") || p.get("error");
  const raw = pick(url.searchParams) || pick(hash);
  return raw ? raw.replace(/\+/g, " ").trim() || null : null;
}

/** The same reason, said plainly with what to do next. */
export function friendlyAuthError(raw: string): string {
  const r = raw.toLowerCase();
  if (r.includes("saving new user") || r.includes("limited to institute") || r.includes("signups not allowed") || r.includes("signup")) {
    return "This account is not allowed to sign in. Use the email address your institute gave you. If you did, ask your Wingfold Edu administrator to add your institute's email domain.";
  }
  if (r.includes("expired") || (r.includes("invalid") && r.includes("link"))) {
    return "That sign-in link has expired. Request a new OTP below.";
  }
  if (r.includes("access_denied") || r.includes("access denied") || r.includes("cancel")) {
    return "Google sign-in was cancelled. Try again, or use your email below.";
  }
  if (r.includes("provider is not enabled") || r.includes("unsupported provider")) {
    return "Google sign-in is not switched on yet. Use your email below.";
  }
  return `Sign-in did not complete: ${raw}. Try again, or use your email below.`;
}

/** "?auth_error=…" to carry the reason to the login page, or "" when there is none. */
export function authErrorQuery(href: string): string {
  const raw = authErrorFromUrl(href);
  return raw ? `?auth_error=${encodeURIComponent(raw)}` : "";
}
