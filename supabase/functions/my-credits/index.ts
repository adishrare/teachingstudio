// Wingfold Edu — Edge Function "my-credits": the signed-in person's own AI credits (balance, this month's use, and what they were used for).
//
// One self-contained file, so it can be pasted into the Supabase dashboard editor. Leave "Verify JWT with legacy secret" OFF; the function checks the person itself.
// Secrets (same as access-check): CONTROL_SUPABASE_URL, CONTROL_SERVICE_ROLE_KEY. SUPABASE_URL and SUPABASE_ANON_KEY are provided by Supabase.
// Answer: { known: boolean, plan?, balance?, usedThisMonth?, actions?, recent? }. Only the caller's own e-mail is ever looked up. If Control cannot be reached: { known: false }.

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (k: string) => (typeof Deno !== "undefined" ? Deno.env.get(k) : undefined) ?? "";

/** The e-mail of the signed-in person, from their own token. */
export async function emailOf(auth: string): Promise<string> {
  if (!auth.toLowerCase().startsWith("bearer ")) return "";
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, { headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: auth }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) return "";
  const u = await r.json();
  return typeof u?.email === "string" ? u.email.toLowerCase() : "";
}

export async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ known: false }, 405);
  try {
    const email = await emailOf(req.headers.get("Authorization") ?? "");
    if (!email) return json({ known: false, error: "signed_out" }, 401);
    const url = env("CONTROL_SUPABASE_URL").replace(/\/+$/, "");
    const key = env("CONTROL_SERVICE_ROLE_KEY");
    if (!url || !key) return json({ known: false });
    const r = await fetch(`${url}/rest/v1/rpc/edu_my_credits`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_email: email, p_limit: 50 }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return json({ known: false });
    return json(await r.json());
  } catch {
    return json({ known: false });
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
