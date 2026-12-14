/**
 * Faculty Development Programmes (FDP). A teacher records the programmes they took part in, spoke at or organised,
 * with the certificate for each. On the live site the records are rows of faculty_fdps (migration 039) and the
 * certificate goes to the private fdp-certificates bucket. In local preview (no database) the same data is kept in
 * the browser, so the screen can be developed and tested.
 */
import { getSupabaseClient } from "./supabase";
import { getFile, putFile, removeFiles } from "./material-storage";
import { createId } from "./store";

export type FdpKind = "participation" | "speaker" | "organized";
export type FdpMode = "offline" | "online" | "hybrid";

export const FDP_BUCKET = "fdp-certificates";
export const MAX_CERTIFICATE_BYTES = 5 * 1024 * 1024;
export const CERTIFICATE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;

export const KIND_LABEL: Record<FdpKind, string> = { participation: "Participation", speaker: "Speaker", organized: "Organized" };
export const KIND_HELP: Record<FdpKind, string> = {
  participation: "FDPs you took part in as a participant.",
  speaker: "FDPs where you were invited as a speaker or resource person.",
  organized: "FDPs you organised, for example as convener or coordinator.",
};
/** What the certificate is, for each kind. */
export const CERTIFICATE_LABEL: Record<FdpKind, string> = {
  participation: "Participation certificate",
  speaker: "Speaker or resource-person certificate",
  organized: "Certificate from the authority",
};
export const SPONSOR_OPTIONS = ["AICTE ATAL", "AICTE", "ISTE", "NPTEL / SWAYAM", "TEQIP", "MAKAUT", "Self-financed", "Institute", "Other"];
export const ORGANIZER_ROLES = ["Convener", "Co-convener", "Coordinator", "Co-coordinator", "Organizing secretary", "Member of the organizing team"];

export interface FdpRecord {
  id: string;
  kind: FdpKind;
  title: string;
  organisedBy: string;
  sponsor: string;
  venue: string;
  mode: FdpMode;
  startDate: string;
  endDate: string;
  durationDays: number;
  totalHours: number | null;
  topic: string;
  myRole: string;
  participantsCount: number | null;
  certificateNumber: string;
  notes: string;
  certificatePath: string | null;
  certificateName: string | null;
}
export type FdpInput = Omit<FdpRecord, "id" | "certificatePath" | "certificateName">;

export const blankFdp = (kind: FdpKind): FdpInput => ({
  kind, title: "", organisedBy: "", sponsor: "", venue: "", mode: "offline", startDate: "", endDate: "", durationDays: 1,
  totalHours: null, topic: "", myRole: "", participantsCount: null, certificateNumber: "", notes: "",
});

/** Calendar days from start to end, both counted (5 to 9 June is 5 days). 0 when a date is missing or the order is wrong. */
export function daysBetween(start: string, end: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 0;
  const a = Date.UTC(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8, 10));
  const b = Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, +end.slice(8, 10));
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 0;
  return Math.round((b - a) / 86400000) + 1;
}

/** What is wrong with the form, in plain words; an empty list means it can be saved. */
export function validateFdp(v: FdpInput): string[] {
  const e: string[] = [];
  const text = (s: string) => s.trim();
  if (text(v.title).length < 3) e.push("Enter the name of the FDP.");
  if (text(v.title).length > 300) e.push("The name of the FDP is too long.");
  if (!text(v.organisedBy)) e.push(v.kind === "organized" ? "Enter the department or body that organised it." : "Enter who organised the FDP.");
  if (!text(v.sponsor)) e.push("Enter the sponsor, for example AICTE ATAL or self-financed.");
  if (!text(v.venue)) e.push(v.mode === "online" ? "Enter the platform or host institute." : "Enter where the FDP took place.");
  if (!v.startDate || !v.endDate) e.push("Enter the start and end dates.");
  else if (daysBetween(v.startDate, v.endDate) === 0) e.push("The end date cannot be before the start date.");
  if (!Number.isInteger(v.durationDays) || v.durationDays < 1 || v.durationDays > 366) e.push("Enter how many days the FDP ran, from 1 to 366.");
  if (v.totalHours !== null && (!Number.isInteger(v.totalHours) || v.totalHours < 1 || v.totalHours > 2000)) e.push("Total hours must be a whole number from 1 to 2000.");
  if (v.kind === "speaker" && !text(v.topic)) e.push("Enter the topic or session you took.");
  if (v.kind === "organized" && !text(v.myRole)) e.push("Choose your role in organising it.");
  if (v.participantsCount !== null && (!Number.isInteger(v.participantsCount) || v.participantsCount < 0)) e.push("The number of participants must be zero or more.");
  return e;
}

/** A certificate that can be uploaded, or the reason it cannot. */
export function checkCertificateFile(f: { name: string; type: string; size: number }): string | null {
  const okType = (CERTIFICATE_TYPES as readonly string[]).includes(f.type) || /\.(pdf|jpe?g|png)$/i.test(f.name);
  if (!okType) return "Upload the certificate as a PDF, JPG or PNG file.";
  if (f.size > MAX_CERTIFICATE_BYTES) return "The certificate is larger than 5 MB. Use a smaller scan.";
  if (f.size === 0) return "That file is empty.";
  return null;
}

/** A safe file name for the storage path. */
export function safeFileName(name: string): string {
  const cleaned = name.normalize("NFKD").replace(/[^\w.\- ]+/g, "").trim().replace(/\s+/g, "-").slice(-80);
  return cleaned && /[\w]/.test(cleaned) ? cleaned : "certificate";
}

