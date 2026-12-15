// Supabase Edge Function: ca-questions
//
// Continuous Assessment questions from the teacher's own Study Materials (3.15.4, 3.15.5, Appendix B).
// Two tasks, called by the app one after the other:
//   1. "notes"     — compact topic notes for one topic, written ONCE from its files, notes and links
//                     and reused until the topic's material changes (3.15.5 "Condense once", SM-8).
//   2. "questions" — tagged MCQs from the notes of the chosen topics (CA-5 to CA-10).
//
// Token saving, as the DPR asks (3.15.5):
//   • Extract once      the app stores each file's text when it is uploaded; nothing is re-read here.
//   • Condense once     notes are kept in public.topic_notes with a fingerprint of the material.
//   • Cacheable prefix  every prompt is ordered fixed → variable: rules, then the course block, then
//                       the material, then the task. Gemini (implicit caching) and Groq (gpt-oss
//                       prompt caching) reuse a repeated prefix automatically and free of charge.
//   • Compact output    minified JSON with one-letter keys, no prose.
//   • Result cache      an identical request is answered from public.ai_result_cache, no AI call.
//   • No repeats        stems already in the bank are skipped (hash check) and their opening words
//                       are sent so the model writes different ones.
//   • Repair, not regenerate  only items that fail the checks go back, one at a time, twice at most.
//
// Only teaching material is sent (AI-6): no student names, rolls or answers. Gemini is used first;
// Groq is the fallback for material-only work (AI-1). Every call is recorded in public.ai_usage.
//
// Secrets (Supabase → Edge Functions → Secrets): GEMINI_API_KEY and/or GROQ_API_KEY; optional
// GEMINI_MODEL, GROQ_MODEL. Keys are created without billing (ZC-1, ZC-2).
//
// The part above the "Deno only" line is plain TypeScript and is also run by the app's unit tests.

export type Bl = 1 | 2 | 3 | 4;

export const VERBS: Record<Bl, string[]> = {
  1: ["define", "state", "list", "name", "recall", "identify", "label"],
  2: ["explain", "describe", "interpret", "classify", "summarise", "summarize", "distinguish", "illustrate"],
  3: ["calculate", "solve", "determine", "apply", "compute", "use", "sketch", "find", "estimate"],
  4: ["analyse", "analyze", "compare", "differentiate", "examine", "derive", "infer", "investigate"],
};

/** Appendix B.1 — identical for every request, so it heads every prompt. */
export const QUESTION_RULES = `You write multiple-choice questions for engineering classes.
Use ONLY facts, formulas and values present in MATERIAL. Never add outside facts.
Each question: 1 stem, exactly 4 options, exactly 1 correct, 3 plausible distractors
based on common mistakes. No "all/none of the above". No negations unless essential.
Numerical questions: compute the answer; distractors from typical errors (unit, sign, factor).
Bloom levels: 1 recall a fact; 2 explain/interpret; 3 apply a method to a new case
(usually numerical); 4 analyse/compare given data. Never exceed the CO's max level.
Verb banks: 1 define,state,list,identify | 2 explain,describe,interpret,classify |
3 calculate,determine,apply,solve | 4 analyse,compare,differentiate,infer
Time t (s): level 1-2 = 30; level 3-4 needing calculation = 45-90; max 120.
Output: minified JSON array only, no other text. Item keys:
q stem | o [4 options] | a correct index 0-3 | e one-line explanation |
co CO code | bl level 1-4 | v verb | t seconds | s source page/slide id`;

/** Topic notes: written once per topic from all its material (3.15.5, SM-8). */
export const NOTES_RULES = `You condense a teacher's lecture material into compact topic notes that will later be
used to set multiple-choice questions. Use ONLY the MATERIAL given. Keep: definitions, laws, formulas with
symbols and units, conditions of validity, worked values and results, comparisons and typical mistakes.
Drop: greetings, outlines, repeated text, references, page furniture.
Write terse lines, no prose paragraphs. Keep the page/slide id in [ ] at the start of each line it came from
(for example "[m3fa2c-p4] ROC of a causal sequence: |z| > r"). Equations in plain text or LaTeX.
At most 1100 words. Output the notes only.`;

export interface CoInfo {
  code: string;
  max: number;
  statement: string;
}

/** Appendix B.2 — identical for the course, the second block of every prompt. */
export function courseBlock(code: string, name: string, year: number, cos: CoInfo[]): string {
  const lines = cos.map((c) => `${c.code}: ${Math.min(c.max, 6)}: ${clean(c.statement, 300)}`);
  return `COURSE: ${clean(code, 30)} ${clean(name, 200)}, year ${year}\nCOs (code: max level: statement):\n${lines.join("\n")}`;
}

/** Appendix B.3, first part — the material; it stays the same while one set is generated and repaired. */
export function materialBlock(notes: { title: string; notes: string }[]): string {
  return `MATERIAL (topic notes; page ids in [ ]):\n${notes.map((n) => `## ${clean(n.title, 200)}\n${n.notes.trim()}`).join("\n\n")}`;
}

export interface TaskSpec {
  count: number;
  maxLowPct: number;
  coCodes: string[];
  avoid: string[];
  /** Regenerating one question: aim for this CO and level. */
  target?: { co?: string; bl?: number };
}

/** Appendix B.3, second part — the only part that changes between requests. */
export function taskBlock(t: TaskSpec): string {
  const minMid = 100 - t.maxLowPct;
  const lines = [
    `TASK: ${t.count} question${t.count === 1 ? "" : "s"}. Mix: level 1-2 <= ${t.maxLowPct}%, level 3-4 >= ${minMid}%.`,
    `Use COs: ${t.coCodes.length ? t.coCodes.join(",") : "any mapped to the material"}.`,
  ];
  if (t.target?.co || t.target?.bl) {
    lines.push(`This question: ${t.target.co ? `CO ${t.target.co}` : ""}${t.target.co && t.target.bl ? ", " : ""}${t.target.bl ? `level ${t.target.bl}` : ""}.`);
  }
  if (t.avoid.length) lines.push(`Do not repeat questions that start like: ${t.avoid.map((a) => `"${a}"`).join("; ")}`);
  return lines.join("\n");
}

/** First words of a stem: enough for the model to steer away from it, far cheaper than the full text. */
export function stemOpening(stem: string, words = 8): string {
  return clean(stem, 200).split(" ").slice(0, words).join(" ");
}

