// Wingfold Edu: Edge Function "admin-sync". Lets the OWNER of Wingfold Control appoint, change and remove the institute admin and the
// department admins of Wingfold Edu, without touching SQL. Every change is written to the Edu admin audit log.
//
// One self-contained file for pasting into the Supabase dashboard editor. Leave "Verify JWT with legacy secret" OFF: the function checks the caller.
// Secrets (Edge Functions > Secrets): CONTROL_SUPABASE_URL and CONTROL_SERVICE_ROLE_KEY (the same two as promoted-sync).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Rules: only a Control staff member with the owner role may call it. It never changes a student's account, never makes a second row for the
// same role and department, and refuses to remove the last institute admin. Moving a person from institute admin to department admin (or
// back) ends the old appointment and starts the new one in one step.

export type AdminRole = "institute_admin" | "dept_admin";
export interface Assignment { id: string; user_id: string; role: string; department: string | null }
export interface SetRequest { email: string; role: AdminRole; department: string | null }

export function parseSet(body: unknown): { ok: true; req: SetRequest } | { ok: false; message: string } {
  const b = (body ?? {}) as { email?: unknown; role?: unknown; department?: unknown };
  const email = String(b.email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) return { ok: false, message: "Enter a valid e-mail address." };
  if (b.role !== "institute_admin" && b.role !== "dept_admin") return { ok: false, message: "Choose institute admin or department admin." };
  const department = String(b.department ?? "").replace(/\s+/g, " ").trim();
  if (b.role === "dept_admin" && (department.length < 2 || department.length > 80)) return { ok: false, message: "Give the department name (2 to 80 characters)." };
  return { ok: true, req: { email, role: b.role, department: b.role === "dept_admin" ? department : null } };
}

export interface Plan { noop: boolean; revoke: string[]; insert: boolean; error?: string }

/**
 * What to do for one person, given every active institute-admin and department-admin appointment in the system.
 * Their other-kind appointments end (institute to department or back); same-kind appointments for other departments stay.
 */
export function planChange(active: Assignment[], userId: string | null, req: SetRequest): Plan {
  const mine = userId ? active.filter((a) => a.user_id === userId) : [];
  const same = mine.find((a) => a.role === req.role && (req.role === "institute_admin" || (a.department ?? "").toLowerCase() === (req.department ?? "").toLowerCase()));
  if (same) return { noop: true, revoke: [], insert: false };
  const revoke = mine.filter((a) => a.role !== req.role).map((a) => a.id);
  const instBefore = active.filter((a) => a.role === "institute_admin");
  const instAfter = instBefore.filter((a) => !revoke.includes(a.id)).length + (req.role === "institute_admin" ? 1 : 0);
  if (instBefore.length > 0 && instAfter === 0) return { noop: false, revoke: [], insert: false, error: "That would leave the institute with no institute admin. Appoint another institute admin first." };
  return { noop: false, revoke, insert: true };
}

export function canRemove(active: Assignment[], target: Assignment): string | null {
  if (target.role === "institute_admin" && active.filter((a) => a.role === "institute_admin").length <= 1) return "This is the only institute admin. Appoint another one first.";
  return null;
}

// ----------------------------------------------------------------------------------------------
// Server
// ----------------------------------------------------------------------------------------------
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined) ?? "";

