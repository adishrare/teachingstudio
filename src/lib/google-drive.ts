/**
 * Google Drive storage (SM-5, FL-3): each teacher's files live in their own Google Drive, in
 *   Wingfold Edu / <course code and name> / Study materials | Lecture audio | Class notes
 * The app asks only for the "drive.file" permission: it can see and change the files it created and
 * nothing else in the teacher's Drive.
 *
 * - Connecting: a popup to Google's own consent page returns to /drive-callback/ with a one-time code;
 *   the Edge Function "drive" swaps it for a long-lived refresh token that only the server can read.
 *   The browser asks the function for a short-lived access token when it needs one.
 * - Files are stored as "gdrive:<file id>" wherever a storage path is kept, so the rest of the app
 *   does not change. Study materials and class-note PDFs are shared "anyone with the link" (students
 *   open them through Wingfold Edu only); lecture audio is never shared.
 * - Students (and anyone without the teacher's token) read files through the "drive" function, which checks
 *   they may see the file and reads it with the owning teacher's connection (migration 030); the project's
 *   public, referrer-restricted API key stays as a last resort.
 */
import { getSupabaseClient } from "./supabase";

export const DRIVE_PREFIX = "gdrive:";
export const isDrivePath = (p: string | null | undefined): boolean => Boolean(p && p.startsWith(DRIVE_PREFIX));
export const driveIdOf = (p: string) => p.slice(DRIVE_PREFIX.length);

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export interface DriveStatus {
  /** The Google client is set up on the server (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET). */
  configured: boolean;
  connected: boolean;
  email: string;
  clientId: string;
  apiKey: string;
}

export type DriveFolderKind = "materials" | "audio" | "notes";
const KIND_NAME: Record<DriveFolderKind, string> = { materials: "Study materials", audio: "Lecture audio", notes: "Class notes" };

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Google Drive needs the online system.");
  const { data, error } = await sb.functions.invoke("drive", { body });
  if (error) {
    let detail = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx && typeof ctx.json === "function" ? await ctx.json() : null;
      if (j?.detail || j?.error) detail = j.detail ?? j.error;
    } catch {
      /* keep the message */
    }
    throw new Error(detail);
  }
  return data as T;
}

let statusCache: Promise<DriveStatus> | null = null;
const OFF: DriveStatus = { configured: false, connected: false, email: "", clientId: "", apiKey: "" };

/** Whether Drive is set up and connected for this user (cached; refresh after connecting). */
export function driveStatus(refresh = false): Promise<DriveStatus> {
  if (!getSupabaseClient()) return Promise.resolve(OFF);
  if (refresh || !statusCache) {
    statusCache = invoke<DriveStatus>({ task: "status" })
      .then((s) => ({ ...OFF, ...s }))
      .catch(() => {
        statusCache = null;
        return OFF;
      });
  }
  return statusCache;
}

let token: { value: string; until: number } | null = null;

/** A short-lived access token for the teacher's Drive (null when not connected). */
export async function driveToken(force = false): Promise<string | null> {
  if (!force && token && token.until > Date.now() + 60_000) return token.value;
  const s = await driveStatus();
  if (!s.connected) return null;
  const r = await invoke<{ access_token: string; expires_in: number }>({ task: "token" });
  token = { value: r.access_token, until: Date.now() + Math.max(60, r.expires_in) * 1000 };
  return token.value;
}

// ---------------------------------------------------------------------------
// Connecting (popup to Google's consent page, back to /drive-callback/)
// ---------------------------------------------------------------------------

export const CALLBACK_PATH = "/drive-callback/";
export const DRIVE_MESSAGE = "eduloom:drive-code";

/** The consent page address (pure, tested). */
export function consentUrl(clientId: string, redirectUri: string, state: string, loginHint = ""): string {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  if (loginHint) q.set("login_hint", loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/** Opens Google's consent page; resolves with the new status when the teacher has allowed access. */
export async function connectDrive(loginHint = ""): Promise<DriveStatus> {
  const s = await driveStatus(true);
  if (!s.configured) throw new Error("Google Drive is not set up yet: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Supabase (Edge Functions → Secrets).");
  const state = crypto.randomUUID();
  const redirectUri = `${location.origin}${CALLBACK_PATH}`;
  sessionStorage.setItem("eduloom:drive-state", state);
  const popup = window.open(consentUrl(s.clientId, redirectUri, state, loginHint), "eduloom-drive", "width=520,height=680");
  if (!popup) throw new Error("The browser blocked the Google window. Allow pop-ups for Wingfold Edu and try again.");
  const code = await new Promise<string>((resolve, reject) => {
    const done = (fn: () => void) => {
      window.removeEventListener("message", on);
      clearInterval(watch);
      fn();
    };
    const on = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.data?.type !== DRIVE_MESSAGE) return;
      if (e.data.state !== state) return done(() => reject(new Error("The Google answer did not match this request. Try again.")));
      if (e.data.error) return done(() => reject(new Error(e.data.error === "access_denied" ? "Access to Google Drive was not allowed." : `Google: ${e.data.error}`)));
      done(() => resolve(String(e.data.code)));
    };
    window.addEventListener("message", on);
    const watch = setInterval(() => {
      if (popup.closed) done(() => reject(new Error("The Google window was closed before access was allowed.")));
    }, 700);
  });
  await invoke({ task: "connect", code, redirectUri });
  token = null;
  return driveStatus(true);
}

