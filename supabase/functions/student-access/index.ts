// Wingfold Edu — Edge Function "student-access": the first sign-in for students.
//
// One self-contained file, so it can be pasted into the Supabase dashboard editor.
// IMPORTANT: this function is called before anyone is signed in, so in its settings turn OFF
// "Verify JWT with legacy secret" (the function checks everything itself).
//
// Steps (the person is a student who has not signed in before):
//   start   institute roll no + university roll no + email. The roll numbers must belong to a student a
//           teacher added, and the email must be the one on record for that student. Then a one-time link
//           (valid 30 minutes) is mailed to that email, from the single Wingfold Edu sender address.
//   verify  the link's token. The account for that email is created (email confirmed) and the student
//           records are linked to it. The app then asks Supabase to mail a 6-digit sign-in code.
//
// Secrets (Edge Function Secrets, never in code): APP_URL (the address of the live site, e.g.
// https://teachingstudio.vercel.app), MAIL_API_KEY, MAIL_FROM (the sender address, verified with the mail
// service), optional MAIL_FROM_NAME (default "Wingfold Edu") and MAIL_PROVIDER ("resend" or "brevo"; default
// "resend"). SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase itself.

// ----------------------------------------------------------------------------------------------
// Pure parts (unit-tested)
// ----------------------------------------------------------------------------------------------

export const LINK_MINUTES = 30;
export const WAIT_MINUTES = 15;
export const MAX_PER_EMAIL_WINDOW = 4;
export const MAX_PER_ROLLS_DAY = 10;

/** A roll number as typed: letters, digits, "/", "-", ".", spaces; 3 to 30 characters. Otherwise null. */
export function normalizeRoll(v: unknown): string | null {
  const s = String(v ?? "").trim().replace(/\s+/g, " ");
  return /^[A-Za-z0-9][A-Za-z0-9/. -]{1,28}[A-Za-z0-9]$/.test(s) ? s : null;
}

export function normalizeEmail(v: unknown): string | null {
  const s = String(v ?? "").trim().toLowerCase();
  return s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

/** "riya.sen@institute.edu.in" → "r***@institute.edu.in". */
export function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  return `${(name ?? "").slice(0, 1)}***@${domain ?? ""}`;
}

export interface StudentRow {
  id: string;
  name: string;
  email: string;
  user_id: string | null;
}

export type StartDecision =
  | { ok: true; studentIds: string[]; name: string }
  | { ok: false; reason: "not_found" | "email_mismatch" | "already_registered" | "not_student" | "domain"; message: string; hint?: string };

export const MESSAGES = {
  not_found:
    "We could not find these roll numbers. Please check both numbers and try again. If they are right, your teacher has not added you to Wingfold Edu yet: please ask them to add you.",
  email_mismatch: "That is not the email your institute has for you. Please use the email your teacher or institute gave, or ask your teacher to correct it.",
  already_registered: "You already have an Wingfold Edu account. Please sign in with a one-time code on the sign-in page.",
  not_student: "This email cannot be used to register as a student.",
  domain: "Registration is open only to your institute's email addresses.",
  too_many: "Too many attempts. Please wait 15 minutes and try again.",
  invalid_link: "This link is not valid any more. Please register again to get a new link.",
  mail_not_set: "Wingfold Edu cannot send email yet. Please tell your teacher.",
} as const;

/** What to do with a request, given the student records the roll numbers match. */
export function decideStart(o: {
  records: StudentRow[];
  email: string;
  profileRole: string | null;
  allowedDomains: string[];
}): StartDecision {
  if (o.records.length === 0) return { ok: false, reason: "not_found", message: MESSAGES.not_found };
  if (o.allowedDomains.length > 0 && !o.allowedDomains.some((d) => d.toLowerCase() === o.email.split("@")[1])) return { ok: false, reason: "domain", message: MESSAGES.domain };
  if (o.profileRole && o.profileRole !== "student") return { ok: false, reason: "not_student", message: MESSAGES.not_student };
  const onRecord = [...new Set(o.records.map((r) => r.email.trim().toLowerCase()).filter(Boolean))];
  if (!onRecord.includes(o.email)) return { ok: false, reason: "email_mismatch", message: MESSAGES.email_mismatch, hint: onRecord[0] ? maskEmail(onRecord[0]) : undefined };
  if (o.records.every((r) => r.user_id)) return { ok: false, reason: "already_registered", message: MESSAGES.already_registered };
  return { ok: true, studentIds: o.records.map((r) => r.id), name: o.records[0]!.name };
}

