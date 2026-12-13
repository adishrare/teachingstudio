// Wingfold Edu — Edge Function "account": password changes that are checked on the server.
//
// One self-contained file, so it can be pasted into the Supabase dashboard editor.
// Leave "Verify JWT with legacy secret" OFF; the function checks the signed-in person itself.
//
// Actions (the caller must be signed in):
//   change_password         { current?, next }. If the account already has a password, `current` must be right
//                           (checked here, with a limit on wrong tries). Then the password is changed.
//   reset_student_password  { studentId }. For the teacher who added the student (or an admin). Sets a random
//                           temporary password, shown once to the teacher; the student must change it at the
//                           next sign-in. Only for students, and only if the student has registered.
//
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase itself.

// ----------------------------------------------------------------------------------------------
// Pure parts (unit-tested)
// ----------------------------------------------------------------------------------------------

export const MAX_WRONG_PER_WINDOW = 5;
export const WINDOW_MINUTES = 15;
export const MAX_RESETS_PER_HOUR = 20;

/** Rules for a new password; the problem in plain words, or null when it is fine. Same rules as the app. */
export function validateNewPassword(password: unknown, email = ""): string | null {
  if (typeof password !== "string") return "Enter a new password.";
  if (password.length < 8) return "Use at least 8 characters.";
  if (password.length > 72) return "Use at most 72 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use at least one letter and one number.";
  const name = email.split("@")[0]?.toLowerCase() ?? "";
  if (name.length >= 4 && password.toLowerCase().includes(name)) return "Do not use your email name in the password.";
  return null;
}

/** A random temporary password: no look-alike characters, always a letter and a digit. */
export function temporaryPassword(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const all = letters + digits;
  const r = random(12);
  const chars = Array.from(r, (b) => all[b % all.length]!);
  chars[0] = letters[r[0]! % letters.length]!;
  chars[11] = digits[r[11]! % digits.length]!;
  return chars.join("");
}

export type ResetDecision = { ok: true } | { ok: false; reason: "not_found" | "not_yours" | "not_registered" | "not_student"; message: string };

export function decideReset(o: { student: { created_by: string | null; user_id: string | null } | null; callerId: string; callerIsAdmin: boolean; targetRole: string | null }): ResetDecision {
  if (!o.student) return { ok: false, reason: "not_found", message: "This student was not found." };
  if (!o.callerIsAdmin && o.student.created_by !== o.callerId) return { ok: false, reason: "not_yours", message: "You can reset the password only of students you added." };
  if (!o.student.user_id) return { ok: false, reason: "not_registered", message: "This student has not registered yet, so there is no password to reset. Ask them to use Register on the sign-in page." };
  if (o.targetRole !== null && o.targetRole !== "student") return { ok: false, reason: "not_student", message: "Only students' passwords can be reset here." };
  return { ok: true };
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ----------------------------------------------------------------------------------------------
// Server
// ----------------------------------------------------------------------------------------------

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined) ?? "";

async function db<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers as Record<string, string> | undefined) },
  });
  if (!r.ok) throw new Error(`db ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const t = await r.text();
  return (t ? JSON.parse(t) : null) as T;
}

interface AuthUser {
  id: string;
  email: string;
  user_metadata: Record<string, unknown>;
}

async function whoIs(auth: string): Promise<AuthUser | null> {
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json();
  return typeof u?.id === "string" ? { id: u.id, email: String(u.email ?? ""), user_metadata: (u.user_metadata ?? {}) as Record<string, unknown> } : null;
}

async function setPassword(userId: string, password: string, meta: Record<string, unknown>): Promise<"ok" | "weak" | "error"> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users/${userId}`, {
    method: "PUT",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ password, user_metadata: meta }),
  });
  if (r.ok) return "ok";
  const d = (await r.json().catch(() => ({}))) as { error_code?: string; code?: string | number; msg?: string; message?: string };
  return /weak_password/.test(`${d.error_code ?? ""} ${d.code ?? ""}`) || /weak|easy to guess/i.test(`${d.msg ?? ""} ${d.message ?? ""}`) ? "weak" : "error";
}

const WEAK = { ok: false, reason: "weak", message: "That password is too easy to guess. Try a longer one with letters, numbers and symbols." };