export async function disconnectDrive(): Promise<void> {
  await invoke({ task: "disconnect" });
  token = null;
  folderCache.clear();
  await driveStatus(true);
}

// ---------------------------------------------------------------------------
// Drive requests
// ---------------------------------------------------------------------------

async function api(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const t = await driveToken();
  if (!t) throw new Error("Google Drive is not connected. Connect it on your Profile page.");
  const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${t}` } });
  if (res.status === 401 && retry) {
    await driveToken(true);
    return api(url, init, false);
  }
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      msg = (await res.clone().json()).error?.message ?? msg;
    } catch {
      /* keep the status */
    }
    throw new Error(`Google Drive: ${msg}`);
  }
  return res;
}

/** Drive's search for a folder Wingfold Edu made, by its Wingfold Edu key (pure, tested). */
export function folderQuery(key: string): string {
  const k = key.replace(/['\\]/g, "");
  return `appProperties has { key='eduloom' and value='${k}' } and mimeType='application/vnd.google-apps.folder' and trashed=false`;
}

const folderCache = new Map<string, string>();

async function ensureFolder(key: string, name: string, parent?: string): Promise<string> {
  const hit = folderCache.get(key);
  if (hit) return hit;
  const found = await (await api(`${API}/files?${new URLSearchParams({ q: folderQuery(key), fields: "files(id)", pageSize: "1", spaces: "drive" })}`)).json();
  let id: string | undefined = found.files?.[0]?.id;
  if (!id) {
    const made = await (
      await api(`${API}/files?fields=id`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", appProperties: { eduloom: key }, ...(parent ? { parents: [parent] } : {}) }),
      })
    ).json();
    id = made.id as string;
  }
  folderCache.set(key, id);
  return id;
}

export interface DriveCourse {
  id: string;
  label: string;
}

/** A course as Drive needs it: its id and the folder name ("EC501 Digital Signal Processing"). */
export const driveCourse = (c: { id: string; code: string; name: string }): DriveCourse => ({ id: c.id, label: `${c.code} ${c.name}`.trim() });

/** Wingfold Edu / <course> / <kind>, made when first needed. */
export async function courseFolder(course: DriveCourse, kind: DriveFolderKind): Promise<string> {
  const root = await ensureFolder("root", "Wingfold Edu");
  const c = await ensureFolder(`course:${course.id}`, course.label.slice(0, 120) || "Course", root);
  return ensureFolder(`course:${course.id}:${kind}`, KIND_NAME[kind], c);
}

/** Wingfold Edu / Library: where a person's own books and papers are kept (never shared). */
export async function libraryFolder(): Promise<string> {
  const root = await ensureFolder("root", "Wingfold Edu");
  return ensureFolder("library", "Library", root);
}

/** Upload a book or paper to the person's Library folder. Returns "gdrive:<id>". The file is private to them. */
export async function driveUploadLibrary(file: File, onProgress?: (f: number) => void): Promise<string> {
  const parent = await libraryFolder();
  const type = file.type || (/\.epub$/i.test(file.name) ? "application/epub+zip" : "application/pdf");
  const start = await api(`${UPLOAD}/files?uploadType=resumable&fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type, "X-Upload-Content-Length": String(file.size) },
    body: JSON.stringify({ name: file.name, parents: [parent], appProperties: { eduloom: "file", course: "library" } }),
  });
  const session = start.headers.get("Location");
  const id = session ? await putToSession(session, file, type, onProgress) : await multipartUpload(file, type, parent, "library", onProgress);
  return `${DRIVE_PREFIX}${id}`;
}