/** Short, stable hash of a stem, ignoring case, spacing and punctuation (B.4 "stem hash"). */
export function stemHash(stem: string): string {
  const norm = String(stem ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  // FNV-1a, two 32-bit lanes → 16 hex characters
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ norm.length;
  for (let i = 0; i < norm.length; i++) {
    const c = norm.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export interface GenItem {
  q: string;
  o: [string, string, string, string];
  a: number;
  e: string;
  co: string;
  bl: Bl;
  v: string;
  t: number;
  s: string | null;
  /** The verb is not in the bank of its level: kept, with a warning for the teacher (AF-2). */
  vw?: boolean;
}

export interface CheckContext {
  cos: Map<string, number>;
  allowedCos: Set<string> | null;
  pageIds: Set<string>;
  seen: Set<string>;
}

/** Appendix B.4 — the app's own checks. Returns the cleaned item, or the reason it failed. */
export function checkItem(raw: unknown, ctx: CheckContext): { item: GenItem } | { reason: string; repairable: boolean } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const q = clean(r.q, 600);
  if (q.length < 8) return { reason: "the stem is missing or too short", repairable: true };
  const o = Array.isArray(r.o) ? r.o.map((x) => clean(x, 200)) : [];
  if (o.length !== 4 || o.some((x) => !x)) return { reason: "there must be exactly 4 non-empty options", repairable: true };
  if (new Set(o.map((x) => x.toLowerCase())).size !== 4) return { reason: "two options are the same", repairable: true };
  if (o.some((x) => /\b(all|none) of the above\b/i.test(x))) return { reason: 'no "all/none of the above" options', repairable: true };
  const a = Number(r.a);
  if (!Number.isInteger(a) || a < 0 || a > 3) return { reason: "a must be the index 0-3 of the correct option", repairable: true };
  const co = clean(r.co, 10).replace(/\s+/g, "").toUpperCase();
  const coMax = ctx.cos.get(co);
  if (coMax === undefined) return { reason: `co must be one of ${[...ctx.cos.keys()].join(", ")}`, repairable: true };
  if (ctx.allowedCos && !ctx.allowedCos.has(co)) return { reason: `use only ${[...ctx.allowedCos].join(", ")}`, repairable: true };
  const bl = Number(r.bl);
  if (!Number.isInteger(bl) || bl < 1 || bl > 4) return { reason: "bl must be 1, 2, 3 or 4", repairable: true };
  if (bl > coMax) return { reason: `${co} allows level ${coMax} at most (AF-3)`, repairable: true };
  const hash = stemHash(q);
  if (ctx.seen.has(hash)) return { reason: "duplicate of a question already in the bank", repairable: false };
  const v = clean(r.v, 30).toLowerCase();
  const vw = !VERBS[bl as Bl].includes(v);
  let t = Math.round(Number(r.t));
  if (!Number.isFinite(t)) t = bl <= 2 ? 30 : 60;
  t = Math.max(15, Math.min(120, t));
  const sRaw = clean(r.s, 20).replace(/^\[|\]$/g, "");
  const s = ctx.pageIds.has(sRaw) ? sRaw : null;
  return {
    item: { q, o: o as GenItem["o"], a, e: clean(r.e, 300), co, bl: bl as Bl, v: v || VERBS[bl as Bl][0]!, t, s, ...(vw ? { vw } : {}) },
  };
}

/** Pull a JSON array (or an object holding one) out of a model reply. */
export function parseItems(text: string): unknown[] {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  const tryParse = (x: string): unknown => {
    try {
      return JSON.parse(x);
    } catch {
      return undefined;
    }
  };
  let v = tryParse(t);
  if (v === undefined) {
    const s = t.indexOf("[");
    const e = t.lastIndexOf("]");
    if (s >= 0 && e > s) v = tryParse(t.slice(s, e + 1));
  }
  if (v === undefined) {
    const s = t.indexOf("{");
    const e = t.lastIndexOf("}");
    if (s >= 0 && e > s) v = tryParse(t.slice(s, e + 1));
  }
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object") {
    const inner = Object.values(v as Record<string, unknown>).find(Array.isArray);
    if (inner) return inner as unknown[];
    if ("q" in (v as object)) return [v];
  }
  throw new Error("The AI reply was not a JSON list of questions.");
}

export interface SourceMaterial {
  /** Short label used in page ids: "m" and the first 5 hex digits of the material's id. */
  label: string;
  title: string;
  kind: "file" | "note" | "web" | "youtube";
  pages?: string[];
  text?: string;
  url?: string;
}

/**
 * The text the notes are written from, with a page id before each page. Page furniture repeated on
 * most pages (headers, footers, slide numbers) is dropped; the total is capped.
 */
export function notesSource(topicTitle: string, items: SourceMaterial[], maxChars: number): { text: string; pageIds: string[] } {
  const pageIds: string[] = [];
  const parts: string[] = [`TOPIC: ${clean(topicTitle, 200)}`];
  let budget = maxChars;
  for (const it of items) {
    if (budget <= 0) break;
    if (it.kind === "youtube") {
      parts.push(`[${it.label}] YouTube video "${clean(it.title, 200)}" (attached)`);
      pageIds.push(it.label);
      continue;
    }
    const pages = it.pages ?? (it.text ? [it.text] : []);
    const furniture = repeatedLines(pages);
    parts.push(`# ${it.label}: ${clean(it.title, 200)}`);
    pages.forEach((p, i) => {
      if (budget <= 0) return;
      const body = p
        .split(/\n+/)
        .map((l) => l.replace(/\s+/g, " ").trim())
        .filter((l) => l && !furniture.has(l) && !/^(slide|page)?\s*\d{1,3}(\s*(of|\/)\s*\d{1,3})?$/i.test(l))
        .join("\n");
      if (!body) return;
      const id = pages.length > 1 ? `${it.label}-p${i + 1}` : it.label;
      const chunk = `[${id}] ${body}`.slice(0, budget);
      budget -= chunk.length;
      parts.push(chunk);
      pageIds.push(id);
    });
  }
  return { text: parts.join("\n"), pageIds };
}

/** Lines that appear on more than half of the pages (at least 3): headers and footers. */
function repeatedLines(pages: string[]): Set<string> {
  if (pages.length < 3) return new Set();
  const count = new Map<string, number>();
  for (const p of pages) {
    for (const l of new Set(p.split(/\n+/).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean))) {
      count.set(l, (count.get(l) ?? 0) + 1);
    }
  }
  return new Set([...count].filter(([, n]) => n > pages.length / 2).map(([l]) => l));
}

/** Page-id label of a material: unique within a course, the same in every request. */
export function materialLabel(id: string): string {
  return `m${id.replace(/[^0-9a-f]/gi, "").slice(0, 5).toLowerCase()}`;
}

