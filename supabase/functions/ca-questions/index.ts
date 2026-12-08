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

/** Page ids as written in the notes: [m3fa2c] or [m3fa2c-p4]. */
export const PAGE_ID = /\[(m[0-9a-f]{5}(?:-p\d{1,4})?)\]/g;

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
  video?: string;
}

async function callGemini(key: string, model: string, p: Prompt): Promise<{ text: string; usage: Usage }> {
  const parts: unknown[] = [];
  if (p.video) parts.push({ fileData: { fileUri: p.video } });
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
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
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
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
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

/** Gemini first (teaching material may go there, AI-6); Groq if Gemini fails or is at its limit (AI-1). */
async function ask(c: Ctx, task: string, p: Prompt): Promise<string> {
  const gk = Deno.env.get("GEMINI_API_KEY");
  const qk = Deno.env.get("GROQ_API_KEY");
  if (!gk && !qk) throw Object.assign(new Error("ai_not_configured"), { code: "ai_not_configured" });
  if (p.video && !gk) throw Object.assign(new Error("video_needs_gemini"), { code: "video_needs_gemini" });
  const errors: string[] = [];
  if (gk) {
    try {
      const r = await callGemini(gk, Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest", p);
      c.usage.push(r.usage);
      await logUsage(c, task, r.usage, false);
      return r.text;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (qk && !p.video) {
    try {
      const r = await callGroq(qk, Deno.env.get("GROQ_MODEL") ?? "openai/gpt-oss-120b", p);
      c.usage.push(r.usage);
      await logUsage(c, task, r.usage, false);
      return r.text;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw Object.assign(new Error(errors.join(" | ").slice(0, 400)), { code: "ai_failed" });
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

  const existing = await rest<{ source_key: string; notes: string }[]>(
    c,
    `topic_notes?course_id=eq.${c.courseId}&topic_id=eq.${encodeURIComponent(topicId)}&select=source_key,notes`
  );
  if (!force && existing[0]?.source_key === fingerprint && existing[0].notes.trim()) {
    await logUsage(c, "notes", null, true);
    return { ok: true as const, notes: existing[0].notes, cached: true, fingerprint, skipped: [] as string[] };
  }

  // Web pages are read here; a YouTube video is given to Gemini directly (one per call: one is enough
  // for notes, and it keeps each call well inside the free limits).
  const skipped: string[] = [];
  const items: SourceMaterial[] = [];
  let video: string | undefined;
  const label = (id: string) => materialLabel(id);
  for (const u of usable) {
    if (u.row.kind === "link") {
      if (u.video) {
        if (!video && Deno.env.get("GEMINI_API_KEY")) {
          video = u.video;
          items.push({ label: label(u.row.id), title: u.row.title, kind: "youtube", url: u.video });
        } else skipped.push(u.row.title);
        continue;
      }
      const text = await fetchPage(u.row.url!);
      if (text.length > 200) items.push({ label: label(u.row.id), title: u.row.title, kind: "web", text });
      else skipped.push(u.row.title);
      continue;
    }
    items.push({ label: label(u.row.id), title: u.row.title, kind: u.row.kind === "note" ? "note" : "file", pages: u.pages });
  }
  if (!items.length) return { ok: false as const, error: "no_readable_material", skipped };

  const maxChars = Deno.env.get("GEMINI_API_KEY") ? 120000 : 24000; // Groq free: small per-minute token budget
  const src = notesSource(topicTitle, items, maxChars);
  const notes = (await ask(c, "notes", { system: NOTES_RULES, parts: [`MATERIAL:\n${src.text}`], json: false, video })).trim().slice(0, 12000);
  if (notes.length < 40) return { ok: false as const, error: "ai_failed", skipped };

  await rest(c, "topic_notes?on_conflict=course_id,topic_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ course_id: c.courseId, topic_id: topicId, source_key: fingerprint, notes, edited: false, updated_at: new Date().toISOString() }),
  });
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
  while (pending.length && repairs < 8) {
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
  const c: Ctx = { url, anon, auth, courseId, usage: [] };

  // Only the teacher of this course (SEC-16), checked with the caller's own token.
  try {
    const mine = await rest<boolean>(c, "rpc/is_course_teacher", { method: "POST", body: JSON.stringify({ p_course: courseId }) });
    if (mine !== true) return json({ ok: false, error: "teachers_only" }, 403);
  } catch {
    return json({ ok: false, error: "teachers_only" }, 403);
  }

  try {
    if (body.task === "notes") {
      const topicId = clean(body.topicId, 64);
      if (!topicId) return json({ ok: false, error: "bad_request" }, 400);
      const titles = await topicTitles(c, [topicId]);
      const r = await notesTask(c, topicId, titles.get(topicId) ?? clean(body.topicTitle, 200), body.force === true);
      return json({ ...r, usage: summarise(c.usage) }, r.ok ? 200 : 422);
    }
    if (body.task === "questions") {
      const topicIds = (Array.isArray(body.topicIds) ? body.topicIds : []).map((t) => clean(t, 64)).filter(Boolean).slice(0, 12);
      if (!topicIds.length) return json({ ok: false, error: "bad_request" }, 400);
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
      return json({ ...r, usage: summarise(c.usage) }, r.ok ? 200 : 422);
    }
    return json({ ok: false, error: "bad_request" }, 400);
  } catch (e) {
    const code = (e as { code?: string }).code ?? "ai_failed";
    return json({ ok: false, error: code, detail: (e instanceof Error ? e.message : String(e)).slice(0, 300), usage: summarise(c.usage) }, code === "ai_not_configured" ? 503 : 502);
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
