/**
 * Teacher registration and sign-in helpers (pure, so they can be unit-tested).
 * Registration: email -> 6-digit code -> details -> password. Later sign-ins use the password, plus the
 * authenticator-app code if the teacher switched that on.
 */
import { validateNewPassword } from "./password";

/** Passwords that are common enough to be guessed first. Compared in lower case, with trailing digits ignored. */
const COMMON = new Set([
  "password", "passw0rd", "password1", "qwerty", "qwertyuiop", "letmein", "welcome", "iloveyou", "admin", "administrator",
  "abc123", "monkey", "dragon", "football", "baseball", "sunshine", "princess", "master", "login", "teacher", "teaching",
  "student", "college", "university", "india", "kolkata", "eduloom", "wingfold", "wingfoldedu", "teachingstudio", "changeme", "default", "trustno1",
  "123456", "12345678", "123456789", "1q2w3e4r", "qazwsx", "zaq12wsx", "pass1234", "test1234",
]);

export function isCommonPassword(p: string): boolean {
  const base = p.toLowerCase().replace(/[\d!@#$%^&*._-]+$/, "");
  return COMMON.has(p.toLowerCase()) || (base.length >= 4 && COMMON.has(base));
}

/** The problem with a new password in plain words, or null. Adds the common-password check to the shared rules. */
export function checkNewPassword(password: string, confirm: string, email = ""): string | null {
  const base = validateNewPassword(password, confirm, email);
  if (base) return base;
  if (isCommonPassword(password)) return "That password is one of the most common ones. Choose something less guessable.";
  return null;
}

export type Strength = { score: 0 | 1 | 2 | 3 | 4; label: "Too short" | "Weak" | "Fair" | "Good" | "Strong" };

/** A rough meter for the password box: length first, then variety. Not a security guarantee. */
export function passwordStrength(p: string): Strength {
  if (p.length < 8) return { score: 0, label: "Too short" };
  if (isCommonPassword(p)) return { score: 1, label: "Weak" };
  let s = 1;
  if (p.length >= 10) s++;
  if (p.length >= 14) s++;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  if (kinds >= 3) s++;
  const score = Math.min(4, s) as 1 | 2 | 3 | 4;
  return { score, label: (["Weak", "Weak", "Fair", "Good", "Strong"] as const)[score] };
}

/** Seconds to wait before the next try after this many wrong passwords in a row: free for the first 4, then 15 s doubling to 10 minutes. */
export function waitAfterFailures(failures: number): number {
  if (failures < 5) return 0;
  return Math.min(600, 15 * 2 ** (failures - 5));
}

/** Seconds before another code may be asked for. */
export const OTP_RESEND_SECONDS = 60;

export interface RegistrationInput {
  name: string;
  email: string;
  institution: string;
  country: string;
  designation: string;
}

/** Problem with the registration form in plain words, or null. */
export function checkRegistration(i: RegistrationInput): string | null {
  if (i.name.trim().length < 2) return "Enter your full name.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.email.trim()) || i.email.length > 254) return "Enter a valid email address.";
  if (i.institution.trim().length < 2) return "Enter the name of your institution.";
  if (i.country.trim().length < 2) return "Enter your country.";
  return null;
}

export const REGISTER_REASON: Record<string, string> = {
  signin: "Your sign-in has expired. Please start again.",
  closed: "Teacher registration is not open yet. If your institute has set you up, sign in with the email address it gave you.",
  student_account: "This email belongs to a student account. Use a different email address to register as a teacher.",
  collaborator: "This email is registered as a guest collaborator. Use a different email address to register as a teacher.",
  details: "Please fill in your name, institution and country.",
};

/** Whether a session still needs the authenticator code (the account has the app set up, this session has not used it). */
export function needsCode(aal: { currentLevel?: string | null; nextLevel?: string | null } | null | undefined): boolean {
  return !!aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2";
}

/** The browser or app may remember which tab to open: password once the person has a password. */
export const HAS_PASSWORD_KEY = "ts_has_password";