/** Upload a file to the course's folder; shared by link when `share`. Returns "gdrive:<id>". */
export async function driveUpload(file: File, o: { course: DriveCourse; kind: DriveFolderKind; share: boolean; onProgress?: (f: number) => void }): Promise<string> {
  const parent = await courseFolder(o.course, o.kind);
  const type = file.type || "application/octet-stream";
  const start = await api(`${UPLOAD}/files?uploadType=resumable&fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type, "X-Upload-Content-Length": String(file.size) },
    body: JSON.stringify({ name: file.name, parents: [parent], appProperties: { eduloom: "file", course: o.course.id } }),
  });
  const session = start.headers.get("Location");
  const id = session ? await putToSession(session, file, type, o.onProgress) : await multipartUpload(file, type, parent, o.course.id, o.onProgress);
  if (o.share) await shareByLink(id);
  return `${DRIVE_PREFIX}${id}`;
}

function putToSession(session: string, file: File, type: string, onProgress?: (f: number) => void): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", session);
    xhr.setRequestHeader("Content-Type", type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText).id);
        } catch {
          reject(new Error("Google Drive did not confirm the upload."));
        }
      } else reject(new Error(`Upload to Google Drive failed (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Upload to Google Drive failed: network error."));
    xhr.send(file);
  });
}

/** One-request upload, used if the browser cannot see the resumable session address. */
async function multipartUpload(file: File, type: string, parent: string, courseId: string, onProgress?: (f: number) => void): Promise<string> {
  const boundary = `eduloom${crypto.randomUUID().replace(/-/g, "")}`;
  const meta = JSON.stringify({ name: file.name, parents: [parent], appProperties: { eduloom: "file", course: courseId } });
  const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`, file, `\r\n--${boundary}--`]);
  const r = await (await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body })).json();
  onProgress?.(1);
  return r.id as string;
}

/** "Anyone with the link can view": students open it through Wingfold Edu without a Google sign-in. */
async function shareByLink(id: string): Promise<void> {
  await api(`${API}/files/${encodeURIComponent(id)}/permissions?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: "reader", type: "anyone", allowFileDiscovery: false }),
  });
}

/** Ask the "drive" function for the file: it reads it with the owning teacher's connection after checking access. */
async function driveViaServer(path: string): Promise<Blob> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Google Drive needs the online system.");
  const { data, error } = await sb.functions.invoke("drive", { body: { task: "file", path } });
  if (error) {
    let detail = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx && typeof ctx.json === "function" ? await ctx.json() : null;
      if (j?.detail || j?.error) detail = j.detail ?? j.error;
    } catch {
      /* keep the message */
    }
    throw new Error(detail);
  }
  if (data instanceof Blob) return data;
  if (data instanceof ArrayBuffer) return new Blob([data]);
  throw new Error("Google Drive returned no file.");
}

/** The file's bytes: with the teacher's own token, else through the server, else with the public API key. */
export async function driveDownload(path: string): Promise<Blob> {
  const id = encodeURIComponent(driveIdOf(path));
  const t = await driveToken().catch(() => null);
  if (t) {
    try {
      return await (await api(`${API}/files/${id}?alt=media`)).blob();
    } catch {
      /* not this teacher's file: read it through the server */
    }
  }
  let serverError = "";
  try {
    return await driveViaServer(path);
  } catch (e) {
    serverError = e instanceof Error ? e.message : String(e);
  }
  const { apiKey } = await driveStatus();
  if (!apiKey) throw new Error(serverError || "This file is in Google Drive, and Drive reading is not set up (GOOGLE_API_KEY).");
  const res = await fetch(`${API}/files/${id}?alt=media&key=${encodeURIComponent(apiKey)}`);
  if (!res.ok) throw new Error(res.status === 404 ? "This file is no longer in the teacher's Google Drive." : `The file could not be opened from Google Drive (${res.status}).${serverError ? ` ${serverError}` : ""}`);
  return res.blob();
}

/** Move files to Drive's own bin (the teacher can still recover them there for 30 days). */
export async function driveTrash(paths: string[]): Promise<void> {
  for (const p of paths) {
    await api(`${API}/files/${encodeURIComponent(driveIdOf(p))}?fields=id`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashed: true }),
    }).catch(() => undefined);
  }
}

/** Copy a Drive file into another course's folder (copying materials from a previous offering). */
export async function driveCopy(path: string, o: { course: DriveCourse; kind: DriveFolderKind; share: boolean }): Promise<string> {
  const parent = await courseFolder(o.course, o.kind);
  const r = await (
    await api(`${API}/files/${encodeURIComponent(driveIdOf(path))}/copy?fields=id`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parents: [parent], appProperties: { eduloom: "file", course: o.course.id } }),
    })
  ).json();
  if (o.share) await shareByLink(r.id);
  return `${DRIVE_PREFIX}${r.id}`;
}

/** For tests: forget cached status, token and folders. */
export function resetDriveCache(): void {
  statusCache = null;
  token = null;
  folderCache.clear();
}