/** Page ids as written in the notes: [m3fa2c], [m3fa2c-p4] (page 4) or [m3fa2c-t15] (video, from minute 15). */
export const PAGE_ID = /\[(m[0-9a-f]{5}(?:-[pt]\d{1,4})?)\]/g;

/** Notes for one part of a lecture video (3.15.5): a part at a time keeps each call inside the free limits. */
export function videoNotesRules(label: string, title: string, startMin: number, endMin: number | null): string {
  const span = endMin === null ? `from minute ${startMin} to the end` : `minutes ${startMin} to ${endMin}`;
  return `You condense one part of a teacher's lecture video into compact notes that will later be used to set
multiple-choice questions. This is ${span} of the video "${clean(title, 200)}"; use only what is said, written or
shown in that part. Keep: definitions, laws, formulas with symbols and units, conditions, worked examples with their
values and results, comparisons, typical mistakes. Drop: greetings, attendance, administrative talk, repetition.
Write terse lines, no prose. Start every line with [${label}-t${startMin}]. At most 320 words. Output the notes only.
If this part has no teaching content, output only: NONE`;
}

export type NotesJob =
  | { kind: "text" }
  | { kind: "video"; materialId: string; title: string; url: string; label: string; start: number; end: number | null };

/** Most video parts read for one topic: keeps the stored notes within their size limit. */
export const MAX_VIDEO_PARTS = 7;

/**
 * The calls needed to make a topic's notes: one for all its text (files, notes, web pages), then each video
 * in parts of at least 15 minutes (longer parts when the topic has many hours of video). A video whose length
 * is unknown is read whole, at a low frame rate.
 */
export function planNotesJobs(
  hasText: boolean,
  videos: { materialId: string; title: string; url: string; seconds: number | null }[]
): { jobs: NotesJob[]; skipped: string[] } {
  const jobs: NotesJob[] = hasText ? [{ kind: "text" }] : [];
  const skipped: string[] = [];
  const known = videos.reduce((a, v) => a + (v.seconds ?? 900), 0);
  const seg = Math.max(900, Math.ceil(known / MAX_VIDEO_PARTS / 60) * 60);
  let parts = 0;
  for (const v of videos) {
    const label = materialLabel(v.materialId);
    const n = v.seconds ? Math.max(1, Math.ceil(v.seconds / seg)) : 1;
    if (parts + n > MAX_VIDEO_PARTS) {
      skipped.push(v.title);
      continue;
    }
    for (let i = 0; i < n; i++) {
      const start = i * seg;
      const end = v.seconds ? Math.min(v.seconds, start + seg) : null;
      jobs.push({ kind: "video", materialId: v.materialId, title: v.title, url: v.url, label, start, end });
    }
    parts += n;
  }
  return { jobs, skipped };
}

/** A video's length from its public YouTube page, or null. */
export function youtubeSecondsFromHtml(html: string): number | null {
  const m = /"lengthSeconds":"(\d{1,6})"/.exec(html) ?? /"approxDurationMs":"(\d{4,9})"/.exec(html);
  if (!m) {
    const iso = /itemprop="duration" content="PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?"/.exec(html);
    if (!iso) return null;
    const sec = Number(iso[1] ?? 0) * 3600 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0);
    return sec > 0 ? sec : null;
  }
  const n = Number(m[1]);
  return m[0].includes("Ms") ? Math.round(n / 1000) : n;
}

/** Seconds to wait after a Gemini 429, from its RetryInfo; null when it is a daily limit. */
export function geminiRetry(body: string): { daily: boolean; seconds: number } {
  const daily = /per.?day|PerDay|RequestsPerDay|daily/i.test(body);
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  const seconds = m ? Math.ceil(Number(m[1])) : 30;
  return { daily, seconds: Math.min(65, Math.max(5, seconds)) };
}

/** Progress of a topic's notes while its parts are read: "<fingerprint>~<done>/<total>". */
export function progressKey(fingerprint: string, done: number, total: number): string {
  return `${fingerprint}~${done}/${total}`;
}
export function readProgress(key: string | undefined, fingerprint: string): { done: number; total: number } | null {
  if (!key?.startsWith(`${fingerprint}~`)) return null;
  const m = /~(\d+)\/(\d+)$/.exec(key);
  return m ? { done: Number(m[1]), total: Number(m[2]) } : null;
}

/** Fingerprint of a topic's material: changes when an item is added, removed, replaced or edited. */
export function materialFingerprint(items: { id: string; version?: number; url?: string; text?: string }[]): string {
  const parts = items
    .map((i) => `${i.id}:${i.version ?? 0}:${i.url ?? ""}:${i.text ? stemHash(i.text) : ""}`)
    .sort();
  return stemHash(parts.join("|")) + parts.length.toString(16);
}

/** Result-cache key (3.15.5): note fingerprints, count, mix, CO filter and target. */
export function resultKey(courseId: string, fingerprints: string[], t: TaskSpec): string {
  return `q:${courseId}:${stemHash(JSON.stringify([fingerprints.slice().sort(), t.count, t.maxLowPct, t.coCodes.slice().sort(), t.target ?? null]))}`;
}

/** Strip tags and scripts from a web page and keep its readable text. */
export function htmlToText(html: string, max = 40000): string {
  return html
    .replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, max);
}

/** Only public https pages may be fetched for notes: no local or private addresses (SSRF). */
export function isFetchableUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  if (u.port && u.port !== "443") return false;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".")) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":") || h.startsWith("[")) return false; // no bare IP addresses
  if (h.endsWith(".supabase.co") || h.endsWith(".supabase.in")) return false;
  return true;
}

export function youtubeIdOf(raw: string | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");
  const ok = (id: string | null | undefined) => (id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null);
  if (host === "youtu.be") return ok(u.pathname.split("/")[1]);
  if (host !== "youtube.com" && host !== "youtube-nocookie.com") return null;
  if (u.pathname === "/watch") return ok(u.searchParams.get("v"));
  return ok(/^\/(shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)?.[2]);
}

