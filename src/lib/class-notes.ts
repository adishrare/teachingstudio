/**
 * Lecture recordings, transcripts and AI class notes (CA-19, CA-20, SM-19 to SM-32).
 *
 * Online: Supabase tables from migration 012, audio in the private "lectures" bucket, and the Edge
 * Function "class-notes" for Whisper and the note (keys stay on the server).
 * Local preview: everything in this browser (localStorage + IndexedDB); recording, playback, the
 * transcript editor and the note editor work, but transcription and AI notes need the online system.
 */
import type { Seg, StylePrefs } from "../../supabase/functions/class-notes/index";
import { fmtTime, materialLabel } from "../../supabase/functions/class-notes/index";
import { STT_RATE, cleanSpeech, decodeMono16k, encodeMp3, splitAtPauses } from "./audio-clean";
import { getFile, putFile, removeFiles, storeFile } from "./material-storage";
import { isDrivePath, type DriveCourse } from "./google-drive";
import type { MaterialItem, WorkspaceState } from "./store";
import type { SlideMark } from "./class-session";
import { getSupabaseClient } from "./supabase";

export type { Seg, StylePrefs };
export { fmtTime, materialLabel };

export const LECTURE_BUCKET = "lectures";
/** One audio part: 10 minutes keeps each file far under Groq's 25 MB and each call well under 150 s. */
export const SEGMENT_SECONDS = 600;
export const MAX_PART_BYTES = 24 * 1024 * 1024;
/** First line of a study-material note that holds an approved class note (rendered, not plain text). */
export const CLASS_NOTE_MARK = "<!-- eduloom:class-note -->";

export type Language = "auto" | "en" | "bn" | "hi";

export interface LectureSegment {
  idx: number;
  storagePath: string | null;
  mime: string;
  bytes: number;
  offsetS: number;
  durationS: number;
  transcript: Seg[] | null;
  detectedLanguage?: string | null;
  edited: boolean;
}