async function recent(kind: string, keyHash: string, minutes: number): Promise<number> {
  const since = new Date(Date.now() - minutes * 60000).toISOString();
  const rows = await db<{ id: string }[]>(`student_access_log?select=id&kind=eq.${kind}&key_hash=eq.${keyHash}&created_at=gte.${encodeURIComponent(since)}`);
  return rows.length;
}
const note = (kind: string, keyHash: string) => db("student_access_log", { method: "POST", body: JSON.stringify({ kind, key_hash: keyHash }) });

async function changePassword(user: AuthUser, body: Record<string, unknown>) {
  const problem = validateNewPassword(body.next, user.email);
  if (problem) return { ok: false, reason: "weak", message: problem };
  const next = body.next as string;
  const hasPassword = user.user_metadata.password_set === true;
  if (hasPassword) {
    const current = typeof body.current === "string" ? body.current : "";
    if (!current) return { ok: false, reason: "wrong_current", message: "Enter your current password." };
    const keyHash = await sha256Hex(user.id);
    if ((await recent("password", keyHash, WINDOW_MINUTES)) >= MAX_WRONG_PER_WINDOW)
      return { ok: false, reason: "too_many", message: `Too many wrong tries. Please wait ${WINDOW_MINUTES} minutes, or sign in with a one-time code.` };
    const check = await fetch(`${env("SUPABASE_URL")}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: env("SUPABASE_ANON_KEY"), "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email, password: current }),
    });
    if (!check.ok) {
      await note("password", keyHash);
      return { ok: false, reason: "wrong_current", message: "The current password is not correct." };
    }
    if (current === next) return { ok: false, reason: "same", message: "Choose a password different from your current one." };
  }
  const saved = await setPassword(user.id, next, { ...user.user_metadata, password_set: true, must_change_password: false });
  return saved === "ok" ? { ok: true } : saved === "weak" ? WEAK : { ok: false, reason: "error", message: "The password could not be saved. Please try again." };
}

async function resetStudentPassword(user: AuthUser, body: Record<string, unknown>) {
  const studentId = typeof body.studentId === "string" && /^[0-9a-f-]{36}$/i.test(body.studentId) ? body.studentId : null;
  if (!studentId) return { ok: false, reason: "bad_request", message: "This student was not found." };
  const keyHash = await sha256Hex(user.id);
  if ((await recent("reset", keyHash, 60)) >= MAX_RESETS_PER_HOUR) return { ok: false, reason: "too_many", message: "Too many resets in the last hour. Please try again later." };
  const rows = await db<{ created_by: string | null; user_id: string | null; email: string; name: string }[]>(`students?select=created_by,user_id,email,name&id=eq.${studentId}`);
  const student = rows[0] ?? null;
  const caller = await db<{ role: string }[]>(`profiles?select=role&id=eq.${user.id}`);
  const callerRole = caller[0]?.role ?? "";
  if (!["teacher", "admin"].includes(callerRole)) return { ok: false, reason: "not_yours", message: "Only teachers can reset a student's password." };
  const target = student?.user_id ? await db<{ role: string }[]>(`profiles?select=role&id=eq.${student.user_id}`) : [];
  const decision = decideReset({ student, callerId: user.id, callerIsAdmin: callerRole === "admin", targetRole: target[0]?.role ?? null });
  if (!decision.ok) return decision;
  const tmp = temporaryPassword();
  // Keep the student's other metadata, and make them choose their own password at the next sign-in.
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const cur = await fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users/${student!.user_id}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  const meta = cur.ok ? ((await cur.json()).user_metadata ?? {}) : {};
  const ok = await setPassword(student!.user_id!, tmp, { ...meta, password_set: true, must_change_password: true });
  if (ok !== "ok") return { ok: false, reason: "error", message: "The password could not be reset. Please try again." };
  await note("reset", keyHash);
  return { ok: true, temporaryPassword: tmp, email: student!.email, name: student!.name };
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, reason: "method" }, 405);
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, reason: "bad_request" }, 400);
  }
  try {
    const user = await whoIs(req.headers.get("Authorization") ?? "");
    if (!user) return json({ ok: false, reason: "signed_out", message: "Your sign-in has expired. Please sign in again." }, 401);
    if (body.action === "change_password") return json(await changePassword(user, body));
    if (body.action === "reset_student_password") return json(await resetStudentPassword(user, body));
    return json({ ok: false, reason: "bad_request" }, 400);
  } catch {
    return json({ ok: false, reason: "error", message: "Something went wrong. Please try again in a few minutes." }, 500);
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