/** Sum of days for a list (used in the heading). */
export const totalDays = (list: FdpRecord[]) => list.reduce((n, r) => n + r.durationDays, 0);

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------
interface Row {
  id: string; kind: FdpKind; title: string; organised_by: string; sponsor: string; venue: string; mode: FdpMode;
  start_date: string; end_date: string; duration_days: number; total_hours: number | null; topic: string; my_role: string;
  participants_count: number | null; certificate_number: string; notes: string; certificate_path: string | null; certificate_name: string | null;
}
const fromRow = (r: Row): FdpRecord => ({
  id: r.id, kind: r.kind, title: r.title, organisedBy: r.organised_by, sponsor: r.sponsor, venue: r.venue, mode: r.mode,
  startDate: r.start_date, endDate: r.end_date, durationDays: r.duration_days, totalHours: r.total_hours, topic: r.topic, myRole: r.my_role,
  participantsCount: r.participants_count, certificateNumber: r.certificate_number, notes: r.notes,
  certificatePath: r.certificate_path, certificateName: r.certificate_name,
});
const toRow = (v: FdpInput) => ({
  kind: v.kind, title: v.title.trim(), organised_by: v.organisedBy.trim(), sponsor: v.sponsor.trim(), venue: v.venue.trim(), mode: v.mode,
  start_date: v.startDate, end_date: v.endDate, duration_days: v.durationDays, total_hours: v.totalHours,
  topic: v.kind === "speaker" ? v.topic.trim() : "", my_role: v.kind === "organized" ? v.myRole.trim() : "",
  participants_count: v.kind === "organized" ? v.participantsCount : null,
  certificate_number: v.certificateNumber.trim(), notes: v.notes.trim(),
});

const LOCAL_KEY = "ts_fdp_local";
const localAll = (): FdpRecord[] => {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]") as FdpRecord[];
  } catch {
    return [];
  }
};
const localSave = (all: FdpRecord[]) => localStorage.setItem(LOCAL_KEY, JSON.stringify(all));

async function teacherId(): Promise<string> {
  const c = getSupabaseClient();
  const { data } = (await c?.auth.getSession()) ?? { data: { session: null } };
  const id = data.session?.user.id;
  if (!id) throw new Error("You are signed out. Sign in again and retry.");
  return id;
}

export async function listFdps(kind: FdpKind): Promise<FdpRecord[]> {
  const c = getSupabaseClient();
  if (!c) return localAll().filter((r) => r.kind === kind).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const { data, error } = await c.from("faculty_fdps").select("*").eq("kind", kind).order("start_date", { ascending: false });
  if (error) throw new Error(error.message);
  return (data as Row[]).map(fromRow);
}

/** Save a record (new when id is missing) and, when given, its certificate. Returns the saved record. */
export async function saveFdp(v: FdpInput, o: { id?: string; certificate?: File | null; onProgress?: (f: number) => void } = {}): Promise<FdpRecord> {
  const problems = validateFdp(v);
  if (problems.length) throw new Error(problems[0]);
  if (o.certificate) {
    const bad = checkCertificateFile(o.certificate);
    if (bad) throw new Error(bad);
  }
  const c = getSupabaseClient();
  const id = o.id ?? (c ? crypto.randomUUID() : createId());
  const existing = o.id ? (await listFdps(v.kind)).find((r) => r.id === o.id) : undefined;
  let certificatePath = existing?.certificatePath ?? null;
  let certificateName = existing?.certificateName ?? null;
  const oldPath = certificatePath;

  if (o.certificate) {
    const uid = c ? await teacherId() : "local";
    certificatePath = `${uid}/${id}/${Date.now()}-${safeFileName(o.certificate.name)}`;
    certificateName = o.certificate.name.slice(0, 200);
    await putFile(certificatePath, o.certificate, o.onProgress, FDP_BUCKET);
  }

  let saved: FdpRecord;
  if (!c) {
    const all = localAll();
    saved = { id, ...v, certificatePath, certificateName };
    localSave(o.id ? all.map((r) => (r.id === id ? saved : r)) : [...all, saved]);
  } else {
    const row = { ...toRow(v), certificate_path: certificatePath, certificate_name: certificateName };
    const q = o.id ? c.from("faculty_fdps").update(row).eq("id", id) : c.from("faculty_fdps").insert({ id, ...row });
    const { data, error } = await q.select("*").single();
    if (error) {
      if (o.certificate && certificatePath) await removeFiles([certificatePath], FDP_BUCKET).catch(() => undefined);
      throw new Error(error.message);
    }
    saved = fromRow(data as Row);
  }
  if (o.certificate && oldPath && oldPath !== certificatePath) await removeFiles([oldPath], FDP_BUCKET).catch(() => undefined);
  return saved;
}

export async function deleteFdp(r: FdpRecord): Promise<void> {
  const c = getSupabaseClient();
  if (!c) localSave(localAll().filter((x) => x.id !== r.id));
  else {
    const { error } = await c.from("faculty_fdps").delete().eq("id", r.id);
    if (error) throw new Error(error.message);
  }
  if (r.certificatePath) await removeFiles([r.certificatePath], FDP_BUCKET).catch(() => undefined);
}

export const openCertificate = (r: FdpRecord): Promise<Blob> => {
  if (!r.certificatePath) throw new Error("No certificate has been uploaded for this FDP.");
  return getFile(r.certificatePath, FDP_BUCKET);
};
