// Wingfold Edu — Edge Function "access-check": asks Wingfold Control whether the signed-in teacher may use the app.
//
// One self-contained file, so it can be pasted into the Supabase dashboard editor.
// Leave "Verify JWT with legacy secret" OFF; the function checks the signed-in person itself.
//
// Secrets to set on the Edu Supabase project (Edge Functions > Secrets):
//   CONTROL_SUPABASE_URL          the Control project's URL
//   CONTROL_SERVICE_ROLE_KEY      the Control project's service_role key (server only; never put it in the app)
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase itself.
//
// Answer: { allowed: boolean, reason, message, credits? }.
//   - Students and guests are not checked here (allowed).
//   - Teachers and administrators are checked against Control by email. An unknown teacher gets a Free customer.
//   - If Control is not set up or cannot be reached, the teacher is allowed (a short outage must not lock people out).

// ----------------------------------------------------------------------------------------------
// Pure parts (unit-tested)
// ----------------------------------------------------------------------------------------------

export interface AccessAnswer {
  allowed: boolean;
  reason: "ok" | "suspended" | "closed" | "expired" | "none" | "unchecked";
  message: string;
  credits?: unknown;
}

const CHECKED_ROLES = new Set(["teacher", "dept_admin", "institute_admin"]);
export const needsCheck = (role: string | null | undefined) => !!role && CHECKED_ROLES.has(role);

/** Turns Control's edu_check answer into allowed / not allowed with a plain-words message. */
export function decideAccess(c: Record<string, unknown> | null | undefined): AccessAnswer {
  if (!c || typeof c !== "object") return { allowed: true, reason: "unchecked", message: "" };
  if (c.known === false) return { allowed: true, reason: "unchecked", message: "" };
  if (c.entitled === true) return { allowed: true, reason: "ok", message: "", credits: c.credits };
  const status = String(c.status ?? c.customerStatus ?? "none");
  if (status === "suspended") return { allowed: false, reason: "suspended", message: "Your account has been suspended. Please contact Wingfold Edu support to have it reactivated." };
  if (status === "closed") return { allowed: false, reason: "closed", message: "This account has been closed. Please contact Wingfold Edu support." };
  if (status === "expired" || status === "cancelled" || status === "ended")
    return { allowed: false, reason: "expired", message: "Your subscription has ended. Please contact Wingfold Edu support to renew it." };
  return { allowed: false, reason: "none", message: "Your account has no active plan. Please contact Wingfold Edu support." };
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

async function whoIs(auth: string): Promise<{ id: string; email: string; name: string } | null> {
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json();
  return typeof u?.id === "string" ? { id: u.id, email: String(u.email ?? ""), name: String(u.user_metadata?.full_name ?? "") } : null;
}

async function roleOf(userId: string): Promise<string | null> {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/profiles?select=role&id=eq.${userId}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) return null;
  const rows = (await r.json()) as { role?: string }[];
  return rows[0]?.role ?? null;
}

async function askControl(email: string, name: string): Promise<Record<string, unknown> | null> {
  const url = env("CONTROL_SUPABASE_URL").replace(/\/+$/, "");
  const key = env("CONTROL_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  const r = await fetch(`${url}/rest/v1/rpc/edu_check`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_email: email, p_name: name || null, p_create: true }),
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error(`control ${r.status}`);
  return (await r.json()) as Record<string, unknown>;
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ allowed: true, reason: "unchecked", message: "" }, 405);
  try {
    const user = await whoIs(req.headers.get("Authorization") ?? "");
    if (!user) return json({ allowed: false, reason: "signed_out", message: "Your sign-in has expired. Please sign in again." }, 401);
    if (!needsCheck(await roleOf(user.id))) return json({ allowed: true, reason: "unchecked", message: "" });
    return json(decideAccess(await askControl(user.email, user.name)));
  } catch {
    // Control is down or slow: let the teacher in.
    return json({ allowed: true, reason: "unchecked", message: "" });
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