function clean(v: unknown, max = 300): string {
  return String(v ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

// ----------------------------------------------------------------------------------------------
// Deno only (Supabase Edge Runtime)
// ----------------------------------------------------------------------------------------------
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

interface Usage {
  provider: string;
  model: string;
  input: number;
  cached: number;
  output: number;
}

interface Ctx {
  url: string;
  anon: string;
  auth: string;
  courseId: string;
  usage: Usage[];
  route: RouteStep[];
}

/** PostgREST with the caller's own token, so row-level security applies to every read and write. */
async function rest<T>(c: Ctx, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${c.url}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: c.anon, Authorization: c.auth, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`db ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const t = await res.text();
  return (t ? JSON.parse(t) : null) as T;
}

const inList = (ids: string[]) => `(${ids.map((i) => `"${i.replace(/"/g, "")}"`).join(",")})`;

async function logUsage(c: Ctx, task: string, u: Usage | null, cacheHit: boolean) {
  try {
    await rest(c, "ai_usage", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        course_id: c.courseId,
        task,
        provider: u?.provider ?? "cache",
        model: u?.model ?? "",
        input_tokens: u?.input ?? 0,
        cached_tokens: u?.cached ?? 0,
        output_tokens: u?.output ?? 0,
        cache_hit: cacheHit,
      }),
    });
  } catch {
    /* the meter must never stop the work */
  }
}

interface Prompt {
  system: string;
  /** Ordered fixed → variable; joined in this order so the provider can cache the prefix. */
  parts: string[];
  json: boolean;
  video?: { url: string; start: number; end: number | null };
}

// ==== BEGIN control-gate ====
// Shared by every AI function (assignment-ai, ca-questions, class-notes). The block between the BEGIN and END lines is
// copied into each file, because each function is one self-contained file; tests/unit/control-gate.test.ts keeps the copies equal.
// It asks Wingfold Control which AIs to use for an operation, charges the credits, and later logs the cost or refunds a failure.
// If Control is not set up or cannot be reached, it answers "free AIs, no charge": Claude is never used without Control's say-so.

export type AiProvider = "gemini" | "groq" | "claude";
export interface RouteStep { provider: AiProvider; model?: string }
export const FREE_ROUTE: RouteStep[] = [{ provider: "gemini" }, { provider: "groq" }];

/** Keeps only well-formed steps (at most four); an empty answer means "use the free route". */
export function cleanRoute(v: unknown): RouteStep[] {
  if (!Array.isArray(v)) return [];
  const out: RouteStep[] = [];
  for (const s of v.slice(0, 4)) {
    const o = (s ?? {}) as { provider?: unknown; model?: unknown };
    if (o.provider !== "gemini" && o.provider !== "groq" && o.provider !== "claude") continue;
    const model = typeof o.model === "string" && /^[A-Za-z0-9._/:-]{1,80}$/.test(o.model) ? o.model : undefined;
    out.push(model ? { provider: o.provider, model } : { provider: o.provider });
  }
  return out;
}

/** The next midnight in Pacific time (when Gemini's daily free limit resets). */
export function nextPacificMidnight(now: Date): Date {
  const la = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" });
  let d = new Date(Math.ceil(now.getTime() / 3600000) * 3600000);
  for (let i = 0; i < 26 && Number(la.format(d)) !== 0; i++) d = new Date(d.getTime() + 3600000);
  return d;
}

/** The message a person sees when the free AIs are at their limit. */
export function busyText(retryAfterSeconds: number | undefined, daily: boolean, now: Date = new Date()): string {
  const lead = "The free AI is very busy right now because many people are using it.";
  if (daily || (retryAfterSeconds ?? 0) > 600) {
    const t = nextPacificMidnight(now).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });
    return `${lead} The daily free allowance renews at about ${t} (India time). Please try again after that.`;
  }
  const mins = Math.max(1, Math.ceil((retryAfterSeconds ?? 60) / 60));
  return `${lead} Please try again in about ${mins} minute${mins === 1 ? "" : "s"}.`;
}

/** The message when the month's free AI capacity is used up. */
export function freeBusyText(renewsAt: unknown): string {
  const d = new Date(String(renewsAt ?? ""));
  const when = Number.isNaN(d.getTime()) ? "the start of next month" : d.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long" });
  return `The free AI is very busy right now because many people are using it. The free allowance renews on ${when} (India time). Please try again after that.`;
}

export type Gate =
  | { ok: true; steps: RouteStep[]; idem: string; email: string; task: string; tier: string; metered: boolean }
  | { ok: false; error: "no_credits" | "not_entitled" | "ai_busy"; message: string; needed?: number; balance?: number };

const gateEnv = (k: string): string => (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env.get(k) ?? "";

/** The e-mail of the signed-in person (from their own token). */
export async function gateUser(supabaseUrl: string, anon: string, auth: string): Promise<string> {
  try {
    const r = await fetch(`${supabaseUrl}/auth/v1/user`, { headers: { apikey: anon, Authorization: auth }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return "";
    const u = await r.json();
    return typeof u?.email === "string" ? u.email.toLowerCase() : "";
  } catch {
    return "";
  }
}

async function control(fn: string, args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  const url = gateEnv("CONTROL_SUPABASE_URL").replace(/\/+$/, "");
  const key = gateEnv("CONTROL_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  try {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j && typeof j === "object" ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Charges the credits for one operation and returns the AIs to try. `units` scales the price (e.g. batches of answers). */
export async function gateBegin(email: string, task: string, units: number): Promise<Gate> {
  const idem = `${task}-${crypto.randomUUID()}`;
  const free: Gate = { ok: true, steps: FREE_ROUTE, idem, email, task, tier: "free", metered: false };
  if (!email) return free;
  const r = await control("edu_ai_begin", { p_email: email, p_task: task, p_idem: idem, p_units: Math.max(1, Math.min(50, Math.round(units) || 1)) });
  if (!r) return free;
  if (r.ok === true) {
    const steps = cleanRoute(r.steps);
    return { ok: true, steps: steps.length ? steps : FREE_ROUTE, idem, email, task, tier: String(r.tier ?? "free"), metered: true };
  }
  if (r.error === "insufficient") {
    const needed = Number(r.needed) || undefined;
    const balance = Number((r.balance as { total?: unknown } | undefined)?.total);
    return { ok: false, error: "no_credits", needed, balance: Number.isFinite(balance) ? balance : undefined,
      message: `You do not have enough AI credits for this${needed ? ` (it needs ${needed})` : ""}. Buy more credits, or wait for your monthly credits to renew.` };
  }
  if (r.error === "free_busy") return { ok: false, error: "ai_busy", message: freeBusyText(r.renewsAt) };
  if (r.error === "not_entitled") return { ok: false, error: "not_entitled", message: "Your plan does not allow this right now. Please contact Wingfold Edu support." };
  return free;                                    // unknown task, unknown customer or no route: free AIs, no charge
}

/** Logs what the AI calls cost and, when the operation failed, gives the credits back. Never throws. */
export async function gateEnd(g: Gate, ok: boolean, usage: { provider: string; model: string; input: number; cached: number; output: number }[]): Promise<void> {
  if (!g.ok || !g.metered) return;
  await control("edu_ai_end", { p_email: g.email, p_task: g.task, p_idem: g.idem, p_ok: ok, p_usage: usage, p_tier: g.tier });
}

/** Claude (Anthropic Messages API). */
export async function callClaudeApi(key: string, model: string, system: string, user: string, maxTokens = 8000): Promise<{ text: string; input: number; cached: number; output: number; status: number; body: string; retryAfter: number }> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.3, system, messages: [{ role: "user", content: user }] }),
  });
  const retryAfter = Number(res.headers.get("retry-after")) || 30;
  if (!res.ok) return { text: "", input: 0, cached: 0, output: 0, status: res.status, body: (await res.text()).slice(0, 300), retryAfter };
  const d = await res.json();
  const u = d?.usage ?? {};
  const text = Array.isArray(d?.content) ? d.content.map((x: { text?: string }) => x.text ?? "").join("") : "";
  return { text, input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), cached: u.cache_read_input_tokens ?? 0, output: u.output_tokens ?? 0, status: 200, body: "", retryAfter };
}
// ==== END control-gate ====

class AiError extends Error {
  constructor(
    public code: string,
    message: string,
    public retryAfter?: number
  ) {
    super(message);
  }
}

async function callGemini(key: string, model: string, p: Prompt): Promise<{ text: string; usage: Usage }> {
  const parts: unknown[] = [];
  if (p.video) {
    // Low resolution and one frame every 5 s: a lecture is mostly speech and slides, so this keeps a
    // 15-minute part near 40,000 tokens instead of about 90,000.
    parts.push({
      fileData: { fileUri: p.video.url },
      videoMetadata: { startOffset: `${p.video.start}s`, ...(p.video.end !== null ? { endOffset: `${p.video.end}s` } : {}), fps: 0.2 },
    });
  }
  for (const t of p.parts) parts.push({ text: t });
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: p.system }] },
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.3,
        ...(p.json ? { responseMimeType: "application/json" } : {}),
        ...(p.video ? { mediaResolution: "MEDIA_RESOLUTION_LOW" } : {}),
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 429) {
      const r = geminiRetry(body);
      throw new AiError(r.daily ? "daily_limit" : "rate_limited", `Gemini 429: ${body.slice(0, 300)}`, r.seconds);
    }
    if (p.video && (res.status === 400 || res.status === 403 || res.status === 404)) {
      throw new AiError("video_unreadable", `Gemini ${res.status}: ${body.slice(0, 300)}`);
    }
    throw new AiError("ai_failed", `Gemini ${res.status}: ${body.slice(0, 300)}`);
  }
  const d = await res.json();
  const text = d?.candidates?.[0]?.content?.parts?.map((x: { text?: string }) => x.text ?? "").join("") ?? "";
  const m = d?.usageMetadata ?? {};
  return {
    text,
    usage: {
      provider: "gemini",
      model,
      input: m.promptTokenCount ?? 0,
      cached: m.cachedContentTokenCount ?? 0,
      output: (m.candidatesTokenCount ?? 0) + (m.thoughtsTokenCount ?? 0),
    },
  };
}

async function callGroq(key: string, model: string, p: Prompt): Promise<{ text: string; usage: Usage }> {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_completion_tokens: 8000,
      messages: [
        { role: "system", content: p.system },
        { role: "user", content: p.parts.join("\n\n") },
      ],
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after")) || 30;
      if (/per day|\bTPD\b|\bRPD\b/i.test(body)) throw new AiError("daily_limit", `Groq 429: ${body.slice(0, 300)}`, wait);
      throw new AiError("rate_limited", `Groq 429: ${body.slice(0, 300)}`, Math.min(65, wait));
    }
    throw new AiError("ai_failed", `Groq ${res.status}: ${body.slice(0, 300)}`);
  }
  const d = await res.json();
  const u = d?.usage ?? {};
  return {
    text: d?.choices?.[0]?.message?.content ?? "",
    usage: {
      provider: "groq",
      model,
      input: u.prompt_tokens ?? 0,
      cached: u.prompt_tokens_details?.cached_tokens ?? 0,
      output: u.completion_tokens ?? 0,
    },
  };
}

async function callClaude(key: string, model: string, p: Prompt): Promise<{ text: string; usage: Usage }> {
  const r = await callClaudeApi(key, model, p.json ? `${p.system}\n\nReply with valid JSON only, with no other text.` : p.system, p.parts.join("\n\n"));
  if (r.status === 429 || r.status === 529) throw new AiError("rate_limited", `Claude ${r.status}: ${r.body}`, Math.min(65, r.retryAfter));
  if (r.status !== 200) throw new AiError("ai_failed", `Claude ${r.status}: ${r.body}`);
  return { text: r.text, usage: { provider: "claude", model, input: r.input, cached: r.cached, output: r.output } };
}

/** The AIs that Wingfold Control chose for this operation, in order (a YouTube video can only be read by Gemini). */
async function ask(c: Ctx, task: string, p: Prompt): Promise<string> {
  const keys: Record<AiProvider, string | undefined> = { gemini: Deno.env.get("GEMINI_API_KEY"), groq: Deno.env.get("GROQ_API_KEY"), claude: Deno.env.get("ANTHROPIC_API_KEY") };
  if (p.video && !keys.gemini) throw new AiError("video_needs_gemini", "YouTube videos need GEMINI_API_KEY.");
  const steps = c.route.filter((s) => keys[s.provider] && (!p.video || s.provider === "gemini"));
  if (!steps.length) {
    if (p.video) throw new AiError("video_needs_gemini", "YouTube videos can only be read by Gemini, which is not part of the AIs chosen for this operation.");
    throw new AiError("ai_not_configured", "No API key for the AIs chosen for this operation (GEMINI_API_KEY, GROQ_API_KEY or ANTHROPIC_API_KEY).");
  }
  const errors: AiError[] = [];
  for (const s of steps) {
    try {
      const r =
        s.provider === "gemini" ? await callGemini(keys.gemini!, s.model ?? Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest", p)
        : s.provider === "groq" ? await callGroq(keys.groq!, s.model ?? Deno.env.get("GROQ_MODEL") ?? "openai/gpt-oss-120b", p)
        : await callClaude(keys.claude!, s.model ?? "claude-haiku-5-5", p);
      c.usage.push(r.usage);
      await logUsage(c, task, r.usage, false);
      return r.text;
    } catch (e) {
      errors.push(e instanceof AiError ? e : new AiError("ai_failed", e instanceof Error ? e.message : String(e)));
    }
  }
  // Report the clearest reason: a video that cannot be opened, then a limit (with when to retry), then the rest.
  const pick =
    errors.find((e) => e.code === "video_unreadable") ??
    errors.find((e) => e.code === "rate_limited") ??
    errors.find((e) => e.code === "daily_limit") ??
    errors[0];
  throw new AiError(pick?.code ?? "ai_failed", errors.map((e) => e.message).join(" | ").slice(0, 600), pick?.retryAfter);
}

interface MaterialRow {
  id: string;
  kind: "file" | "link" | "note";
  title: string;
  url: string | null;
  note_text: string | null;
  topic_ids: string[];
  current_version: number;
  versions: { version: number; scanned?: boolean }[];
}

async function topicMaterial(c: Ctx, topicId: string) {
  const rows = await rest<MaterialRow[]>(
    c,
    `materials?course_id=eq.${c.courseId}&topic_ids=cs.${encodeURIComponent(`{${topicId}}`)}&select=id,kind,title,url,note_text,topic_ids,current_version,versions&order=sort_order`
  );
  const fileIds = rows.filter((r) => r.kind === "file" && r.current_version > 0).map((r) => r.id);
  const texts = fileIds.length
    ? await rest<{ material_id: string; version: number; pages: string[] }[]>(
        c,
        `material_texts?material_id=in.${inList(fileIds)}&select=material_id,version,pages`
      )
    : [];
  return { rows, texts };
}

async function fetchPage(url: string): Promise<string> {
  if (!isFetchableUrl(url)) return "";
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: "follow", headers: { Accept: "text/html,text/plain" } });
    if (!res.ok || !isFetchableUrl(res.url || url)) return "";
    const type = res.headers.get("content-type") ?? "";
    if (!/text\/(html|plain)/i.test(type)) return "";
    const body = (await res.text()).slice(0, 1_500_000);
    return /html/i.test(type) ? htmlToText(body) : body.slice(0, 40000);
  } catch {
    return "";
  } finally {
    clearTimeout(t);
  }
}

async function youtubeSeconds(id: string): Promise<number | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${id}`, { signal: ctrl.signal, headers: { "Accept-Language": "en" } });
    if (!res.ok) return null;
    return youtubeSecondsFromHtml((await res.text()).slice(0, 3_000_000));
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const SKIP = "#SKIPPED: ";

async function saveNotes(c: Ctx, topicId: string, sourceKey: string, notes: string) {
  await rest(c, "topic_notes?on_conflict=course_id,topic_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ course_id: c.courseId, topic_id: topicId, source_key: sourceKey, notes, edited: false, updated_at: new Date().toISOString() }),
  });
}

/**
 * Topic notes, one step per call (3.15.5 "Condense once"). Text material is condensed in one call; each
 * lecture video is read in parts. Progress is saved after every part, so the app calls again until done,
 * and a part interrupted by a limit is simply retried. Finished notes are reused until the material changes.
 */
async function notesTask(c: Ctx, topicId: string, topicTitle: string, force: boolean) {
  const { rows, texts } = await topicMaterial(c, topicId);
  const usable: { row: MaterialRow; pages?: string[]; video?: string }[] = [];
  for (const r of rows) {
    if (r.kind === "file") {
      const t = texts.find((x) => x.material_id === r.id && x.version === r.current_version);
      if (t && t.pages.some((p) => p.trim())) usable.push({ row: r, pages: t.pages });
    } else if (r.kind === "note" && r.note_text?.trim()) {
      usable.push({ row: r, pages: [r.note_text] });
    } else if (r.kind === "link" && r.url) {
      const yt = youtubeIdOf(r.url);
      usable.push({ row: r, video: yt ? `https://www.youtube.com/watch?v=${yt}` : undefined });
    }
  }
  if (!usable.length) return { ok: false as const, error: "no_material" };
  const fingerprint = materialFingerprint(
    usable.map((u) => ({ id: u.row.id, version: u.row.current_version, url: u.row.url ?? undefined, text: u.row.note_text ?? undefined }))
  );

  const existing = (
    await rest<{ source_key: string; notes: string }[]>(
      c,
      `topic_notes?course_id=eq.${c.courseId}&topic_id=eq.${encodeURIComponent(topicId)}&select=source_key,notes`
    )
  )[0];
  if (!force && existing?.source_key === fingerprint && existing.notes.trim()) {
    await logUsage(c, "notes", null, true);
    return { ok: true as const, notes: existing.notes, cached: true, fingerprint, skipped: [] as string[] };
  }

  // Plan the calls: all text in one, then the videos in parts.
  const hasGemini = Boolean(Deno.env.get("GEMINI_API_KEY"));
  const textItems = usable.filter((u) => !u.video);
  const videoItems = usable.filter((u) => u.video);
  const skipped: string[] = [];
  const videos: { materialId: string; title: string; url: string; seconds: number | null }[] = [];
  if (hasGemini) {
    for (const v of videoItems) {
      videos.push({ materialId: v.row.id, title: v.row.title, url: v.video!, seconds: await youtubeSeconds(youtubeIdOf(v.video)!) });
    }
  } else skipped.push(...videoItems.map((v) => `${v.row.title} (YouTube needs a Gemini key)`));
  const plan = planNotesJobs(textItems.length > 0, videos);
  skipped.push(...plan.skipped.map((t) => `${t} (too much video for one topic)`));
  if (!plan.jobs.length) return { ok: false as const, error: "no_readable_material", skipped };

  const progress = force ? null : readProgress(existing?.source_key, fingerprint);
  const resume = progress && progress.total === plan.jobs.length && progress.done < plan.jobs.length;
  const done = resume ? progress!.done : 0;
  let acc = resume ? existing!.notes : "";
  const job = plan.jobs[done]!;

  if (job.kind === "text") {
    const items: SourceMaterial[] = [];
    for (const u of textItems) {
      if (u.row.kind === "link") {
        const text = await fetchPage(u.row.url!);
        if (text.length > 200) items.push({ label: materialLabel(u.row.id), title: u.row.title, kind: "web", text });
        else acc += `\n${SKIP}${u.row.title} (the page gave no readable text)`;
        continue;
      }
      items.push({ label: materialLabel(u.row.id), title: u.row.title, kind: u.row.kind === "note" ? "note" : "file", pages: u.pages });
    }
    if (items.length) {
      const src = notesSource(topicTitle, items, hasGemini ? 120000 : 24000); // Groq free: small per-minute token budget
      const out = (await ask(c, "notes", { system: NOTES_RULES, parts: [`MATERIAL:\n${src.text}`], json: false })).trim();
      acc += `\n${out.slice(0, 6000)}`;
    }
  } else {
    try {
      const out = (
        await ask(c, "notes", {
          system: videoNotesRules(job.label, job.title, Math.round(job.start / 60), job.end === null ? null : Math.round(job.end / 60)),
          parts: [`TOPIC: ${clean(topicTitle, 200)}`],
          json: false,
          video: { url: job.url, start: job.start, end: job.end },
        })
      ).trim();
      if (out && !/^NONE\.?$/i.test(out)) acc += `\n${out.slice(0, 2200)}`;
    } catch (e) {
      // A video Gemini cannot open (private, unlisted, removed, age-restricted) is skipped, not fatal.
      if (e instanceof AiError && e.code === "video_unreadable") {
        const remaining = plan.jobs.filter((j, i) => i > done && j.kind === "video" && j.materialId === job.materialId).length;
        acc += `\n${SKIP}${job.title} (Gemini could not open it: it must be a Public video)`;
        const next = done + 1 + remaining;
        return finishOrContinue(c, topicId, fingerprint, acc, next, plan.jobs.length, skipped);
      }
      throw e;
    }
  }
  return finishOrContinue(c, topicId, fingerprint, acc, done + 1, plan.jobs.length, skipped);
}

async function finishOrContinue(c: Ctx, topicId: string, fingerprint: string, acc: string, next: number, total: number, skipped: string[]) {
  acc = acc.trim().slice(0, 19500);
  if (next < total) {
    await saveNotes(c, topicId, progressKey(fingerprint, next, total), acc || "(in progress)");
    return { ok: true as const, partial: true, done: next, total, fingerprint, skipped };
  }
  const lines = acc.split("\n");
  skipped.push(...lines.filter((l) => l.startsWith(SKIP)).map((l) => l.slice(SKIP.length)));
  let notes = lines.filter((l) => !l.startsWith(SKIP) && l !== "(in progress)").join("\n").trim();
  if (notes.length < 40) {
    await saveNotes(c, topicId, progressKey(fingerprint, 0, total), "(nothing readable)");
    return { ok: false as const, error: "no_readable_material", skipped };
  }
  // Several parts make long notes: condense them once more, so every question request stays small.
  if (notes.length > 9000) {
    const short = (await ask(c, "notes", { system: NOTES_RULES, parts: [`MATERIAL (notes from the parts of this topic's material):\n${notes}`], json: false })).trim();
    if (short.length > 200) notes = short;
  }
  notes = notes.slice(0, 12000);
  await saveNotes(c, topicId, fingerprint, notes);
  return { ok: true as const, notes, cached: false, fingerprint, skipped };
}

interface QuestionsBody {
  topicIds: string[];
  count: number;
  maxLowPct: number;
  coCodes: string[];
  avoid: string[];
  fresh: boolean;
  target?: { co?: string; bl?: number };
}

async function questionsTask(c: Ctx, b: QuestionsBody) {
  const [course] = await rest<{ code: string; name: string; year_of_study: number }[]>(
    c,
    `courses?id=eq.${c.courseId}&select=code,name,year_of_study`
  );
  if (!course) return { ok: false as const, error: "teachers_only" };
  const cos = await rest<{ code: string; statement: string; bloom_level: number }[]>(
    c,
    `course_outcomes?course_id=eq.${c.courseId}&select=code,statement,bloom_level&order=code`
  );
  if (!cos.length) return { ok: false as const, error: "no_cos" };
  const notes = await rest<{ topic_id: string; source_key: string; notes: string }[]>(
    c,
    `topic_notes?course_id=eq.${c.courseId}&topic_id=in.${inList(b.topicIds)}&select=topic_id,source_key,notes`
  );
  const missing = b.topicIds.filter((t) => !notes.some((n) => n.topic_id === t));
  if (missing.length) return { ok: false as const, error: "notes_needed", topicIds: missing };

  const titles = await topicTitles(c, b.topicIds);
  const ordered = b.topicIds.map((t) => notes.find((n) => n.topic_id === t)!);
  const coCodes = b.coCodes.filter((x) => cos.some((co) => co.code === x));
  const avoidHashes = new Set(b.avoid.map(stemHash));
  const spec: TaskSpec = {
    count: Math.max(1, Math.min(50, Math.round(b.count))),
    maxLowPct: Math.max(0, Math.min(100, Math.round(b.maxLowPct))),
    coCodes,
    avoid: b.avoid.slice(-30).map((s) => stemOpening(s)),
    target: b.target,
  };

  const key = resultKey(c.courseId, ordered.map((n) => n.source_key), spec);
  if (!b.fresh) {
    const hit = await rest<{ result: GenItem[] }[]>(c, `ai_result_cache?key=eq.${encodeURIComponent(key)}&select=result`);
    const items = (hit[0]?.result ?? []).filter((i) => !avoidHashes.has(stemHash(i.q)));
    if (items.length >= spec.count) {
      await logUsage(c, "questions", null, true);
      return { ok: true as const, items: items.slice(0, spec.count), cached: true, shortBy: 0, failed: [] as string[] };
    }
  }

  const cosInfo = cos.map((x) => ({ code: x.code, max: x.bloom_level, statement: x.statement }));
  const fixed = [
    courseBlock(course.code, course.name, course.year_of_study, cosInfo),
    materialBlock(ordered.map((n) => ({ title: titles.get(n.topic_id) ?? "Topic", notes: n.notes }))),
  ];
  const pageIds = new Set<string>();
  for (const n of ordered) for (const m of n.notes.matchAll(PAGE_ID)) pageIds.add(m[1]!);
  const ctx: CheckContext = {
    cos: new Map(cos.map((x) => [x.code, Math.min(4, x.bloom_level)])),
    allowedCos: coCodes.length ? new Set(coCodes) : null,
    pageIds,
    seen: new Set(avoidHashes),
  };

  const good: GenItem[] = [];
  const failed: string[] = [];
  const accept = (raw: unknown, attempt: number, pending: { raw: unknown; reason: string; attempt: number }[]) => {
    const r = checkItem(raw, ctx);
    if ("item" in r) {
      ctx.seen.add(stemHash(r.item.q));
      good.push(r.item);
    } else if (r.repairable && attempt < 2) pending.push({ raw, reason: r.reason, attempt: attempt + 1 });
    else failed.push(r.reason);
  };

  const first = parseItems(await ask(c, "questions", { system: QUESTION_RULES, parts: [...fixed, taskBlock(spec)], json: true }));
  const pending: { raw: unknown; reason: string; attempt: number }[] = [];
  for (const raw of first.slice(0, spec.count)) accept(raw, 0, pending);

  // B.6 — repair single items (same prefix, so the provider's cache covers rules, course and material).
  let repairs = 0;
  while (pending.length && repairs < 4) {
    const p = pending.shift()!;
    repairs++;
    try {
      const fixedItem = parseItems(
        await ask(c, "repair", {
          system: QUESTION_RULES,
          parts: [...fixed, `Fix this item to satisfy the rules. Problem: ${p.reason}. Return the item only, as a JSON array of 1.\n${JSON.stringify(p.raw).slice(0, 2000)}`],
          json: true,
        })
      )[0];
      accept(fixedItem, p.attempt, pending);
    } catch {
      failed.push(p.reason);
    }
  }
  for (const p of pending) failed.push(p.reason);

  // One top-up call for any shortfall (duplicates or items that could not be repaired).
  if (good.length < spec.count && first.length > 0) {
    const need = spec.count - good.length;
    try {
      const extra = parseItems(
        await ask(c, "questions", {
          system: QUESTION_RULES,
          parts: [...fixed, taskBlock({ ...spec, count: need, avoid: [...spec.avoid, ...good.map((g) => stemOpening(g.q))].slice(-40) })],
          json: true,
        })
      );
      const none: { raw: unknown; reason: string; attempt: number }[] = [];
      for (const raw of extra.slice(0, need)) accept(raw, 2, none);
    } catch {
      /* report the shortfall */
    }
  }

  if (good.length) {
    await rest(c, "ai_result_cache?on_conflict=key", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ key, course_id: c.courseId, task: "questions", result: good }),
    }).catch(() => undefined);
  }
  return { ok: true as const, items: good, cached: false, shortBy: Math.max(0, spec.count - good.length), failed: failed.slice(0, 10) };
}