async function controlOwner(token: string): Promise<string | null> {
  const url = env("CONTROL_SUPABASE_URL").replace(/\/+$/, "");
  const key = env("CONTROL_SERVICE_ROLE_KEY");
  if (!url || !key || !token) return null;
  const u = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  if (!u.ok) return null;
  const j = (await u.json()) as { id?: string; email?: string };
  if (typeof j.id !== "string") return null;
  const r = await fetch(`${url}/rest/v1/control_staff?select=role&active=eq.true&user_id=eq.${j.id}`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return null;
  const rows = (await r.json()) as { role?: string }[];
  return rows[0]?.role === "owner" ? (j.email ?? "owner") : null;
}

/** A student or collaborator account cannot be appointed, unless the person already holds an admin appointment (then they are staff already, and may be moved between admin roles). */
export function isBlockedAccount(hasStudentRow: boolean, profileRole: string | undefined, alreadyAdmin: boolean): boolean {
  if (alreadyAdmin) return false;
  return hasStudentRow || profileRole === "student" || profileRole === "collaborator";
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
  const base = env("SUPABASE_URL").replace(/\/+$/, "");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const h = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  try {
    const actor = await controlOwner(token);
    if (!actor) return json({ ok: false, error: "owner_only", message: "Only the owner signed in to Wingfold Control can change administrators." }, 403);
    const body = (await req.json()) as { action?: string; id?: string };

    const load = async () => {
      const r = await fetch(`${base}/rest/v1/admin_assignments?select=id,user_id,role,department,valid_from,created_at,profiles!admin_assignments_user_id_fkey(email,full_name)&revoked_at=is.null&role=in.(institute_admin,dept_admin)&order=created_at`, { headers: h });
      if (!r.ok) throw new Error("load");
      return (await r.json()) as (Assignment & { created_at: string; profiles: { email: string; full_name: string } | null })[];
    };
    const audit = (action: string, subject: string, department: string | null, detail: Record<string, unknown>) =>
      fetch(`${base}/rest/v1/admin_audit_log`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ actor_name: `Wingfold Control: ${actor}`, action, subject_type: "admin", subject, department, detail }) });

    if (body.action === "list") {
      const rows = await load();
      return json({ ok: true, admins: rows.map((a) => ({ id: a.id, email: a.profiles?.email ?? "", name: a.profiles?.full_name ?? "", role: a.role, department: a.department, since: a.created_at })) });
    }

    if (body.action === "revoke") {
      const rows = await load();
      const target = rows.find((a) => a.id === body.id);
      if (!target) return json({ ok: false, error: "unknown", message: "That appointment is no longer active." }, 404);
      const why = canRemove(rows, target);
      if (why) return json({ ok: false, error: "last_institute_admin", message: why }, 409);
      const up = await fetch(`${base}/rest/v1/admin_assignments?id=eq.${target.id}&revoked_at=is.null`, { method: "PATCH", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ revoked_at: new Date().toISOString() }) });
      if (!up.ok) return json({ ok: false, error: "failed", message: "The change could not be saved." }, 502);
      await audit("revoke", target.user_id, target.department, { role: target.role, email: target.profiles?.email ?? "" });
      return json({ ok: true });
    }

    if (body.action === "set") {
      const p = parseSet(body);
      if (!p.ok) return json({ ok: false, error: "invalid", message: p.message }, 400);
      const { req: r } = p;
      // The person: an existing account that is not a student's, or a new confirmed account (they sign in with an e-mailed code).
      let prof = ((await (await fetch(`${base}/rest/v1/profiles?select=id,role&email=eq.${encodeURIComponent(r.email)}`, { headers: h })).json()) as { id?: string; role?: string }[])[0];
      if (prof?.id) {
        const st = (await (await fetch(`${base}/rest/v1/students?select=id&limit=1&user_id=eq.${prof.id}`, { headers: h })).json()) as unknown[];
        const held = (await (await fetch(`${base}/rest/v1/admin_assignments?select=id&limit=1&revoked_at=is.null&user_id=eq.${prof.id}`, { headers: h })).json()) as unknown[];
        if (isBlockedAccount(Array.isArray(st) && st.length > 0, prof.role, Array.isArray(held) && held.length > 0)) return json({ ok: false, error: "not_staff", message: "That address belongs to a student or collaborator account. Use a staff address." }, 409);
      } else {
        const g = (await (await fetch(`${base}/rest/v1/role_grants?select=role&email=eq.${encodeURIComponent(r.email)}`, { headers: h })).json()) as { role?: string }[];
        if (!g[0]) await fetch(`${base}/rest/v1/role_grants`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ email: r.email, role: "teacher" }) });
        const c = await fetch(`${base}/auth/v1/admin/users`, { method: "POST", headers: h, body: JSON.stringify({ email: r.email, email_confirm: true }) });
        if (!c.ok) return json({ ok: false, error: "no_account", message: "The account could not be created. Try again." }, 502);
        for (let i = 0; i < 4 && !prof?.id; i++) {
          prof = ((await (await fetch(`${base}/rest/v1/profiles?select=id,role&email=eq.${encodeURIComponent(r.email)}`, { headers: h })).json()) as { id?: string; role?: string }[])[0];
          if (!prof?.id) await new Promise((res) => setTimeout(res, 400));
        }
        if (!prof?.id) return json({ ok: false, error: "no_account", message: "The account was created but its profile is not ready. Try again in a moment." }, 502);
      }
      const active = await load();
      const plan = planChange(active, prof.id, r);
      if (plan.error) return json({ ok: false, error: "last_institute_admin", message: plan.error }, 409);
      if (plan.noop) return json({ ok: true, unchanged: true, message: "They already hold that role." });
      for (const id of plan.revoke) await fetch(`${base}/rest/v1/admin_assignments?id=eq.${id}`, { method: "PATCH", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ revoked_at: new Date().toISOString() }) });
      const ins = await fetch(`${base}/rest/v1/admin_assignments`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ user_id: prof.id, role: r.role, department: r.department, note: `Set from Wingfold Control by ${actor}` }) });
      if (!ins.ok) return json({ ok: false, error: "failed", message: "The change could not be saved." }, 502);
      await audit(plan.revoke.length ? "change_role" : "appoint", prof.id, r.department, { email: r.email, role: r.role, endedAppointments: plan.revoke.length });
      return json({ ok: true, moved: plan.revoke.length > 0 });
    }
    return json({ ok: false, error: "bad_request", message: "Unknown request." }, 400);
  } catch {
    return json({ ok: false, error: "failed", message: "Wingfold Edu could not be reached. Try again." }, 502);
  }
}
if (typeof Deno !== "undefined") Deno.serve(handler);
