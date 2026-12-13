// Wingfold Edu — Edge Function "drive" (SM-5, FL-3): Google Drive storage in each teacher's own Drive.
//
// One self-contained file, so it can be pasted into the Supabase dashboard editor.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET  the OAuth client (Google Cloud → APIs & Services → Credentials)
//   GOOGLE_API_KEY                          a browser key restricted to the Drive API and Wingfold Edu's address,
//                                           so students can open shared study materials
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
//
// Tasks (any signed-in user; each acts only on the caller's own connection):
//   status      { configured, connected, email, clientId, apiKey }: the client id and API key are public
//   connect     { code, redirectUri }: swaps Google's one-time code for tokens; keeps the refresh token
//               in public.drive_connections, which only the server can read (migration 017)
//   token       { access_token, expires_in }: a short-lived token for the caller's Drive (drive.file only)
//   disconnect  revokes the permission at Google and forgets it
//   file        { path: "gdrive:<id>" }: the file's bytes, read with the owning teacher's connection. Allowed
//               only when public.drive_file_owner() (migration 030) says the caller may read that file, so
//               students open study materials without a public link or the browser API key
//
// The permission asked for is "drive.file": Wingfold Edu can see and change only the files it created.

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/** The redirect address must be Wingfold Edu's own callback page (pure, tested). */
export function validRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    return (u.protocol === "https:" || u.hostname === "localhost") && u.pathname === "/drive-callback/" && !u.search && !u.hash;
  } catch {
    return false;
  }
}

/** Google's id_token payload (email), without verifying: it came straight from Google over TLS. */
export function emailFromIdToken(idToken: string | undefined): string {
  try {
    const part = (idToken ?? "").split(".")[1] ?? "";
    const p = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof p.email === "string" ? p.email.slice(0, 200) : "";
  } catch {
    return "";
  }
}

interface Env {
  url: string;
  anon: string;
  service: string;
  clientId: string;
  secret: string;
  apiKey: string;
}

async function userId(env: Env, auth: string): Promise<string | null> {
  const r = await fetch(`${env.url}/auth/v1/user`, { headers: { apikey: env.anon, Authorization: auth } });
  if (!r.ok) return null;
  const u = await r.json();
  return typeof u?.id === "string" ? u.id : null;
}

