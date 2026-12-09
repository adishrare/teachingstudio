/**
 * File storage (SM-5, FL-3).
 *  - Google Drive: when the teacher has connected Drive, study materials, lecture audio and class-note
 *    PDFs go to the teacher's own Drive (google-drive.ts); their path is "gdrive:<file id>".
 *  - Supabase Storage (private buckets, storage RLS) otherwise, and for forum attachments and
 *    short-lived working copies.
 *  - The browser's IndexedDB in the local preview.
 * getFile, removeFiles and copyFile follow the path, so callers need not know where a file is.
 */
import { driveCopy, driveDownload, driveStatus, driveTrash, driveUpload, isDrivePath, type DriveCourse, type DriveFolderKind } from "./google-drive";
import { getSupabaseClient } from "./supabase";

export const BUCKET = "materials";

// ---------------------------------------------------------------------------
// Local preview: IndexedDB
// ---------------------------------------------------------------------------
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("ts_materials", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("files");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("files", mode);
    const req = fn(tx.objectStore("files"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Upload with progress (0–1). Uses the Storage REST endpoint so progress can be reported (SM-4). */
export async function putFile(path: string, file: File, onProgress?: (fraction: number) => void, bucket = BUCKET): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    await idbDo("readwrite", (s) => s.put(file, `${bucket}:${path}`));
    onProgress?.(1);
    return;
  }
  const { data } = await client.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("You are signed out. Sign in again and retry.");
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`;
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "");
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else {
        let msg = xhr.statusText;
        try {
          msg = JSON.parse(xhr.responseText).message ?? msg;
        } catch {
          /* keep status text */
        }
        reject(new Error(`Upload failed: ${msg}`));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed: network error."));
    xhr.send(file);
  });
}

/** Where a new file should go: the teacher's Drive (when connected) or app storage. */
export interface StoreOptions {
  bucket?: string;
  onProgress?: (fraction: number) => void;
  /** Store in Google Drive when connected: the course and folder, and whether students may open it. */
  drive?: { course: DriveCourse; kind: DriveFolderKind; share: boolean };
}

/** Store a new file and return where it went: "gdrive:<id>" in Drive, else the given app-storage path. */
export async function storeFile(path: string, file: File, o: StoreOptions = {}): Promise<string> {
  if (o.drive && getSupabaseClient() && (await driveStatus()).connected) {
    return driveUpload(file, { ...o.drive, onProgress: o.onProgress });
  }
  await putFile(path, file, o.onProgress, o.bucket ?? BUCKET);
  return path;
}

/** The file as a Blob (for the in-app viewer or a download). */
export async function getFile(path: string, bucket = BUCKET): Promise<Blob> {
  if (isDrivePath(path)) return driveDownload(path);
  const client = getSupabaseClient();
  if (!client) {
    const b =
      (await idbDo<Blob | undefined>("readonly", (s) => s.get(`${bucket}:${path}`) as IDBRequest<Blob | undefined>)) ??
      (bucket === BUCKET ? await idbDo<Blob | undefined>("readonly", (s) => s.get(path) as IDBRequest<Blob | undefined>) : undefined);
    if (!b) throw new Error("This file is not in this browser's preview storage.");
    return b;
  }
  const { data, error } = await client.storage.from(bucket).download(path);
  if (error || !data) throw new Error(error?.message ?? "The file could not be opened.");
  return data;
}

/** Copy a file; returns the new path (a Drive file is copied within Drive into `drive`'s folder). */
export async function copyFile(from: string, to: string, drive?: { course: DriveCourse; kind: DriveFolderKind; share: boolean }): Promise<string> {
  if (isDrivePath(from)) {
    if (!drive) throw new Error("A Google Drive file needs its new course folder.");
    return driveCopy(from, drive);
  }
  await copyStored(from, to);
  return to;
}

async function copyStored(from: string, to: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    const b = await getFile(from);
    await idbDo("readwrite", (s) => s.put(b, `${BUCKET}:${to}`));
    return;
  }
  const { error } = await client.storage.from(BUCKET).copy(from, to);
  if (error) throw new Error(error.message);
}

export async function removeFiles(all: string[], bucket = BUCKET): Promise<void> {
  const inDrive = all.filter((p) => isDrivePath(p));
  if (inDrive.length) await driveTrash(inDrive);
  const paths = all.filter((p) => !isDrivePath(p));
  if (paths.length === 0) return;
  const client = getSupabaseClient();
  if (!client) {
    for (const p of paths) {
      await idbDo("readwrite", (s) => s.delete(`${bucket}:${p}`));
      if (bucket === BUCKET) await idbDo("readwrite", (s) => s.delete(p));
    }
    return;
  }
  await client.storage.from(bucket).remove(paths);
}

/** Save a Blob with its file name. */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
