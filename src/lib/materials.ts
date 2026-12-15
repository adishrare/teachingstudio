/**
 * Study Materials (3.19): organisation by topic, visibility, search, text extraction and copying.
 * Extraction runs in the browser at zero cost (5.1): PDF via pdf.js, Word via mammoth,
 * PowerPoint via its slide XML (jszip), plain text directly.
 */
import type {
  MaterialItem,
  MaterialText,
  MaterialTopic,
  MaterialVersion,
  StudentRecord,
  SyllabusTopic,
  WorkspaceState,
} from "./store";

/**
 * Extracted text is plain text, always shown through React (which escapes it), so it is not run
 * through the HTML sanitiser: that would drop "<" and ">" from maths such as "|z| > r".
 * Control characters are removed.
 */
export function plainText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

export const MAX_MATERIAL_BYTES = 50 * 1024 * 1024; // SM-4
/** Extracted text kept per version; enough for search and AI, small enough to load with the workspace. */
export const MAX_TEXT_CHARS = 300_000;
export const UNSORTED = "unsorted";

export type FileFamily = "pdf" | "slides" | "keynote" | "word" | "image" | "text";

export const ACCEPT =
  ".pdf,.ppt,.pptx,.key,.doc,.docx,.png,.jpg,.jpeg,.webp,.gif,.txt,application/pdf,image/*,text/plain";

/** Family of a file from its first bytes and name (SEC-27: never the extension alone). */
export async function detectFamily(file: File): Promise<FileFamily | null> {
  const h = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const name = file.name.toLowerCase();
  const isZip = h[0] === 0x50 && h[1] === 0x4b && h[2] === 0x03 && h[3] === 0x04;
  if (h[0] === 0x25 && h[1] === 0x50 && h[2] === 0x44 && h[3] === 0x46) return "pdf";
  if (h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47) return "image";
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return "image";
  if (h[0] === 0x47 && h[1] === 0x49 && h[2] === 0x46) return "image";
  if (h[0] === 0x52 && h[1] === 0x49 && h[2] === 0x46 && h[3] === 0x46 && h[8] === 0x57 && h[9] === 0x45) return "image";
  if (isZip) {
    if (name.endsWith(".key")) return "keynote";
    if (name.endsWith(".pptx")) return "slides";
    if (name.endsWith(".docx")) return "word";
    return null;
  }
  // Legacy Office (OLE): .ppt / .doc
  if (h[0] === 0xd0 && h[1] === 0xcf && h[2] === 0x11 && h[3] === 0xe0) {
    if (name.endsWith(".ppt")) return "slides";
    if (name.endsWith(".doc")) return "word";
    return null;
  }
  if (name.endsWith(".txt") && (file.type === "" || file.type.startsWith("text/"))) return "text";
  return null;
}

export interface Extraction {
  pages: string[];
  scanned: boolean;
  /** Why there is no text, in the teacher's words; empty when text was read. */
  note: string;
}

const clip = (pages: string[]) => {
  let left = MAX_TEXT_CHARS;
  const out: string[] = [];
  for (const p of pages) {
    if (left <= 0) break;
    out.push(p.slice(0, left));
    left -= p.length;
  }
  return out;
};