/** Service-role access to drive_connections (the refresh token is never readable by browsers). */
async function rows(env: Env, path: string, init: RequestInit = {}) {
  const r = await fetch(`${env.url}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: env.service, Authorization: `Bearer ${env.service}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  if (!r.ok) throw new Error(`drive_connections ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

async function googleToken(env: Env, form: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.clientId, client_secret: env.secret, ...form }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google: ${d.error_description ?? d.error ?? r.status}`);
  return d as { access_token: string; expires_in: number; refresh_token?: string; scope?: string; id_token?: string };
}

async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const env: Env = {
    url: Deno.env.get("SUPABASE_URL") ?? "",
    anon: Deno.env.get("SUPABASE_ANON_KEY") ?? "",
    service: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    clientId: Deno.env.get("GOOGLE_CLIENT_ID") ?? "",
    secret: Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "",
    apiKey: Deno.env.get("GOOGLE_API_KEY") ?? "",
  };
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ") || !env.url || !env.anon) return json({ ok: false, error: "unauthorised" }, 401);
  const uid = await userId(env, auth);
  if (!uid) return json({ ok: false, error: "unauthorised" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }
  const configured = Boolean(env.clientId && env.secret && env.service);

  try {
    if (body.task === "status") {
      let email = "";
      let connected = false;
      if (configured) {
        const r = await rows(env, `drive_connections?user_id=eq.${uid}&select=google_email`);
        connected = Array.isArray(r) && r.length > 0;
        email = connected ? String(r[0].google_email ?? "") : "";
      }
      return json({ ok: true, configured, connected, email, clientId: env.clientId, apiKey: env.apiKey });
    }
    if (!configured) return json({ ok: false, error: "not_configured", detail: "Google Drive is not set up: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Supabase (Edge Functions → Secrets)." }, 503);

    if (body.task === "connect") {
      const code = String(body.code ?? "").slice(0, 2000);
      const redirectUri = String(body.redirectUri ?? "");
      if (!code || !validRedirect(redirectUri)) return json({ ok: false, error: "bad_request" }, 400);
      const t = await googleToken(env, { grant_type: "authorization_code", code, redirect_uri: redirectUri });
      if (!t.refresh_token) return json({ ok: false, error: "no_refresh_token", detail: "Google did not grant lasting access. Remove Wingfold Edu at myaccount.google.com → Security → Third-party access, then connect again." }, 400);
      if (t.scope && !t.scope.split(" ").includes(DRIVE_SCOPE)) return json({ ok: false, error: "scope", detail: "Google Drive access was not granted." }, 400);
      // The account's email, for the "Connected as" line.
      let email = emailFromIdToken(t.id_token);
      if (!email) {
        const about = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", { headers: { Authorization: `Bearer ${t.access_token}` } });
        if (about.ok) email = String((await about.json())?.user?.emailAddress ?? "").slice(0, 200);
      }
      await rows(env, "drive_connections?on_conflict=user_id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ user_id: uid, google_email: email, refresh_token: t.refresh_token, connected_at: new Date().toISOString() }),
      });
      return json({ ok: true, email });
    }

    if (body.task === "file") {
      const path = String(body.path ?? "").slice(0, 200);
      const id = path.startsWith("gdrive:") ? path.slice(7) : "";
      if (!/^[A-Za-z0-9_-]{10,200}$/.test(id)) return json({ ok: false, error: "bad_request" }, 400);
      // The owner is found with the caller's own sign-in, so the database applies the access rules.
      const o = await fetch(`${env.url}/rest/v1/rpc/drive_file_owner`, {
        method: "POST",
        headers: { apikey: env.anon, Authorization: auth, "Content-Type": "application/json" },
        body: JSON.stringify({ p_path: path }),
      });
      const owner = o.ok ? await o.json() : null;
      if (typeof owner !== "string") return json({ ok: false, error: "forbidden", detail: "This file is not available to you." }, 403);
      const c = await rows(env, `drive_connections?user_id=eq.${owner}&select=refresh_token`);
      if (!Array.isArray(c) || !c.length) return json({ ok: false, error: "not_connected", detail: "The teacher's Google Drive is not connected." }, 409);
      const t = await googleToken(env, { grant_type: "refresh_token", refresh_token: c[0].refresh_token });
      const up = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media`, { headers: { Authorization: `Bearer ${t.access_token}` } });
      if (!up.ok || !up.body) return json({ ok: false, error: up.status === 404 ? "gone" : "drive_failed", detail: up.status === 404 ? "This file is no longer in the teacher's Google Drive." : `Google Drive answered ${up.status}.` }, up.status === 404 ? 404 : 502);
      return new Response(up.body, { headers: { ...CORS, "Content-Type": "application/octet-stream", "Cache-Control": "private, no-store" } });
    }

    if (body.task === "token") {
      const r = await rows(env, `drive_connections?user_id=eq.${uid}&select=refresh_token`);
      if (!Array.isArray(r) || !r.length) return json({ ok: false, error: "not_connected", detail: "Google Drive is not connected." }, 409);
      try {
        const t = await googleToken(env, { grant_type: "refresh_token", refresh_token: r[0].refresh_token });
        return json({ ok: true, access_token: t.access_token, expires_in: t.expires_in });
      } catch (e) {
        // Access withdrawn in the Google account: forget it so the teacher can connect again.
        if (/invalid_grant/i.test(String(e))) await rows(env, `drive_connections?user_id=eq.${uid}`, { method: "DELETE" });
        throw e;
      }
    }

    if (body.task === "disconnect") {
      const r = await rows(env, `drive_connections?user_id=eq.${uid}&select=refresh_token`);
      if (Array.isArray(r) && r[0]?.refresh_token) {
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(r[0].refresh_token)}`, { method: "POST" }).catch(() => undefined);
      }
      await rows(env, `drive_connections?user_id=eq.${uid}`, { method: "DELETE" });
      return json({ ok: true });
    }
    return json({ ok: false, error: "bad_request" }, 400);
  } catch (e) {
    return json({ ok: false, error: "drive_failed", detail: (e instanceof Error ? e.message : String(e)).slice(0, 400) }, 502);
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
