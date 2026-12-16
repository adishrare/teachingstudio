// Wingfold Edu: Edge Function "store-sync". Lets the OWNER of Wingfold Control keep the App Store catalogue of Wingfold Edu:
// add an app, change its name, text, price (free or paid), who it is for, and switch it on or off, without touching SQL.
// Every change is written to the Edu admin audit log. An app is never deleted: it is switched off.
//
// One self-contained file for pasting into the Supabase dashboard editor. Leave "Verify JWT with legacy secret" OFF: the function checks the caller.
// Secrets (Edge Functions > Secrets): CONTROL_SUPABASE_URL and CONTROL_SERVICE_ROLE_KEY (the same two as admin-sync and promoted-sync).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Rules: only a Control staff member with the owner role may call it. An app's address (route) must be a page inside Wingfold Edu, and it can
// only be set when the app is first added: it cannot be changed later. Prices are whole rupees.

export const CATEGORIES = ["simulator", "practice", "tool", "reference"] as const;
export const ICONS = ["app", "circuit", "calculator", "flask", "chart", "book", "pencil", "brain"] as const;
export const AUDIENCES = ["both", "teacher", "student"] as const;

export interface AppInput {
  code: string;
  name: string;
  tagline: string;
  description: string;
  category: (typeof CATEGORIES)[number];
  icon: (typeof ICONS)[number];
  audience: (typeof AUDIENCES)[number];
  price_inr: number;
  institute_price_inr: number | null;
  active: boolean;
  sort: number;
  route?: string;
}

const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
const whole = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isInteger(n) ? n : null;
};

/** Check what the owner typed. `create` is true when the app is new (only then is a route accepted). */
export function parseApp(body: unknown, create: boolean): { ok: true; app: AppInput } | { ok: false; message: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const code = clean(b.code, 30).toLowerCase();
  if (!/^[a-z0-9_]{2,30}$/.test(code)) return { ok: false, message: "The app code is 2 to 30 letters, digits or underscores." };
  const name = clean(b.name, 60);
  if (name.length < 2) return { ok: false, message: "Give the app a name (2 to 60 characters)." };
  const category = String(b.category ?? "tool") as AppInput["category"];
  const icon = String(b.icon ?? "app") as AppInput["icon"];
  const audience = String(b.audience ?? "both") as AppInput["audience"];
  if (!CATEGORIES.includes(category)) return { ok: false, message: "Choose a category from the list." };
  if (!ICONS.includes(icon)) return { ok: false, message: "Choose an icon from the list." };
  if (!AUDIENCES.includes(audience)) return { ok: false, message: "Choose who the app is for." };
  const price = whole(b.price_inr ?? 0);
  if (price === null || price < 0 || price > 100000) return { ok: false, message: "The price is a whole number of rupees from 0 (free) to 100000." };
  let inst: number | null = null;
  if (b.institute_price_inr !== null && b.institute_price_inr !== undefined && String(b.institute_price_inr).trim() !== "") {
    inst = whole(b.institute_price_inr);
    if (inst === null || inst < 1 || inst > 1000000) return { ok: false, message: "The whole-institute price is a whole number of rupees from 1 to 1000000, or empty." };
    if (price === 0) return { ok: false, message: "A free app has no whole-institute price. Leave it empty." };
  }
  const sort = whole(b.sort ?? 0);
  if (sort === null || sort < -1000 || sort > 1000) return { ok: false, message: "The order number is a whole number." };
  const app: AppInput = { code, name, tagline: clean(b.tagline, 140), description: clean(b.description, 1200), category, icon, audience, price_inr: price, institute_price_inr: inst, active: b.active !== false, sort };
  if (create) {
    const route = String(b.route ?? "").trim();
    if (!/^\/[a-z0-9-]+(\/[a-z0-9-]+)*\/$/.test(route) || route.length > 60) return { ok: false, message: "The address must be a page inside Wingfold Edu, like /circuit-lab/ (lower case, starting and ending with a slash)." };
    app.route = route;
  }
  return { ok: true, app };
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
  try {
    const actor = await controlOwner(token);
    if (!actor) return json({ ok: false, error: "owner_only", message: "Only the owner signed in to Wingfold Control can change the App Store." }, 403);
    const body = (await req.json()) as Record<string, unknown>;
    const audit = (action: string, subject: string, detail: Record<string, unknown>) =>
      fetch(`${base}/rest/v1/admin_audit_log`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify({ actor_name: `Wingfold Control: ${actor}`, action, subject_type: "store_app", subject, department: null, detail }) });

    if (body.action === "list") {
      const r = await fetch(`${base}/rest/v1/store_apps?select=*&order=sort,name`, { headers: h });
      if (!r.ok) return json({ ok: false, error: "failed", message: "The apps could not be loaded." }, 502);
      const apps = (await r.json()) as { code: string }[];
      const e = await fetch(`${base}/rest/v1/app_orders?select=app_code,status`, { headers: h });
      const orders = e.ok ? ((await e.json()) as { app_code: string; status: string }[]) : [];
      return json({ ok: true, apps: apps.map((a) => ({ ...a, pending: orders.filter((o) => o.app_code === a.code && o.status === "pending").length, paid: orders.filter((o) => o.app_code === a.code && o.status === "paid").length })) });
    }

    if (body.action === "save") {
      const existing = (await (await fetch(`${base}/rest/v1/store_apps?select=code&code=eq.${encodeURIComponent(String(body.code ?? "").toLowerCase().replace(/[^a-z0-9_]/g, ""))}`, { headers: h })).json()) as { code: string }[];
      const create = !existing[0];
      const p = parseApp(body, create);
      if (!p.ok) return json({ ok: false, error: "invalid", message: p.message }, 400);
      const row = { ...p.app, updated_at: new Date().toISOString() };
      const r = create
        ? await fetch(`${base}/rest/v1/store_apps`, { method: "POST", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify(row) })
        : await fetch(`${base}/rest/v1/store_apps?code=eq.${p.app.code}`, { method: "PATCH", headers: { ...h, Prefer: "return=minimal" }, body: JSON.stringify(row) });
      if (!r.ok) return json({ ok: false, error: "failed", message: "The change could not be saved." }, 502);
      await audit(create ? "store_app_add" : "store_app_change", p.app.code, { name: p.app.name, price: p.app.price_inr, institutePrice: p.app.institute_price_inr, active: p.app.active, audience: p.app.audience });
      return json({ ok: true, created: create });
    }
    return json({ ok: false, error: "bad_request", message: "Unknown request." }, 400);
  } catch {
    return json({ ok: false, error: "failed", message: "Wingfold Edu could not be reached. Try again." }, 502);
  }
}
if (typeof Deno !== "undefined") Deno.serve(handler);