export function buildMail(o: { link: string; institute: string; fromName: string; name: string }) {
  const org = o.institute || "your institute";
  const first = o.name.trim().split(/\s+/)[0] || "there";
  const text = `Hello ${first},\n\nYou asked to register on Wingfold Edu for ${org}. Open this link to confirm your email (it works for ${LINK_MINUTES} minutes, once):\n\n${o.link}\n\nAfter that, Wingfold Edu emails you a 6-digit code to sign in.\n\nIf you did not ask for this, ignore this email: nothing happens.\n\n${o.fromName}`;
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const html = `<p>Hello ${esc(first)},</p><p>You asked to register on Wingfold Edu for ${esc(org)}. Confirm your email with this link (it works for ${LINK_MINUTES} minutes, once):</p><p><a href="${esc(o.link)}">Confirm my email</a></p><p>After that, Wingfold Edu emails you a 6-digit code to sign in.</p><p style="color:#666">If you did not ask for this, ignore this email: nothing happens.</p>`;
  return { subject: `Confirm your email for Wingfold Edu (${org})`, text, html };
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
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

/**
 * The mail key as the service wants it. Pasting often adds spaces or quotes, and Brevo's newer keys are
 * shown as a base64 bundle ({"api_key":"xkeysib-..."}) that must be unwrapped first.
 */
export function normalizeMailKey(raw: string): string {
  let k = String(raw ?? "").trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  if (k.startsWith("eyJ")) {
    try {
      const j = JSON.parse(atob(k)) as { api_key?: unknown };
      if (typeof j.api_key === "string" && j.api_key.trim()) k = j.api_key.trim();
    } catch { /* not a bundle: use as pasted */ }
  }
  return k;
}

/** What the key looks like, without revealing it: for the logs. */
export function mailKeyShape(k: string): string {
  if (k.startsWith("xkeysib-")) return "brevo-api-key";
  if (k.startsWith("xsmtpsib-")) return "brevo-SMTP-key (wrong kind)";
  if (k.startsWith("re_")) return "resend-key";
  if (k.startsWith("eyJ")) return "base64-bundle";
  return `other(len ${k.length})`;
}

async function sendMail(to: string, m: { subject: string; text: string; html: string }) {
  const key = normalizeMailKey(env("MAIL_API_KEY"));
  const from = env("MAIL_FROM");
  const fromName = env("MAIL_FROM_NAME") || "Wingfold Edu";
  if (!key || !from) throw new Error("mail_not_set");
  const brevo = env("MAIL_PROVIDER").toLowerCase() === "brevo";
  const r = brevo
    ? await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({ sender: { name: fromName, email: from }, to: [{ email: to }], subject: m.subject, textContent: m.text, htmlContent: m.html }),
      })
    : await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: `${fromName} <${from}>`, to: [to], subject: m.subject, text: m.text, html: m.html }),
      });
  if (!r.ok) {
    // Log the service's own explanation (never the key) so the Edge Function logs show why.
    const why = (await r.text().catch(() => "")).slice(0, 300);
    console.error(`mail refused by ${brevo ? "brevo" : "resend"}: HTTP ${r.status} ${why} (key looks like: ${mailKeyShape(key)})`);
    throw new Error(`mail ${r.status}`);
  }
}

const q = encodeURIComponent;