/** Read the text of a material page- or slide-wise (SM-7). */
export async function extractMaterialText(file: File, family: FileFamily, onProgress?: (s: string) => void): Promise<Extraction> {
  try {
    if (family === "pdf") {
      const { readPdfPages, isGarbledText } = await import("./syllabus-parser");
      const pages = (await readPdfPages(file, onProgress)).map(plainText);
      const joined = pages.join("\n");
      const scanned = pages.length > 0 && (joined.length / pages.length < 40 || isGarbledText(joined));
      return scanned
        ? { pages: [], scanned: true, note: "No readable text: this looks like a scanned PDF. Upload a text version to use it for AI questions." }
        : { pages: clip(pages), scanned: false, note: "" };
    }
    if (family === "word") {
      if (!file.name.toLowerCase().endsWith(".docx")) {
        return { pages: [], scanned: true, note: "Old .doc files cannot be read here. Save it as .docx or PDF to make its text usable." };
      }
      onProgress?.("Reading Word document…");
      const mammoth = await import("mammoth");
      const res = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
      const text = plainText(res.value ?? "");
      return { pages: text ? clip([text]) : [], scanned: text.length < 30, note: text.length < 30 ? "The document has no text." : "" };
    }
    if (family === "slides") {
      if (!file.name.toLowerCase().endsWith(".pptx")) {
        return { pages: [], scanned: true, note: "Old .ppt files cannot be read here. Save it as .pptx or PDF to make its text usable." };
      }
      onProgress?.("Reading slides…");
      const pages = await readPptxSlides(file);
      const scanned = pages.join("").replace(/\s+/g, "").length < 30;
      return { pages: clip(pages), scanned, note: scanned ? "The slides contain little text (mostly images)." : "" };
    }
    if (family === "keynote") {
      return { pages: [], scanned: true, note: "Keynote files cannot be read here. Upload a PDF export as well, for its text and for presenting." };
    }
    if (family === "text") {
      const t = plainText(await file.text());
      return { pages: clip([t]), scanned: false, note: "" };
    }
    return { pages: [], scanned: true, note: "Images have no text to search." };
  } catch (e) {
    return { pages: [], scanned: true, note: `The text could not be read (${e instanceof Error ? e.message : String(e)}).` };
  }
}

