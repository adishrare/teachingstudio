// Wingfold Edu — Edge Function "promoted-sync": makes Wingfold Edu accounts for the addresses staff add as Promoted users in
// Wingfold Control, so each person can sign in with an e-mailed code (OTP) and then choose a password.
//
// One self-contained file, so it can be pasted into the Supabase dashboard editor.
// Leave "Verify JWT with legacy secret" OFF; the function checks the caller itself.
//
// Secrets (Edge Functions > Secrets): CONTROL_SUPABASE_URL and CONTROL_SERVICE_ROLE_KEY (the same two as access-check).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase itself.
//
// The caller is a Wingfold Control staff member (owner or developer): the page sends its own Control sign-in token and this
// function asks Control who that is. For each address it (1) grants the teacher role, (2) creates the confirmed account if there
// is none. No e-mail is sent here: the person opens Wingfold Edu, asks for a sign-in code, and is then asked to set a password.
//
// ----------------------------------------------------------------------------------------------
// Pure parts (unit-tested)
// ----------------------------------------------------------------------------------------------

export const MAX_ADDRESSES = 500;

/** Addresses from a list or pasted text: lower-case, de-duplicated, valid ones only. */
export function parseEmails(input: unknown): { valid: string[]; invalid: string[] } {
  const raw = Array.isArray(input) ? input.map(String) : typeof input === "string" ? input.split(/[\s,;<>"']+/) : [];
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const r of raw) {
    const e = r.trim().toLowerCase();
    if (!e || seen.has(e)) continue;
    seen.add(e);
    (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.length <= 200 ? valid : invalid).push(e);
  }
  return { valid: valid.slice(0, MAX_ADDRESSES), invalid };
}

export type SyncStatus = "created" | "exists" | "upgraded" | "kept_role" | "student" | "failed";
export interface SyncRow { email: string; status: SyncStatus; message: string }

export function describe(status: SyncStatus): string {
  return {
    created: "Account created. They can sign in with an e-mailed code, then choose a password.",
    exists: "Already has an account. They sign in as usual.",
    upgraded: "Already had an account; it now has the teacher role.",
    kept_role: "Already has a higher role in Wingfold Edu, which was kept.",
    student: "This address is a student's account in Wingfold Edu, so its role was not changed.",
    failed: "Could not be set up. Try again.",
  }[status];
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

async function controlStaff(token: string): Promise<boolean> {
  const url = env("CONTROL_SUPABASE_URL").replace(/\/+$/, "");
  const key = env("CONTROL_SERVICE_ROLE_KEY");
  if (!url || !key || !token) return false;
  const u = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  if (!u.ok) return false;
  const id = (await u.json())?.id;
  if (typeof id !== "string") return false;
  const r = await fetch(`${url}/rest/v1/control_staff?select=role&active=eq.true&user_id=eq.${id}`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return false;
  const rows = (await r.json()) as { role?: string }[];
  return rows[0]?.role === "owner" || rows[0]?.role === "developer";
}

async function setUp(email: string): Promise<SyncRow> {
  const base = env("SUPABASE_URL").replace(/\/+$/, "");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const h = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const row = (status: SyncStatus): SyncRow => ({ email, status, message: describe(status) });
  try {
    // 1. the teacher role, unless the address already holds a higher one
    const g = (await (await fetch(`${base}/rest/v1/role_grants?select=role&email=eq.${encodeURIComponent(email)}`, { headers: h })).json()) as { role?: string }[];
    let keptRole = false;
    if (g[0]?.role && g[0].role !== "teacher") keptRole = true;
    if (!g[0]) {
      const ins = await fetch(`${base}/rest/v1/role_grants`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ email, role: "teacher" }) });
      if (!ins.ok) return row("failed");
    }
    // 2. the account
    const c = await fetch(`${base}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email, email_confirm: true }) });
    if (c.ok) return row("created");
    const err = (await c.json().catch(() => ({}))) as { error_code?: string; msg?: string; message?: string };
    if (!(err.error_code === "email_exists" || /already|registered|exists/i.test(`${err.msg ?? ""} ${err.message ?? ""}`))) return row("failed");
    // The address already has an account: make it a teacher unless it is a student's or has a higher role.
    const p = (await (await fetch(`${base}/rest/v1/profiles?select=id,role&email=eq.${encodeURIComponent(email)}`, { headers: h })).json()) as { id?: string; role?: string }[];
    const prof = p[0];
    if (!prof?.id) return row("exists");
    if (prof.role && prof.role !== "student") return row(keptRole || prof.role !== "teacher" ? "kept_role" : "exists");
    const st = (await (await fetch(`${base}/rest/v1/students?select=id&limit=1&user_id=eq.${prof.id}`, { headers: h })).json()) as unknown[];
    if (Array.isArray(st) && st.length) return row("student");
    const up = await fetch(`${base}/rest/v1/profiles?id=eq.${prof.id}`, { method: "PATCH", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ role: "teacher" }) });
    return row(up.ok ? "upgraded" : "failed");
  } catch {
    return row("failed");
  }
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
  try {
    if (!(await controlStaff(token))) return json({ ok: false, error: "staff_only", message: "Only an owner or developer signed in to Wingfold Control can do this." }, 403);
    const body = (await req.json()) as { emails?: unknown };
    const { valid, invalid } = parseEmails(body.emails);
    if (!valid.length) return json({ ok: false, error: "no_addresses", message: "No valid e-mail addresses were given." }, 400);
    const results: SyncRow[] = [];
    for (const e of valid) results.push(await setUp(e));
    return json({ ok: true, results, invalid });
  } catch {
    return json({ ok: false, error: "failed", message: "Wingfold Edu could not be reached. Try again." }, 502);
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
