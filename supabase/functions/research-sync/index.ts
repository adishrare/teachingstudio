// Wingfold Edu: Edge Function "research-sync". Lets the OWNER of Wingfold Control import student marks for research and development,
// category by category, WITHOUT any personal data: every student appears only as an automatic pseudonym (S-XXXXXXXXXXXX).
//
// One self-contained file for pasting into the Supabase dashboard editor. Leave "Verify JWT with legacy secret" OFF: the function checks the caller.
// Secrets (Edge Functions > Secrets): CONTROL_SUPABASE_URL and CONTROL_SERVICE_ROLE_KEY (the same two as admin-sync). No new secrets.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Rules: only a Control staff member with the owner role may call it. Off until the owner switches it on. The database functions it calls
// (research_status, research_set, research_export, migration 087) return no name, e-mail, roll number or student id, leave out any course with
// fewer than 5 enrolled students, and give each student one fixed pseudonym across every category and every later import. Each import start
// and each switch change is written to the Edu admin audit log.

export const CATEGORIES = ["assignment", "ca", "test", "rubric", "lab", "attainment"] as const;
export type Category = (typeof CATEGORIES)[number];

export function parseRequest(body: unknown):
  | { ok: true; action: "status" }
  | { ok: true; action: "set"; enabled: boolean; minGroup: number | null }
  | { ok: true; action: "export"; category: Category; after: string; limit: number }
  | { ok: false; message: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.action === "status") return { ok: true, action: "status" };
  if (b.action === "set") {
    if (typeof b.enabled !== "boolean") return { ok: false, message: "Say whether the research import is on or off." };
    const mg = b.minGroup === undefined || b.minGroup === null ? null : Number(b.minGroup);
    if (mg !== null && (!Number.isInteger(mg) || mg < 5 || mg > 500)) return { ok: false, message: "The smallest group allowed is 5 students." };
    return { ok: true, action: "set", enabled: b.enabled, minGroup: mg };
  }
  if (b.action === "export") {
    if (!CATEGORIES.includes(b.category as Category)) return { ok: false, message: "Choose assignment, continuous assessment, test, rubric, lab or attainment." };
    const after = typeof b.after === "string" ? b.after : "";
    if (!/^[0-9a-f]{0,64}$/.test(after)) return { ok: false, message: "Bad page marker." };
    const limit = Math.min(Math.max(Number(b.limit) || 500, 1), 1000);
    return { ok: true, action: "export", category: b.category as Category, after, limit };
  }
  return { ok: false, message: "Unknown request." };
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

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "";
  const base = env("SUPABASE_URL").replace(/\/+$/, "");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const h = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const r = await fetch(`${base}/rest/v1/rpc/${fn}`, { method: "POST", headers: h, body: JSON.stringify(args), signal: AbortSignal.timeout(50000) });
    if (!r.ok) throw new Error(fn);
    return (await r.json()) as Record<string, unknown>;
  };
  try {
    const actor = await controlOwner(token);
    if (!actor) return json({ ok: false, error: "owner_only", message: "Only the owner signed in to Wingfold Control can use the research import." }, 403);
    const p = parseRequest(await req.json());
    if (!p.ok) return json({ ok: false, error: "invalid", message: p.message }, 400);
    const audit = (action: string, detail: Record<string, unknown>) =>
      fetch(`${base}/rest/v1/admin_audit_log`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ actor_name: `Wingfold Control: ${actor}`, action, subject_type: "research", subject: "marks export", detail }) }).catch(() => undefined);

    if (p.action === "status") return json(await rpc("research_status", {}));
    if (p.action === "set") {
      const r = await rpc("research_set", { p_enabled: p.enabled, p_min_group: p.minGroup });
      if (r.ok) await audit(p.enabled ? "research_on" : "research_off", { minGroup: p.minGroup });
      return json(r);
    }
    if (p.after === "") await audit("research_import", { category: p.category });
    return json(await rpc("research_export", { p_category: p.category, p_after: p.after, p_limit: p.limit }));
  } catch {
    return json({ ok: false, error: "failed", message: "Wingfold Edu could not be reached. Try again." }, 502);
  }
}
if (typeof Deno !== "undefined") Deno.serve(handler);