/** Slide text of a .pptx in slide order: the <a:t> runs of ppt/slides/slideN.xml. */
export async function readPptxSlides(file: File | Blob): Promise<string[]> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slides = Object.keys(zip.files)
    .map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  const out: string[] = [];
  for (const m of slides) {
    const xml = await zip.file(m[0])!.async("string");
    const paras = xml.split(/<\/a:p>/).map((p) =>
      [...p.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((x) => decodeXml(x[1] ?? "")).join(""),
    );
    out.push(plainText(paras.map((p) => p.trim()).filter(Boolean).join("\n")));
  }
  return out;
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

/** Storage path: <course>/<material>/v<n>-<safe name>. The first two parts drive storage RLS. */
export function storagePathFor(courseId: string, materialId: string, version: number, fileName: string): string {
  const safe = fileName
    .normalize("NFKD")
    .replace(/[^\w.\-]+/g, "_")
    .replace(/_+/g, "_")
    .slice(-80);
  return `${courseId}/${materialId}/v${version}-${safe || "file"}`;
}

export function currentVersion(item: MaterialItem): MaterialVersion | undefined {
  return item.versions.find((v) => v.version === item.currentVersion);
}

/** SM-10: whether students can see an item now. Scheduled times are local wall-clock. */
export function isVisibleNow(item: Pick<MaterialItem, "visibility" | "visibleFrom">, now = new Date()): boolean {
  if (item.visibility === "visible") return true;
  if (item.visibility === "scheduled" && item.visibleFrom) return new Date(item.visibleFrom).getTime() <= now.getTime();
  return false;
}

export function visibilityLabel(item: MaterialItem, now = new Date()): string {
  const only = item.audience?.length ? ` to ${item.audience.length} student${item.audience.length === 1 ? "" : "s"}` : "";
  if (item.visibility === "hidden") return "Hidden";
  if (item.visibility === "visible") return `Visible${only}`;
  if (!item.visibleFrom) return "Scheduled, no date set";
  const d = new Date(item.visibleFrom);
  const when = d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return d.getTime() <= now.getTime() ? `Visible since ${when}` : `Visible from ${when}`;
}

export interface TopicNode {
  id: string;
  title: string;
  module: string;
  taughtOn?: string;
  extra: boolean;
}

/** SM-1: module → topic tree from the syllabus, then extra topics, then Unsorted. */
export function topicTree(state: WorkspaceState, courseId: string): { module: string; topics: TopicNode[] }[] {
  const syl = state.topics
    .filter((t) => t.courseId === courseId && t.kind !== "lab")
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const groups: { module: string; topics: TopicNode[] }[] = [];
  for (const t of syl) {
    let g = groups.find((x) => x.module === t.moduleName);
    if (!g) {
      g = { module: t.moduleName, topics: [] };
      groups.push(g);
    }
    g.topics.push({ id: t.id, title: t.title, module: t.moduleName, taughtOn: t.actualDate, extra: false });
  }
  const extras = state.materialTopics.filter((t) => t.courseId === courseId).sort((a, b) => a.sortOrder - b.sortOrder);
  if (extras.length) {
    groups.push({ module: "More", topics: extras.map((t) => ({ id: t.id, title: t.title, module: "More", extra: true })) });
  }
  return groups;
}

/** Items of a topic (or Unsorted), in their order. Items whose topics were all deleted count as Unsorted. */
export function itemsForTopic(state: WorkspaceState, courseId: string, topicId: string): MaterialItem[] {
  const known = new Set([
    ...state.topics.filter((t) => t.courseId === courseId && t.kind !== "lab").map((t) => t.id),
    ...state.materialTopics.filter((t) => t.courseId === courseId).map((t) => t.id),
  ]);
  return state.materials
    .filter((m) => m.courseId === courseId)
    .filter((m) => {
      const live = m.topicIds.filter((id) => known.has(id));
      return topicId === UNSORTED ? live.length === 0 : live.includes(topicId);
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
}

export interface SearchHit {
  item: MaterialItem;
  where: string;
  snippet: string;
}

/** SM-16: search titles, notes, links and extracted text; every word must appear. */
export function searchMaterials(state: WorkspaceState, courseId: string, query: string, limit = 50): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (words.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const item of state.materials.filter((m) => m.courseId === courseId)) {
    const text = state.materialTexts.find((t) => t.materialId === item.id && t.version === item.currentVersion);
    const fields: { where: string; text: string }[] = [
      { where: "Title", text: item.title },
      ...(item.noteText ? [{ where: "Note", text: item.noteText }] : []),
      ...(item.url ? [{ where: "Link", text: item.url }] : []),
      ...(text?.pages ?? []).map((p, i) => ({ where: text!.pages.length > 1 ? `Page ${i + 1}` : "Text", text: p })),
    ];
    const all = fields.map((f) => f.text.toLowerCase()).join("\n");
    if (!words.every((w) => all.includes(w))) continue;
    const best = fields.find((f) => f.text.toLowerCase().includes(words[0]!)) ?? fields[0]!;
    hits.push({ item, where: best.where, snippet: snippet(best.text, words[0]!) });
    if (hits.length >= limit) break;
  }
  return hits;
}

function snippet(text: string, word: string): string {
  const flat = text.replace(/\s+/g, " ");
  const i = flat.toLowerCase().indexOf(word);
  if (i < 0) return flat.slice(0, 140);
  const start = Math.max(0, i - 60);
  return `${start > 0 ? "…" : ""}${flat.slice(start, i + 80)}${i + 80 < flat.length ? "…" : ""}`;
}

/** SM-14: who opened an item, and who has not. */
export function viewsOf(state: WorkspaceState, item: MaterialItem): { opened: StudentRecord[]; notOpened: StudentRecord[] } {
  const students = state.students.filter((s) => s.courseId === item.courseId);
  const seen = new Set(state.materialViews.filter((v) => v.materialId === item.id).map((v) => v.studentId));
  return { opened: students.filter((s) => seen.has(s.id)), notOpened: students.filter((s) => !seen.has(s.id)) };
}

/** SM-13: number of materials for each syllabus topic. */
export function materialCountByTopic(state: WorkspaceState, courseId: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of state.materials.filter((x) => x.courseId === courseId)) for (const t of m.topicIds) out[t] = (out[t] ?? 0) + 1;
  return out;
}

/** Earlier offerings of the same course (same code, another course record) for SM-17. */
export function previousOfferings(state: WorkspaceState, courseId: string) {
  const course = state.courses.find((c) => c.id === courseId);
  if (!course) return [];
  const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  return state.courses.filter((c) => c.id !== courseId && norm(c.code) === norm(course.code) && state.materials.some((m) => m.courseId === c.id));
}

/**
 * SM-17: copy items (and the extra topics they use) into another course. Topics are matched by
 * title, so syllabus topics carry over when the new syllabus has the same topic.
 * Returns the new state and the file copies the caller must make in storage (from → to).
 */
export function copyMaterials(
  state: WorkspaceState,
  fromCourseId: string,
  toCourseId: string,
  itemIds: string[],
  newId: () => string,
  now = new Date().toISOString(),
): { state: WorkspaceState; files: { from: string; to: string }[] } {
  const norm = (s: string) => s.trim().toLowerCase();
  const fromSyl = new Map(state.topics.filter((t) => t.courseId === fromCourseId && t.kind !== "lab").map((t) => [t.id, t]));
  const toSyl = state.topics.filter((t) => t.courseId === toCourseId && t.kind !== "lab");
  const fromExtra = new Map(state.materialTopics.filter((t) => t.courseId === fromCourseId).map((t) => [t.id, t]));
  const toExtra = [...state.materialTopics.filter((t) => t.courseId === toCourseId)];
  const newTopics: MaterialTopic[] = [];
  const mapTopic = (id: string): string | null => {
    const syl: SyllabusTopic | undefined = fromSyl.get(id);
    if (syl) return toSyl.find((t) => norm(t.title) === norm(syl.title))?.id ?? null;
    const ex = fromExtra.get(id);
    if (!ex) return null;
    const found = [...toExtra, ...newTopics].find((t) => norm(t.title) === norm(ex.title));
    if (found) return found.id;
    const created: MaterialTopic = { id: newId(), courseId: toCourseId, title: ex.title, sortOrder: toExtra.length + newTopics.length + 1 };
    newTopics.push(created);
    return created.id;
  };
  const files: { from: string; to: string }[] = [];
  const newItems: MaterialItem[] = [];
  const newTexts: MaterialText[] = [];
  const baseOrder = Math.max(0, ...state.materials.filter((m) => m.courseId === toCourseId).map((m) => m.sortOrder));
  state.materials
    .filter((m) => m.courseId === fromCourseId && itemIds.includes(m.id))
    .forEach((m, i) => {
      const id = newId();
      const cur = currentVersion(m);
      const versions: MaterialVersion[] = cur
        ? [{ ...cur, version: 1, storagePath: storagePathFor(toCourseId, id, 1, cur.fileName), uploadedAt: now }]
        : [];
      if (cur) files.push({ from: cur.storagePath, to: versions[0]!.storagePath });
      const text = state.materialTexts.find((t) => t.materialId === m.id && t.version === m.currentVersion);
      if (text) newTexts.push({ materialId: id, version: 1, pages: text.pages });
      newItems.push({
        ...m,
        id,
        courseId: toCourseId,
        topicIds: m.topicIds.map(mapTopic).filter((x): x is string => Boolean(x)),
        versions,
        currentVersion: cur ? 1 : 0,
        visibility: "hidden",
        visibleFrom: undefined,
        sortOrder: baseOrder + i + 1,
        createdAt: now,
      });
    });
  return {
    state: {
      ...state,
      materialTopics: [...state.materialTopics, ...newTopics],
      materials: [...state.materials, ...newItems],
      materialTexts: [...state.materialTexts, ...newTexts],
    },
    files,
  };
}

/** Only http(s) links are kept (no javascript:, data: or file: links). */
export function safeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// YouTube links: thumbnail and title
// ---------------------------------------------------------------------------

/** The 11-character video id of a YouTube link (watch, youtu.be, shorts, embed, live), or null. */
export function youtubeId(raw: string | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");
  const ok = (id: string | null | undefined) => (id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null);
  if (host === "youtu.be") return ok(u.pathname.split("/")[1]);
  if (host !== "youtube.com" && host !== "youtube-nocookie.com") return null;
  if (u.pathname === "/watch") return ok(u.searchParams.get("v"));
  const m = /^\/(shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname);
  return ok(m?.[2]);
}

/** YouTube's public thumbnail image for a video (always available, no key needed). */
export const youtubeThumbnail = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

/**
 * The video's exact title from YouTube's public oEmbed service (no key, no cost).
 * Returns null when YouTube does not answer in time or the video is private or removed.
 */
export async function fetchYoutubeTitle(id: string, timeoutMs = 6000): Promise<string | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const watch = `https://www.youtube.com/watch?v=${id}`;
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
      signal: ctrl.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: unknown };
    const title = typeof data.title === "string" ? plainText(data.title).slice(0, 300) : "";
    return title || null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}