async function topicTitles(c: Ctx, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uuids = ids.filter((i) => /^[0-9a-f-]{36}$/i.test(i));
  if (uuids.length) {
    for (const t of await rest<{ id: string; title: string }[]>(c, `topics?id=in.${inList(uuids)}&select=id,title`)) out.set(t.id, t.title);
    for (const t of await rest<{ id: string; title: string }[]>(c, `material_topics?id=in.${inList(uuids)}&select=id,title`)) out.set(t.id, t.title);
  }
  return out;
}

function summarise(u: Usage[]) {
  return u.reduce(
    (a, x) => ({ calls: a.calls + 1, input: a.input + x.input, cached: a.cached + x.cached, output: a.output + x.output }),
    { calls: 0, input: 0, cached: 0, output: 0 }
  );
}

async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!auth.startsWith("Bearer ") || !url || !anon) return json({ ok: false, error: "unauthorised" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }
  const courseId = String(body.courseId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(courseId)) return json({ ok: false, error: "bad_request" }, 400);
  const c: Ctx = { url, anon, auth, courseId, usage: [], route: FREE_ROUTE };

  // Only the teacher of this course (SEC-16), checked with the caller's own token.
  try {
    const mine = await rest<boolean>(c, "rpc/is_course_teacher", { method: "POST", body: JSON.stringify({ p_course: courseId }) });
    if (mine !== true) return json({ ok: false, error: "teachers_only" }, 403);
  } catch {
    return json({ ok: false, error: "teachers_only" }, 403);
  }

  const ctask = body.task === "notes" ? "ca_notes" : body.task === "questions" ? "ca_questions" : "";
  if (!ctask) return json({ ok: false, error: "bad_request" }, 400);
  const gate = await gateBegin(await gateUser(url, anon, auth), ctask, 1);
  if (!gate.ok) return json({ ok: false, error: gate.error, message: gate.message, needed: gate.needed, balance: gate.balance }, 402);
  c.route = gate.steps;
  try {
    if (body.task === "notes") {
      const topicId = clean(body.topicId, 64);
      if (!topicId) {
        await gateEnd(gate, false, c.usage);
        return json({ ok: false, error: "bad_request" }, 400);
      }
      const titles = await topicTitles(c, [topicId]);
      const r = await notesTask(c, topicId, titles.get(topicId) ?? clean(body.topicTitle, 200), body.force === true);
      await gateEnd(gate, r.ok, c.usage);
      return json({ ...r, usage: summarise(c.usage) }, r.ok ? 200 : 422);
    }
    const topicIds = (Array.isArray(body.topicIds) ? body.topicIds : []).map((t) => clean(t, 64)).filter(Boolean).slice(0, 12);
    if (!topicIds.length) {
      await gateEnd(gate, false, c.usage);
      return json({ ok: false, error: "bad_request" }, 400);
    }
    const tgt = (body.target ?? null) as { co?: unknown; bl?: unknown } | null;
    const r = await questionsTask(c, {
      topicIds,
      count: Number(body.count ?? 20),
      maxLowPct: Number(body.maxLowPct ?? 40),
      coCodes: (Array.isArray(body.coCodes) ? body.coCodes : []).map((x) => clean(x, 10)).filter(Boolean),
      avoid: (Array.isArray(body.avoid) ? body.avoid : []).map((x) => clean(x, 300)).filter(Boolean).slice(0, 200),
      fresh: body.fresh === true,
      target: tgt ? { co: tgt.co ? clean(tgt.co, 10) : undefined, bl: tgt.bl ? Number(tgt.bl) : undefined } : undefined,
    });
    await gateEnd(gate, r.ok, c.usage);
    return json({ ...r, usage: summarise(c.usage) }, r.ok ? 200 : 422);
  } catch (e) {
    await gateEnd(gate, false, c.usage);
    let code = e instanceof AiError ? e.code : "ai_failed";
    const status = code === "ai_not_configured" ? 503 : code === "rate_limited" || code === "daily_limit" ? 429 : 502;
    const wait = e instanceof AiError ? e.retryAfter : undefined;
    const daily = code === "daily_limit";
    if (code === "daily_limit" || (code === "rate_limited" && (wait ?? 0) > 120)) code = "ai_busy";
    return json(
      { ok: false, error: code, message: code === "ai_busy" || code === "rate_limited" ? busyText(wait, daily) : undefined, retryAfter: wait, detail: (e instanceof Error ? e.message : String(e)).slice(0, 600), usage: summarise(c.usage) },
      status
    );
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