async function start(body: Record<string, unknown>) {
  const inst = normalizeRoll(body.instituteRollNo);
  const uni = normalizeRoll(body.universityRollNo);
  const email = normalizeEmail(body.email);
  if (!inst || !uni) return { ok: false, reason: "not_found", message: MESSAGES.not_found };
  if (!email) return { ok: false, reason: "bad_email", message: "Please enter a valid email address." };
  if (!env("APP_URL") || !env("MAIL_API_KEY") || !env("MAIL_FROM")) return { ok: false, reason: "mail_not_set", message: MESSAGES.mail_not_set };

  // Limit requests: per email per hour, per pair of roll numbers per day.
  const emailKey = await sha256Hex(email);
  const rollsKey = await sha256Hex(`${inst.toLowerCase()}|${uni.toLowerCase()}`);
  const hour = q(new Date(Date.now() - WAIT_MINUTES * 60_000).toISOString());
  const day = q(new Date(Date.now() - 86400_000).toISOString());
  const [byEmail, byRolls] = await Promise.all([
    db<{ id: string }[]>(`student_access_log?kind=eq.email&key_hash=eq.${emailKey}&created_at=gt.${hour}&select=id`),
    db<{ id: string }[]>(`student_access_log?kind=eq.rolls&key_hash=eq.${rollsKey}&created_at=gt.${day}&select=id`),
  ]);
  if (byEmail.length >= MAX_PER_EMAIL_WINDOW || byRolls.length >= MAX_PER_ROLLS_DAY) return { ok: false, reason: "too_many", message: MESSAGES.too_many };
  await db("student_access_log", { method: "POST", body: JSON.stringify([{ kind: "email", key_hash: emailKey }, { kind: "rolls", key_hash: rollsKey }]) });
  await db("rpc/student_access_cleanup", { method: "POST", body: "{}" }).catch(() => undefined);

  const [records, profile, domains, uniSetting] = await Promise.all([
    db<StudentRow[]>(`students?institute_roll_no=ilike.${q(inst)}&university_roll_no=ilike.${q(uni)}&select=id,name,email,user_id&limit=200`),
    db<{ role: string }[]>(`profiles?email=eq.${q(email)}&select=role&limit=1`),
    db<{ value: string[] }[]>(`app_settings?key=eq.allowed_email_domains&select=value`),
    db<{ value: { name?: string } }[]>(`app_settings?key=eq.university&select=value`),
  ]);
  const decision = decideStart({ records, email, profileRole: profile[0]?.role ?? null, allowedDomains: Array.isArray(domains[0]?.value) ? domains[0]!.value : [] });
  if (!decision.ok) return decision;

  const token = newToken();
  await db("student_access_tokens", {
    method: "POST",
    body: JSON.stringify({ token_hash: await sha256Hex(token), email, student_ids: decision.studentIds, expires_at: new Date(Date.now() + LINK_MINUTES * 60_000).toISOString() }),
  });
  const link = `${env("APP_URL").replace(/\/+$/, "")}/student-verify/?token=${token}`;
  try {
    await sendMail(email, buildMail({ link, institute: uniSetting[0]?.value?.name ?? "", fromName: env("MAIL_FROM_NAME") || "Wingfold Edu", name: decision.name }));
  } catch (e) {
    console.error("student-access mail_failed", e instanceof Error ? e.message : String(e));
    return { ok: false, reason: "mail_failed", message: "We could not send the email just now. Please try again in a few minutes." };
  }
  return { ok: true, sentTo: maskEmail(email) };
}

async function verify(body: Record<string, unknown>) {
  const token = String(body.token ?? "").trim();
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return { ok: false, reason: "invalid_link", message: MESSAGES.invalid_link };
  const now = q(new Date().toISOString());
  // Taking the token is one step, so a link works once even if clicked twice at the same moment.
  const taken = await db<{ email: string; student_ids: string[] }[]>(
    `student_access_tokens?token_hash=eq.${await sha256Hex(token)}&used_at=is.null&expires_at=gt.${now}`,
    { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ used_at: new Date().toISOString() }) }
  );
  const t = taken[0];
  if (!t) return { ok: false, reason: "invalid_link", message: MESSAGES.invalid_link };

  const students = await db<StudentRow[]>(`students?id=in.(${t.student_ids.join(",")})&select=id,name,email,user_id`);
  let userId = students.find((s) => s.user_id)?.user_id ?? null;
  if (!userId) {
    const key = env("SUPABASE_SERVICE_ROLE_KEY");
    const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/admin/users`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email: t.email, email_confirm: true, user_metadata: { full_name: students[0]?.name ?? "" } }),
    });
    if (r.ok) userId = ((await r.json()) as { id: string }).id;
    else {
      // The account may exist already (an earlier registration): use it.
      const existing = await db<{ id: string }[]>(`profiles?email=eq.${q(t.email)}&select=id&limit=1`);
      userId = existing[0]?.id ?? null;
      if (!userId) return { ok: false, reason: "account_failed", message: "We could not create your account. Please ask your teacher or institute for help." };
    }
  }
  await db(`students?id=in.(${t.student_ids.join(",")})`, { method: "PATCH", body: JSON.stringify({ user_id: userId, email: t.email }) });
  return { ok: true, email: t.email };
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
    if (body.action === "start") return json(await start(body));
    if (body.action === "verify") return json(await verify(body));
    return json({ ok: false, reason: "bad_request" }, 400);
  } catch {
    return json({ ok: false, reason: "error", message: "Something went wrong. Please try again in a few minutes." }, 500);
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