export interface LectureRecording {
  id: string;
  courseId: string;
  lectureDate: string;
  title: string;
  topicIds: string[];
  language: Language;
  source: "recorded" | "uploaded";
  createdAt: string;
  segments: LectureSegment[];
  /** Taught with "Start presentation" (migration 018): the file presented and its slide timeline. */
  materialId?: string | null;
  slideLog?: SlideMark[] | null;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface ClassNote {
  id: string;
  courseId: string;
  recordingId: string | null;
  topicIds: string[];
  materialIds: string[];
  instruction: string;
  draftMd: string;
  approvedMd: string | null;
  status: "draft" | "approved";
  model: string;
  materialItemId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TeachingStyle {
  card: string;
  prefs: StylePrefs;
}

export const DEFAULT_PREFS: StylePrefs = {
  depth: "standard",
  tone: "friendly",
  length: "medium",
  derivations: true,
  examples: true,
  diagrams: true,
  practice: true,
  language: "en",
};

export const isOnline = () => Boolean(getSupabaseClient());
const uuid = () => crypto.randomUUID();

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Total length of a recording in seconds. */
export const recordingSeconds = (r: LectureRecording) => r.segments.reduce((n, s) => Math.max(n, s.offsetS + s.durationS), 0);

export function transcriptState(r: LectureRecording): "none" | "partial" | "done" {
  const withAudio = r.segments.filter((s) => s.storagePath);
  if (!withAudio.length) return "none";
  const done = withAudio.filter((s) => s.transcript).length;
  return done === 0 ? "none" : done === withAudio.length ? "done" : "partial";
}

/** The transcript as editable text: one line per Whisper segment, "[m:ss] text" ("?" when unclear). */
export function transcriptToText(segs: Seg[]): string {
  return segs.map((g) => `[${fmtTime(g.s)}${g.u ? " ?" : ""}] ${g.t}`).join("\n");
}

const TIME = /^\[(\d{1,2}(?::\d{2}){1,2})(\s*\?)?\]\s?(.*)$/;
const toSeconds = (t: string) => t.split(":").reduce((n, x) => n * 60 + Number(x), 0);

/**
 * Read the edited transcript back (SM-23). Lines keep their time; a line without a time joins the
 * line before it; an end time is the next line's start (or the old end for the last line).
 */
export function textToTranscript(text: string, old: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const raw of text.split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(TIME);
    if (m) {
      const t = m[3]!.trim();
      if (!t) continue;
      out.push({ s: toSeconds(m[1]!), e: 0, t, ...(m[2] ? { u: 1 as const } : {}) });
    } else if (out.length) out[out.length - 1]!.t += ` ${line}`;
  }
  const lastEnd = old.length ? old[old.length - 1]!.e : 0;
  out.sort((a, b) => a.s - b.s);
  out.forEach((g, i) => (g.e = i + 1 < out.length ? out[i + 1]!.s : Math.max(g.s, lastEnd)));
  return out;
}

/** Split an edited whole-lecture transcript back into its segments by time. */
export function splitBySegment(all: Seg[], segments: LectureSegment[]): Map<number, Seg[]> {
  const map = new Map<number, Seg[]>(segments.map((s) => [s.idx, []]));
  const sorted = [...segments].sort((a, b) => a.offsetS - b.offsetS);
  for (const g of all) {
    let owner = sorted[0];
    for (const s of sorted) if (g.s >= s.offsetS) owner = s;
    if (owner) map.get(owner.idx)!.push(g);
  }
  return map;
}

/** Replace every whole-word occurrence (case-insensitive) — for mis-heard technical terms (SM-23). */
export function replaceTerm(segs: Seg[], find: string, by: string): { segs: Seg[]; count: number } {
  const f = find.trim();
  if (!f) return { segs, count: 0 };
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu");
  let count = 0;
  const next = segs.map((g) => ({
    ...g,
    t: g.t.replace(re, () => {
      count++;
      return by;
    }),
  }));
  return { segs: next, count };
}

/** Materials offered as inputs for a note: files and notes on the lecture's topics (SM-20). */
export function noteInputs(state: WorkspaceState, courseId: string, topicIds: string[]): MaterialItem[] {
  const set = new Set(topicIds);
  return state.materials
    .filter((m) => m.courseId === courseId && (m.kind === "file" || (m.kind === "note" && !isClassNoteText(m.noteText))))
    .filter((m) => m.topicIds.some((t) => set.has(t)))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export const isClassNoteText = (text?: string | null) => Boolean(text && text.startsWith(CLASS_NOTE_MARK));
export const classNoteBody = (text: string) => (isClassNoteText(text) ? text.slice(CLASS_NOTE_MARK.length).replace(/^\s*\n/, "") : text);

/** The title line of a note ("# …"), for the study-material item. */
export function noteTitle(md: string, fallback: string): string {
  const m = md.match(/^#\s+(.+)$/m);
  return (m?.[1] ?? fallback).replace(/[*_`]/g, "").trim().slice(0, 300) || fallback;
}

/** A study-material item holding an approved class note (SM-31). */
export function classNoteMaterial(note: ClassNote, md: string, sortOrder: number, visible: boolean, existing?: MaterialItem): MaterialItem {
  return {
    ...(existing ?? {
      id: uuid(),
      courseId: note.courseId,
      kind: "note" as const,
      versions: [],
      currentVersion: 0,
      allowDownload: true,
      sortOrder,
      createdAt: new Date().toISOString(),
    }),
    title: `Class note: ${noteTitle(md, "Lecture")}`.slice(0, 300),
    topicIds: note.topicIds,
    noteText: `${CLASS_NOTE_MARK}\n${md}`.slice(0, 100000),
    visibility: visible ? "visible" : "hidden",
  } as MaterialItem;
}

// ---------------------------------------------------------------------------
// Storage: Supabase online, this browser in the local preview
// ---------------------------------------------------------------------------

const LOCAL_KEY = "ts_lectures_v1";
interface LocalData {
  recordings: LectureRecording[];
  notes: ClassNote[];
  style: TeachingStyle | null;
}
function local(): LocalData {
  try {
    const d = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "null");
    if (d && Array.isArray(d.recordings)) return d;
  } catch {
    /* fresh */
  }
  return { recordings: [], notes: [], style: null };
}
function saveLocal(d: LocalData) {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(d));
}

interface RecRow {
  id: string;
  course_id: string;
  lecture_date: string;
  title: string;
  topic_ids: string[];
  language: Language;
  source: "recorded" | "uploaded";
  created_at: string;
  lecture_segments?: SegRow[];
  material_id?: string | null;
  slide_log?: SlideMark[] | null;
  started_at?: string | null;
  ended_at?: string | null;
}
interface SegRow {
  idx: number;
  storage_path: string | null;
  mime: string;
  bytes: number;
  offset_s: number | string;
  duration_s: number | string;
  transcript: Seg[] | null;
  detected_language: string | null;
  edited: boolean;
}
interface NoteRow {
  id: string;
  course_id: string;
  recording_id: string | null;
  topic_ids: string[];
  material_ids: string[];
  instruction: string;
  draft_md: string;
  approved_md: string | null;
  status: "draft" | "approved";
  model: string;
  material_item_id: string | null;
  created_at: string;
  updated_at: string;
}

const segFromRow = (s: SegRow): LectureSegment => ({
  idx: s.idx,
  storagePath: s.storage_path,
  mime: s.mime,
  bytes: s.bytes,
  offsetS: Number(s.offset_s),
  durationS: Number(s.duration_s),
  transcript: s.transcript,
  detectedLanguage: s.detected_language,
  edited: s.edited,
});
const recFromRow = (r: RecRow): LectureRecording => ({
  id: r.id,
  courseId: r.course_id,
  lectureDate: r.lecture_date,
  title: r.title,
  topicIds: r.topic_ids ?? [],
  language: r.language,
  source: r.source,
  createdAt: r.created_at,
  segments: (r.lecture_segments ?? []).map(segFromRow).sort((a, b) => a.idx - b.idx),
  materialId: r.material_id ?? null,
  slideLog: r.slide_log ?? null,
  startedAt: r.started_at ?? null,
  endedAt: r.ended_at ?? null,
});

/** A column added by a later migration is missing (the lecture still works without it). */
const missingColumn = (e: { message: string; code?: string } | null) => Boolean(e && (e.code === "42703" || e.code === "PGRST204" || /column .* does not exist|could not find the .* column/i.test(e.message)));
const noteFromRow = (n: NoteRow): ClassNote => ({
  id: n.id,
  courseId: n.course_id,
  recordingId: n.recording_id,
  topicIds: n.topic_ids ?? [],
  materialIds: n.material_ids ?? [],
  instruction: n.instruction,
  draftMd: n.draft_md,
  approvedMd: n.approved_md,
  status: n.status,
  model: n.model,
  materialItemId: n.material_item_id,
  createdAt: n.created_at,
  updatedAt: n.updated_at,
});

function check<T>(r: { data: T | null; error: { message: string; code?: string } | null }): T {
  if (r.error) {
    if (/lecture_recordings|lecture_segments|class_notes|teaching_styles|42P01|PGRST20[05]/i.test(`${r.error.message} ${r.error.code ?? ""}`)) {
      throw new Error("Run migration 012 in the Supabase SQL Editor first (docs/SUPABASE_SETUP.md).");
    }
    throw new Error(r.error.message);
  }
  return r.data as T;
}

export async function listRecordings(courseId: string): Promise<LectureRecording[]> {
  const sb = getSupabaseClient();
  if (!sb) return local().recordings.filter((r) => r.courseId === courseId).sort((a, b) => b.lectureDate.localeCompare(a.lectureDate) || b.createdAt.localeCompare(a.createdAt));
  const segs = "lecture_segments(idx,storage_path,mime,bytes,offset_s,duration_s,transcript,detected_language,edited)";
  const query = (cols: string) =>
    sb.from("lecture_recordings").select(`${cols},${segs}`).eq("course_id", courseId).order("lecture_date", { ascending: false }).order("created_at", { ascending: false });
  let res = await query("id,course_id,lecture_date,title,topic_ids,language,source,created_at,material_id,slide_log,started_at,ended_at");
  if (missingColumn(res.error)) res = await query("id,course_id,lecture_date,title,topic_ids,language,source,created_at");
  const rows = check(res) as unknown as RecRow[];
  return rows.map(recFromRow);
}

export async function createRecording(r: Omit<LectureRecording, "id" | "createdAt" | "segments">): Promise<LectureRecording> {
  const sb = getSupabaseClient();
  if (!sb) {
    const rec: LectureRecording = { ...r, id: uuid(), createdAt: new Date().toISOString(), segments: [] };
    const d = local();
    d.recordings.push(rec);
    saveLocal(d);
    return rec;
  }
  const row = check(
    await sb
      .from("lecture_recordings")
      .insert({ course_id: r.courseId, lecture_date: r.lectureDate, title: r.title, topic_ids: r.topicIds, language: r.language, source: r.source })
      .select("id,course_id,lecture_date,title,topic_ids,language,source,created_at")
      .single()
  ) as RecRow;
  return recFromRow(row);
}

/**
 * Keep what the presenter recorded with the lecture (CA-17, SM-22): the file presented, the class's
 * start and end, and the slide timeline. Needs migration 018; without it the lecture is still saved
 * and the result says so.
 */
export async function saveClassLog(id: string, log: { materialId: string; slideLog: SlideMark[]; startedAt: string; endedAt: string }): Promise<{ saved: boolean; reason?: string }> {
  const sb = getSupabaseClient();
  if (!sb) {
    const d = local();
    d.recordings = d.recordings.map((r) => (r.id === id ? { ...r, ...log } : r));
    saveLocal(d);
    return { saved: true };
  }
  const { error } = await sb
    .from("lecture_recordings")
    .update({ material_id: log.materialId, slide_log: log.slideLog, started_at: log.startedAt, ended_at: log.endedAt })
    .eq("id", id);
  if (!error) return { saved: true };
  return { saved: false, reason: missingColumn(error) ? "Run migration 018 in the Supabase SQL Editor to keep the slide timeline with each lecture." : error.message };
}

export async function updateRecording(id: string, patch: Partial<Pick<LectureRecording, "title" | "topicIds" | "language" | "lectureDate">>) {
  const sb = getSupabaseClient();
  if (!sb) {
    const d = local();
    d.recordings = d.recordings.map((r) => (r.id === id ? { ...r, ...patch } : r));
    saveLocal(d);
    return;
  }
  const row: Record<string, unknown> = {};
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.topicIds !== undefined) row.topic_ids = patch.topicIds;
  if (patch.language !== undefined) row.language = patch.language;
  if (patch.lectureDate !== undefined) row.lecture_date = patch.lectureDate;
  check(await sb.from("lecture_recordings").update(row).eq("id", id));
}

const extFor = (mime: string) => (/mp4|m4a|aac/.test(mime) ? "m4a" : /mpeg|mp3/.test(mime) ? "mp3" : /ogg/.test(mime) ? "ogg" : /wav/.test(mime) ? "wav" : "webm");

/** Upload one audio part and record it (CA-20). The storage path starts with the course id (RLS). */
export async function addSegment(
  rec: LectureRecording,
  idx: number,
  blob: Blob,
  offsetS: number,
  durationS: number,
  onProgress?: (f: number) => void,
  driveCourse?: DriveCourse
): Promise<LectureSegment> {
  const mime = (blob.type || "audio/webm").split(";")[0]!;
  const appPath = `${rec.courseId}/${rec.id}/${String(idx).padStart(2, "0")}.${extFor(mime)}`;
  const name = `${rec.lectureDate} ${rec.title || "Lecture"} - part ${idx + 1}.${extFor(mime)}`.replace(/[\\/:*?"<>|]+/g, " ").slice(0, 150);
  const file = new File([blob], name, { type: mime });
  // In the teacher's Google Drive when connected (never shared), else in the private "lectures" bucket.
  const path = await storeFile(appPath, file, { onProgress, bucket: LECTURE_BUCKET, ...(driveCourse ? { drive: { course: driveCourse, kind: "audio" as const, share: false } } : {}) });
  const seg: LectureSegment = { idx, storagePath: path, mime, bytes: blob.size, offsetS, durationS, transcript: null, edited: false };
  const sb = getSupabaseClient();
  if (!sb) {
    const d = local();
    d.recordings = d.recordings.map((r) => (r.id === rec.id ? { ...r, segments: [...r.segments.filter((s) => s.idx !== idx), seg].sort((a, b) => a.idx - b.idx) } : r));
    saveLocal(d);
    return seg;
  }
  check(
    await sb.from("lecture_segments").upsert({
      recording_id: rec.id,
      idx,
      storage_path: path,
      mime,
      bytes: blob.size,
      offset_s: offsetS,
      duration_s: durationS,
    })
  );
  return seg;
}

export const segmentAudio = (seg: LectureSegment) => getFile(seg.storagePath!, LECTURE_BUCKET);

/** Save the teacher's corrected transcript (SM-23). */
export async function saveTranscript(rec: LectureRecording, all: Seg[]) {
  const parts = splitBySegment(all, rec.segments.filter((s) => s.storagePath));
  const sb = getSupabaseClient();
  if (!sb) {
    const d = local();
    d.recordings = d.recordings.map((r) =>
      r.id === rec.id ? { ...r, segments: r.segments.map((s) => (parts.has(s.idx) ? { ...s, transcript: parts.get(s.idx)!, edited: true } : s)) } : r
    );
    saveLocal(d);
    return;
  }
  for (const [idx, segs] of parts) {
    check(await sb.from("lecture_segments").update({ transcript: segs, edited: true }).eq("recording_id", rec.id).eq("idx", idx));
  }
}

/** Delete a recording, its audio and transcript (notes already written are kept). */
export async function deleteRecording(rec: LectureRecording) {
  const paths = rec.segments.map((s) => s.storagePath).filter((p): p is string => Boolean(p));
  const sb = getSupabaseClient();
  if (!sb) {
    if (paths.length) await removeFiles(paths, LECTURE_BUCKET).catch(() => undefined);
    const d = local();
    d.recordings = d.recordings.filter((r) => r.id !== rec.id);
    saveLocal(d);
    return;
  }
  if (paths.length) await sb.storage.from(LECTURE_BUCKET).remove(paths);
  check(await sb.from("lecture_recordings").delete().eq("id", rec.id));
}

/** Free storage, keep the transcript: the audio is removed, the text stays (1 GB free storage). */
export async function deleteAudioOnly(rec: LectureRecording) {
  const paths = rec.segments.map((s) => s.storagePath).filter((p): p is string => Boolean(p));
  const sb = getSupabaseClient();
  if (!sb) return;
  if (paths.length) await sb.storage.from(LECTURE_BUCKET).remove(paths);
  check(await sb.from("lecture_segments").update({ storage_path: null }).eq("recording_id", rec.id));
}

export async function listNotes(courseId: string): Promise<ClassNote[]> {
  const sb = getSupabaseClient();
  if (!sb) return local().notes.filter((n) => n.courseId === courseId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rows = check(await sb.from("class_notes").select("*").eq("course_id", courseId).order("created_at", { ascending: false })) as NoteRow[];
  return rows.map(noteFromRow);
}

/** A note written by hand from the transcript, for the local preview or when AI is unavailable. */
export async function createNote(n: Pick<ClassNote, "courseId" | "recordingId" | "topicIds" | "materialIds" | "instruction" | "draftMd" | "model">): Promise<ClassNote> {
  const sb = getSupabaseClient();
  const now = new Date().toISOString();
  if (!sb) {
    const note: ClassNote = { ...n, id: uuid(), approvedMd: null, status: "draft", materialItemId: null, createdAt: now, updatedAt: now };
    const d = local();
    d.notes.push(note);
    saveLocal(d);
    return note;
  }
  const row = check(
    await sb
      .from("class_notes")
      .insert({ course_id: n.courseId, recording_id: n.recordingId, topic_ids: n.topicIds, material_ids: n.materialIds, instruction: n.instruction, draft_md: n.draftMd, model: n.model })
      .select("*")
      .single()
  ) as NoteRow;
  return noteFromRow(row);
}

export async function updateNote(id: string, patch: Partial<Pick<ClassNote, "approvedMd" | "status" | "materialItemId" | "draftMd">>) {
  const sb = getSupabaseClient();
  const now = new Date().toISOString();
  if (!sb) {
    const d = local();
    d.notes = d.notes.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: now } : n));
    saveLocal(d);
    return;
  }
  const row: Record<string, unknown> = { updated_at: now };
  if (patch.approvedMd !== undefined) row.approved_md = patch.approvedMd;
  if (patch.draftMd !== undefined) row.draft_md = patch.draftMd;
  if (patch.status !== undefined) {
    row.status = patch.status;
    if (patch.status === "approved") row.approved_at = now;
  }
  if (patch.materialItemId !== undefined) row.material_item_id = patch.materialItemId;
  check(await sb.from("class_notes").update(row).eq("id", id));
}

export async function deleteNote(id: string) {
  const sb = getSupabaseClient();
  if (!sb) {
    const d = local();
    d.notes = d.notes.filter((n) => n.id !== id);
    saveLocal(d);
    return;
  }
  check(await sb.from("class_notes").delete().eq("id", id));
}

export async function getStyle(): Promise<TeachingStyle> {
  const sb = getSupabaseClient();
  if (!sb) return local().style ?? { card: "", prefs: DEFAULT_PREFS };
  const rows = check(await sb.from("teaching_styles").select("card,prefs").limit(1)) as { card: string; prefs: StylePrefs }[];
  return rows[0] ? { card: rows[0].card, prefs: { ...DEFAULT_PREFS, ...rows[0].prefs } } : { card: "", prefs: DEFAULT_PREFS };
}

export async function saveStyle(s: TeachingStyle) {
  const sb = getSupabaseClient();
  if (!sb) {
    const d = local();
    d.style = s;
    saveLocal(d);
    return;
  }
  const { data } = await sb.auth.getUser();
  check(await sb.from("teaching_styles").upsert({ teacher_id: data.user?.id, card: s.card.slice(0, 4000), prefs: s.prefs, updated_at: new Date().toISOString() }));
}

// ---------------------------------------------------------------------------
// AI calls through the Edge Function "class-notes"
// ---------------------------------------------------------------------------

export const NOTE_MESSAGES: Record<string, string> = {
  ai_not_configured: "AI is not set up yet: add the free Groq and Gemini keys in Supabase (Edge Functions → Secrets).",
  needs_groq: "Transcription uses Groq's free Whisper: add GROQ_API_KEY in Supabase (Edge Functions → Secrets).",
  needs_gemini: "This lecture is too long for Groq's free limit. Add a free GEMINI_API_KEY in Supabase (Edge Functions → Secrets).",
  teachers_only: "Only the teacher of this course can do this.",
  unauthorised: "Please sign in again.",
  not_found: "The recording or its audio was not found. It may have been deleted.",
  too_large: "This audio part is over 25 MB, Groq's free limit. Upload it again; the app will compress it.",
  not_transcribed: "Transcribe every part of the lecture first.",
  empty_transcript: "The transcript is empty: nothing was heard in the recording.",
  ai_busy: "The free AI is very busy right now because many people are using it. Please try again a little later.",
  no_credits: "You do not have enough AI credits for this. Buy more credits, or wait for your monthly credits to renew.",
  not_entitled: "Your plan does not allow this right now. Please contact Wingfold Edu support.",
  rate_limited: "The free AI allows only a few requests a minute.",
  daily_limit:
    "The free AI's daily limit has been reached (Groq Whisper: 8 hours of audio a day; Gemini: set per day). Try again later; parts already done are kept.",
  ai_failed: "The AI service did not answer. Try again later.",
  paid_not_configured: "Paid transcription is not set up: add PAID_TRANSCRIPTION_API_KEY in Supabase (Edge Functions → Secrets).",
  paid_key_invalid: "The paid transcription key was refused. Check PAID_TRANSCRIPTION_API_KEY in Supabase (Edge Functions → Secrets).",
  paid_quota: "The paid transcription account has no credit left. Top it up, or use free transcription.",
  bad_audio: "A piece of the audio could not be read. Try again.",
  timeout: "The AI took too long to answer. Try again; parts already done are kept.",
  function_unreachable: 'Could not reach the AI. In Supabase, check that a function named exactly "class-notes" is deployed (docs/AI_SETUP.md).',
  offline: "Transcription and AI notes need the online system (Supabase). In this preview you can still record, listen and write the note yourself.",
};

export class NoteAiError extends Error {
  constructor(
    public code: string,
    public detail: string,
    public retryAfter?: number
  ) {
    super(["ai_busy", "no_credits", "not_entitled"].includes(code) && detail ? detail : [NOTE_MESSAGES[code] ?? "The AI step failed.", detail && !["rate_limited", "offline", "function_unreachable"].includes(code) ? `Details: ${detail}` : ""].filter(Boolean).join(" "));
  }
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const sb = getSupabaseClient();
  if (!sb) throw new NoteAiError("offline", "");
  const { data, error } = await sb.functions.invoke("class-notes", { body });
  if (error) {
    let payload: { error?: string; detail?: string; message?: string; retryAfter?: number } = {};
    let status = 0;
    try {
      const ctx = (error as { context?: Response }).context;
      status = ctx?.status ?? 0;
      if (ctx && typeof ctx.json === "function") payload = await ctx.json();
    } catch {
      /* not JSON */
    }
    let code = payload.error ?? "";
    if (!code && (status === 404 || /failed to send a request/i.test(error.message))) code = "function_unreachable";
    if (!code && (status === 504 || status === 546 || status === 502)) code = "timeout";
    throw new NoteAiError(code || "ai_failed", (["ai_busy", "no_credits", "not_entitled"].includes(code) ? payload.message ?? "" : payload.detail ?? (code ? "" : error.message)).slice(0, 400), payload.retryAfter);
  }
  return data as T;
}

export type Provider = "free" | "paid";

export type NoteStage =
  | { step: "clean"; part: number; of: number }
  | { step: "transcribe"; part: number; of: number; provider?: Provider; piece?: number; pieces?: number }
  | { step: "wait"; seconds: number }
  | { step: "figures" }
  | { step: "write" }
  | { step: "pdf" }
  | { step: "style" };

/** Progress in words (shown in the panel and the background notice). */
export function stageText(s: NoteStage | null): string {
  if (!s) return "";
  if (s.step === "clean") return `Cleaning the audio of part ${s.part} of ${s.of}…`;
  if (s.step === "transcribe")
    return s.provider === "paid"
      ? `Paid transcription: part ${s.part} of ${s.of}${s.pieces ? `, piece ${s.piece} of ${s.pieces}` : ""}…`
      : `Transcribing part ${s.part} of ${s.of} with Whisper Large v3…`;
  if (s.step === "wait") return `The AI allows only a few requests a minute. Continuing in ${s.seconds} s…`;
  if (s.step === "style") return "Reading your lectures…";
  if (s.step === "pdf") return "Adding the note to Study Materials as a PDF…";
  if (s.step === "figures") return "Finding the figures on your slides…";
  return "Writing the class note (this can take a minute)…";
}

/** Waits between retries; replaced in tests. */
export const noteTiming = { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), maxWaits: 6 };

async function withRetry<T>(fn: () => Promise<T>, onStage: (s: NoteStage) => void, resume: () => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const retryable = e instanceof NoteAiError && (e.code === "rate_limited" || e.code === "timeout");
      if (!retryable || attempt >= noteTiming.maxWaits) throw e;
      const seconds = Math.min(120, Math.max(5, (e as NoteAiError).retryAfter ?? 30));
      for (let left = seconds; left > 0; left--) {
        onStage({ step: "wait", seconds: left });
        await noteTiming.sleep(1000);
      }
      resume();
    }
  }
}

export interface TranscribeOptions {
  /** Transcribe again parts that already have a transcript. */
  force?: boolean;
  /** "free" (Groq Whisper, default) or "paid" (only when the teacher asks for it). */
  provider?: Provider;
  /** Clean the audio before sending it (default on). */
  clean?: boolean;
  /** Parts already finished in an earlier run of the same job. */
  skip?: number[];
  onPartDone?: (idx: number) => void;
}

/** Folder for a part's short-lived cleaned copy (always app storage, under the course id). */
const cleanFolder = (rec: LectureRecording, path: string) => (isDrivePath(path) ? `${rec.courseId}/${rec.id}/` : path.slice(0, path.lastIndexOf("/") + 1));

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** The part's audio as cleaned 16 kHz mono samples (or plain, if cleaning is off). */
async function partSamples(seg: LectureSegment, clean: boolean): Promise<Float32Array> {
  const x = await decodeMono16k(await segmentAudio(seg));
  return clean ? cleanSpeech(x).samples : x;
}

/** Save one part's transcript (written by the app after paid transcription). */
async function savePartTranscript(rec: LectureRecording, idx: number, segs: Seg[], language: string | null) {
  const sb = getSupabaseClient();
  if (!sb) return;
  check(
    await sb
      .from("lecture_segments")
      .update({ transcript: segs, edited: false, detected_language: language, transcribed_at: new Date().toISOString() })
      .eq("recording_id", rec.id)
      .eq("idx", idx)
  );
}

/**
 * Transcribe every part not yet done, one part at a time (SM-21). Parts already done are kept.
 * Free: the cleaned part is uploaded next to the original for the function to send to Whisper, then
 * removed. Paid: the cleaned part is cut at pauses into pieces of at most 28 s (the paid service's
 * limit is 30 s) and each piece is sent; the part is saved when all its pieces are done.
 */
export async function transcribeRecording(rec: LectureRecording, onStage: (s: NoteStage) => void, opts: TranscribeOptions | boolean = {}): Promise<Map<number, Seg[]>> {
  const o: TranscribeOptions = typeof opts === "boolean" ? { force: opts } : opts;
  const provider = o.provider ?? "free";
  const clean = o.clean !== false;
  const skip = new Set(o.skip ?? []);
  const todo = rec.segments.filter((s) => s.storagePath && (o.force || !s.transcript) && !skip.has(s.idx));
  const out = new Map<number, Seg[]>();
  for (let i = 0; i < todo.length; i++) {
    const s = todo[i]!;
    const of = todo.length;
    if (provider === "paid") {
      onStage({ step: "clean", part: i + 1, of });
      const x = await partSamples(s, clean);
      const pieces = splitAtPauses(x);
      const segs: Seg[] = [];
      let language: string | null = null;
      for (let k = 0; k < pieces.length; k++) {
        const piece = pieces[k]!;
        const stage = () => onStage({ step: "transcribe", part: i + 1, of, provider, piece: k + 1, pieces: pieces.length });
        stage();
        const mp3 = await encodeMp3(x.subarray(piece.start, piece.end), 32);
        const audio = await toBase64(mp3);
        const r = await withRetry(
          () =>
            invoke<{ transcript: Seg[]; language: string | null }>({
              task: "paid-chunk",
              courseId: rec.courseId,
              recordingId: rec.id,
              idx: s.idx,
              offset: +(s.offsetS + piece.start / STT_RATE).toFixed(3),
              duration: +((piece.end - piece.start) / STT_RATE).toFixed(3),
              audio,
            }),
          onStage,
          stage
        );
        segs.push(...r.transcript);
        language ??= r.language;
      }
      await savePartTranscript(rec, s.idx, segs, language);
      out.set(s.idx, segs);
    } else {
      let cleanPath: string | undefined;
      if (clean && s.storagePath && isOnline()) {
        onStage({ step: "clean", part: i + 1, of });
        try {
          const mp3 = await encodeMp3(await partSamples(s, true), 48);
          cleanPath = `${cleanFolder(rec, s.storagePath)}clean-${s.idx}.mp3`;
          await putFile(cleanPath, new File([mp3], `clean-${s.idx}.mp3`, { type: "audio/mpeg" }), undefined, LECTURE_BUCKET);
        } catch {
          cleanPath = undefined; // the browser could not decode it: send the original
        }
      }
      const stage = () => onStage({ step: "transcribe", part: i + 1, of, provider });
      stage();
      try {
        const r = await withRetry(
          () => invoke<{ transcript: Seg[] }>({ task: "transcribe", courseId: rec.courseId, recordingId: rec.id, idx: s.idx, force: Boolean(o.force), ...(cleanPath ? { cleanPath } : {}) }),
          onStage,
          stage
        );
        out.set(s.idx, r.transcript);
      } finally {
        if (cleanPath) await removeFiles([cleanPath], LECTURE_BUCKET).catch(() => undefined);
      }
    }
    o.onPartDone?.(s.idx);
  }
  return out;
}

/** Which transcription services are set up on the server (never the keys themselves). */
export async function transcriptionProviders(courseId: string): Promise<{ free: boolean; paid: boolean }> {
  if (!isOnline()) return { free: false, paid: false };
  try {
    const r = await invoke<{ free: boolean; paid: boolean }>({ task: "providers", courseId });
    return { free: Boolean(r.free), paid: Boolean(r.paid) };
  } catch {
    return { free: true, paid: false };
  }
}

/** Minutes of paid transcription used this calendar month (all courses). */
export async function paidMinutesThisMonth(): Promise<number | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const start = new Date();
  start.setDate(1);
  start.setHours(0, 0, 0, 0);
  const { data, error } = await sb.from("ai_usage").select("audio_seconds").eq("provider", "paid").gte("created_at", start.toISOString());
  if (error || !data) return null;
  return Math.round((data as { audio_seconds: number }[]).reduce((n, r) => n + (r.audio_seconds ?? 0), 0) / 60);
}

export interface NoteResult {
  noteId: string;
  markdown: string;
  warnings: string[];
  namesRemoved: number;
  model: string;
  /** Slide figures shown cut out of their slides. */
  figuresCropped?: number;
}

/**
 * The figures on the chosen slides and PDFs (pictures and drawings, with where they are and their
 * labels), so the note can show each figure cropped from its slide. Read in this browser: the files
 * may be in the teacher's Google Drive, and nothing extra goes to the server but small boxes.
 */
async function slideFigures(materialIds: string[]) {
  if (!materialIds.length || typeof window === "undefined") return {};
  try {
    const [{ currentWorkspace }, { figuresForMaterials }] = await Promise.all([import("./workspace"), import("./slide-figures")]);
    const state = await currentWorkspace();
    return state ? await figuresForMaterials(materialIds, state, (p) => getFile(p)) : {};
  } catch {
    return {}; // the note is still written, with whole slides where needed
  }
}

export async function generateNote(
  r: { courseId: string; recordingId: string; materialIds: string[]; topicIds: string[]; instruction: string; replaceNoteId?: string },
  onStage: (s: NoteStage) => void
): Promise<NoteResult> {
  onStage({ step: "figures" });
  const figures = await slideFigures(r.materialIds);
  const stage = () => onStage({ step: "write" });
  stage();
  return withRetry(() => invoke<NoteResult>({ task: "note", ...r, figures }), onStage, stage);
}

export async function proposeStyle(courseId: string, mode: "draft" | "update", onStage: (s: NoteStage) => void): Promise<{ card: string; changes: string[]; nothing?: boolean }> {
  const stage = () => onStage({ step: "style" });
  stage();
  return withRetry(() => invoke<{ card: string; changes: string[]; nothing?: boolean }>({ task: "style", courseId, mode }), onStage, stage);
}

/** Where a page id in a note points: the material and the page number (1-based). */
export function resolvePageId(pageId: string, materials: MaterialItem[]): { item: MaterialItem; page: number } | null {
  const m = pageId.match(/^(m[0-9a-f]{5})(?:-p(\d{1,4}))?$/i);
  if (!m) return null;
  const item = materials.find((x) => materialLabel(x.id) === m[1]!.toLowerCase());
  return item ? { item, page: m[2] ? Number(m[2]) : 1 } : null;
}
