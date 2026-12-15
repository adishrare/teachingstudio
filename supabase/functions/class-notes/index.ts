// Wingfold Edu — Edge Function "class-notes" (CA-19, CA-20, SM-19 to SM-32, 5.1 Speech to text, 5.4).
//
// One self-contained file, so it can be pasted into the Supabase dashboard editor.
//
// Tasks (all for the teacher of the course only, with the teacher's own token so row-level security
// applies to every read and write):
//   transcribe  one ~10-minute audio segment → Groq Whisper Large v3 (the largest Whisper model; free
//               tier: 20 requests/min, 2,000/day, 7,200 audio s/hour, 28,800 audio s/day, 25 MB a file).
//               Timestamped segments in lecture time are saved on the segment row. The app may first
//               upload a cleaned copy of the audio (cleanPath, same folder); it is used instead.
//   paid-chunk  "Paid transcription", only when the teacher asks for it: one ≤ 30-second piece of a
//               segment (cleaned and cut at a pause by the app) → the paid speech-to-text service
//               (ElevenLabs Scribe, or Sarvam Saaras with PAID_TRANSCRIPTION_PROVIDER=sarvam; key PAID_TRANSCRIPTION_API_KEY). The app saves the segment when all
//               its pieces are done. The service's name is never shown in the app.
//   providers   whether paid transcription is set up (true/false only; the key never leaves the server).
//   note        transcript + slides/PDF text + teaching-style card → class note in Markdown (Gemini;
//               Groq only when the whole request is small enough for its 8,000 tokens a minute).
//               Student names from the course roster are removed first (AI-3, SM-32).
//   style       draft the teaching-style card from this course's transcripts (SM-25), or propose
//               changes to it from the teacher's edits of approved notes (SM-26).
//
// Token economy (Appendix B.8): every request is ordered fixed → variable — rules, style card, course,
// slides, transcript, then the short task — so the provider's implicit prompt cache can reuse the prefix.
// The transcript is sent as ~30-second paragraphs with one time stamp each, not per Whisper segment.

// ----------------------------------------------------------------------------------------------
// Pure parts (unit-tested)
// ----------------------------------------------------------------------------------------------

export const WHISPER_MODEL = "whisper-large-v3";
export const MAX_SEGMENT_BYTES = 25 * 1024 * 1024;

export interface Seg {
  /** Start and end in lecture seconds. */
  s: number;
  e: number;
  t: string;
  /** 1 when Whisper was unsure (low confidence or probably not speech). */
  u?: 1;
}

function clean(v: unknown, max = 300): string {
  return String(v ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, max);
}

/** 75 → "1:15"; 3725 → "1:02:05". */
export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/**
 * Whisper's prompt (at most 224 tokens) steers spelling: course name, topic titles and CO wording give
 * it the technical vocabulary of the lecture ("Laplace", "region of convergence", "Smith chart").
 */
export function whisperPrompt(courseName: string, topics: string[], terms: string[] = []): string {
  const parts = [clean(courseName, 120), ...topics.map((t) => clean(t, 120)), ...terms.map((t) => clean(t, 60))].filter(Boolean);
  let out = "Engineering lecture. ";
  for (const p of parts) {
    if ((out + p + ". ").length > 700) break;
    out += `${p}. `;
  }
  return out.trim();
}

interface WhisperSegment {
  start: number;
  end: number;
  text: string;
  avg_logprob?: number;
  no_speech_prob?: number;
  compression_ratio?: number;
}

/**
 * Whisper's segments, moved to lecture time and marked where Whisper was unsure. Whisper's own rule
 * is used: "probably not speech" only when no_speech_prob is high AND the words are improbable; on
 * its own, no_speech_prob is unreliable for clear Indian-English speech, and an average log-probability
 * between -1.0 and -1.4 is common for correct technical words. A very repetitive segment (compression
 * ratio > 2.4) is Whisper looping, which is always marked.
 */
export function isUnsure(g: Pick<WhisperSegment, "avg_logprob" | "no_speech_prob" | "compression_ratio">): boolean {
  const lp = g.avg_logprob ?? 0;
  const nsp = g.no_speech_prob ?? 0;
  return (nsp > 0.6 && lp < -1.0) || lp < -1.4 || (g.compression_ratio ?? 0) > 2.4;
}

export function toLectureSegments(segments: WhisperSegment[], offset: number): Seg[] {
  const out: Seg[] = [];
  for (const g of segments ?? []) {
    const t = clean(g.text, 2000);
    if (!t) continue;
    const unsure = isUnsure(g);
    out.push({ s: +(offset + g.start).toFixed(2), e: +(offset + g.end).toFixed(2), t, ...(unsure ? { u: 1 as const } : {}) });
  }
  return out;
}

const COMMON = new Set(
  "the and for are but not you all any can had her was one our out day get has him his how man new now old see two way who boy did its let put say she too use ray sun son may will just like well rose hope joy faith grace bill mark john".split(" ")
);

/**
 * Remove student names before the transcript goes to AI (AI-3, SM-32). Full names are removed in any
 * case; single first or last names only when written with a capital (as Whisper writes names), at least
 * three letters long and not a common word — so "ray optics" stays, "Ray, answer this" does not.
 */
export function removeNames(text: string, names: string[]): { text: string; removed: number } {
  let removed = 0;
  let out = text;
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const full = [...new Set(names.map((n) => n.replace(/\s+/g, " ").trim()).filter((n) => n.length >= 3))].sort((a, b) => b.length - a.length);
  for (const n of full) {
    out = out.replace(new RegExp(`(?<![\\p{L}])${esc(n)}(?![\\p{L}])`, "giu"), () => {
      removed++;
      return "[student]";
    });
  }
  const parts = new Set<string>();
  for (const n of full) for (const p of n.split(" ")) if (p.length >= 3 && !COMMON.has(p.toLowerCase())) parts.add(p);
  for (const p of [...parts].sort((a, b) => b.length - a.length)) {
    const cap = p[0]!.toUpperCase() + p.slice(1).toLowerCase();
    out = out.replace(new RegExp(`(?<![\\p{L}])${esc(cap)}(?![\\p{L}])`, "gu"), () => {
      removed++;
      return "[student]";
    });
  }
  return { text: out, removed };
}

/**
 * The transcript as the model reads it: paragraphs of about 30 seconds, each with its start time.
 * Unclear passages keep their own line, marked "?", so the note can flag them with their time (SM-28).
 */
export function transcriptBlock(segs: Seg[], paragraphSeconds = 30, slides: { s: number; id: string }[] = []): string {
  const lines: string[] = [];
  let start = -1;
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) lines.push(`[${fmtTime(start)}] ${buf.join(" ")}`);
    buf = [];
    start = -1;
  };
  // When the lecture was presented from the app, a line marks each slide change (SM-22).
  const marks = [...slides].sort((a, b) => a.s - b.s);
  let k = 0;
  for (const g of segs) {
    while (k < marks.length && marks[k]!.s <= g.s) {
      flush();
      lines.push(`[${fmtTime(marks[k]!.s)}] >> SLIDE ${marks[k]!.id} on screen`);
      k++;
    }
    if (g.u) {
      flush();
      lines.push(`[${fmtTime(g.s)} ?] ${g.t}`);
      continue;
    }
    if (start < 0) start = g.s;
    buf.push(g.t);
    if (g.e - start >= paragraphSeconds) flush();
  }
  flush();
  return lines.join("\n");
}

/**
 * The presenter's slide timeline as page ids for the transcript: [{ t, page }] of the presented
 * material → [{ s, id: "m3fa2c-p4" }]. A one-page file has no "-p" part.
 */
export function slideMarks(log: unknown, materialId: string | null | undefined, pageCount: number): { s: number; id: string }[] {
  if (!materialId || !Array.isArray(log)) return [];
  const label = materialLabel(materialId);
  return log
    .map((m) => ({ s: Number((m as { t?: unknown })?.t), page: Number((m as { page?: unknown })?.page) }))
    .filter((m) => Number.isFinite(m.s) && m.s >= 0 && Number.isInteger(m.page) && m.page >= 1 && m.page <= 2000)
    .slice(0, 2000)
    .map((m) => ({ s: m.s, id: pageCount === 1 ? label : `${label}-p${m.page}` }));
}

/** Page-id label of a material: the same as in the question generator ("m" + 5 hex digits). */
export function materialLabel(id: string): string {
  return `m${id.replace(/[^0-9a-f]/gi, "").slice(0, 5).toLowerCase()}`;
}

/** A figure found on a slide or PDF page by the app (src/lib/slide-figures.ts). */
export interface PageFigure {
  n: number;
  /** [x0, y0, x1, y1] as fractions of the page, from the top-left corner. */
  box: [number, number, number, number];
  kind: "image" | "drawing";
  words: string;
}
export type FigureMap = Record<string, PageFigure[]>;

const PAGE_ID = /^m[0-9a-f]{5}(?:-p\d{1,4})?$/;

/** The app's figure list, checked: known page ids, at most 4 figures a page and 120 in all, sane boxes. */
export function cleanFigures(v: unknown): FigureMap {
  const out: FigureMap = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  let total = 0;
  for (const [page, list] of Object.entries(v as Record<string, unknown>).slice(0, 400)) {
    if (!PAGE_ID.test(page) || !Array.isArray(list)) continue;
    const figs: PageFigure[] = [];
    for (const f of list.slice(0, 4)) {
      const x = f as Partial<PageFigure>;
      const n = Number(x?.n);
      const b = Array.isArray(x?.box) ? x.box.map(Number) : [];
      if (!Number.isInteger(n) || n < 1 || n > 9 || b.length !== 4 || b.some((q) => !Number.isFinite(q) || q < 0 || q > 1) || b[2]! <= b[0]! || b[3]! <= b[1]!) continue;
      figs.push({ n, box: b.map((q) => Math.round(q * 1000) / 1000) as PageFigure["box"], kind: x.kind === "image" ? "image" : "drawing", words: clean(x.words, 140) });
    }
    if (!figs.length || total + figs.length > 120) continue;
    out[page] = figs;
    total += figs.length;
  }
  return out;
}

const fpos = (b: PageFigure["box"]) => {
  const cx = (b[0] + b[2]) / 2;
  const cy = (b[1] + b[3]) / 2;
  return [cx < 0.4 ? "left" : cx > 0.6 ? "right" : "centre", cy < 0.38 ? "upper" : cy > 0.62 ? "lower" : ""].filter(Boolean).join(", ");
};

/** "FIGURES: #1 drawing, right (38% of the page): "Vs R1 C"; #2 …" for one page. */
export function figureNote(figs: PageFigure[] | undefined): string {
  if (!figs?.length) return "";
  const list = figs.map((f) => {
    const pct = Math.round((f.box[2] - f.box[0]) * (f.box[3] - f.box[1]) * 100);
    return `#${f.n} ${f.kind === "image" ? "picture" : "drawing"}, ${fpos(f.box)} (${pct}% of the page)${f.words ? `: "${f.words.replace(/"/g, "'")}"` : ""}`;
  });
  return ` || FIGURES: ${list.join("; ")}`;
}

/** Slides/PDF text with a page id before each page, capped, page furniture dropped. */
export function slidesBlock(items: { id: string; title: string; pages: string[] }[], maxChars = 60000, figures: FigureMap = {}): string {
  const out: string[] = [];
  let budget = maxChars;
  for (const it of items) {
    const label = materialLabel(it.id);
    out.push(`# ${label}: ${clean(it.title, 200)} (${it.pages.length} page${it.pages.length === 1 ? "" : "s"})`);
    it.pages.forEach((p, i) => {
      if (budget <= 0) return;
      const body = p
        .split(/\n+/)
        .map((l) => l.replace(/\s+/g, " ").trim())
        .filter((l) => l && !/^(slide|page)?\s*\d{1,3}(\s*(of|\/)\s*\d{1,3})?$/i.test(l))
        .join(" / ");
      const pid = it.pages.length > 1 ? `${label}-p${i + 1}` : label;
      const figs = figureNote(figures[pid]);
      if (!body && !figs) return;
      const chunk = `[${pid}] ${body.slice(0, 2600)}${figs}`.slice(0, Math.min(budget, 3400));
      budget -= chunk.length;
      out.push(chunk);
    });
  }
  return out.join("\n");
}

export interface StylePrefs {
  depth?: "brief" | "standard" | "detailed";
  tone?: "formal" | "friendly";
  length?: "short" | "medium" | "long";
  derivations?: boolean;
  examples?: boolean;
  diagrams?: boolean;
  practice?: boolean;
  language?: "en" | "bn" | "as spoken";
}

export function styleBlock(card: string, prefs: StylePrefs): string {
  const p: string[] = [];
  if (prefs.depth) p.push(`depth: ${prefs.depth}`);
  if (prefs.tone) p.push(`tone: ${prefs.tone}`);
  if (prefs.length) p.push(`length: ${prefs.length}`);
  if (prefs.derivations !== undefined) p.push(`full derivations: ${prefs.derivations ? "yes" : "no"}`);
  if (prefs.examples !== undefined) p.push(`solved examples: ${prefs.examples ? "yes" : "no"}`);
  if (prefs.diagrams !== undefined) p.push(`diagrams and figures: ${prefs.diagrams ? "yes" : "only where essential"}`);
  if (prefs.practice !== undefined) p.push(`practice questions: ${prefs.practice ? "yes" : "no"}`);
  p.push(`note language: ${prefs.language === "bn" ? "Bengali" : prefs.language === "as spoken" ? "as spoken in class" : "English"}`);
  const c = clean(card, 4000);
  return `TEACHING STYLE CARD\n${c || "(none yet: write in a clear, friendly lecture-note style)"}\nPREFERENCES: ${p.join("; ")}`;
}

export const CLASSNOTE_RULES = `You turn one engineering lecture into the class note the teacher would have written.
You receive, in order: the teacher's style card, the course, the slides/PDF text shown in class (each page has an id like [m3fa2c-p4]), the lecture transcript with times ([12:34]; "?" marks a passage the speech recogniser was less sure of; a line "[12:34] >> SLIDE m3fa2c-p4 on screen" means the teacher moved to that slide then, so what follows was said about it — use these for the {src: …} tags and to place each slide's figures), and the task.

FAITHFULNESS (most important)
- Follow what the teacher actually said, in the order taught, in the teacher's style. Not a textbook summary.
- Use only the transcript, the slides and the teacher's instruction. Never invent facts, values, names, data or references.
- Where you must fill a gap (a skipped algebra step, a missing definition), put the addition in a "> [!ai]" box so the teacher can check it.
- A "?" passage is usually right: if its words make sense with the slides and the surrounding sentences, use them (fix an obviously mis-heard technical word to the term on the slides). Write "> [!unclear mm:ss]" only where words are missing or make no sense, saying what is missing. Do not guess content.
- Ignore classroom management (attendance, noise, "[student]" mentions, jokes unrelated to the topic).
- Spoken Bengali or mixed Bengali–English is translated faithfully into the note language; keep the teacher's technical terms.

WRITING (the note is read like a chapter of a good textbook)
- Polished, complete sentences in paragraphs; lists only for genuinely list-like content (outcomes, properties, steps).
- Open each section with one or two sentences saying what it is about and why it matters, in the teacher's framing.
- After a key equation, say what each new symbol means and its unit ("where $R$ is the resistance in ohms").
- Every figure is referred to in the text where it is discussed ("as the figure below shows").

FORMAT: Markdown only, no preamble.
# <lecture title>
*<date> · <course code> · Topics: … · COs: …*
## After this lecture you should be able to
- 2–4 outcomes, each starting with a verb.
## <one section per part of the lecture, in the order taught> {src: <slide ids or "board">; <mm:ss>}
Definitions and key statements in **bold**. Derivations step by step as the teacher did them, one step per display equation.
## Summary
## Practice questions
1. … **[CO2 · BL3]**  (3–5 questions, tagged with the course's CO codes and Bloom's levels 1–6)

EQUATIONS: LaTeX in $…$ (inline) and $$…$$ (display, on its own lines).

BOXES (a blockquote whose first line is the tag):
> [!emphasis]  what the teacher stressed ("this is important", "students often make this mistake")
> [!example]   a solved example from the lecture, with its steps
> [!analogy]   the teacher's analogy or everyday example
> [!ai]        your own short addition (see above)
> [!unclear 12:34]

FIGURES: a good note has a figure for every concept that is normally drawn, placed right after the paragraph that explains it. For each such concept use the first of these that applies:
  1. the teacher's own figure from the slides (the page's "FIGURES:" list below);
  2. a plot, for any function, signal, spectrum, characteristic curve or response;
  3. a mermaid diagram, for any block diagram, signal flow, process, classification, algorithm or state machine;
  4. a figure placeholder, for a circuit, field pattern, device cross-section or photograph that cannot be drawn faithfully.
When there are no slides, or a slide has no FIGURES list, draw 2 and 3 yourself: do not leave a section about something that is normally drawn without a figure; aim for at least one figure in every section except a pure definition. A slide whose text is only a few short labels (such as "Input / Filter / Output") is a diagram made of shapes that cannot be cut out: redraw it as a mermaid diagram from those labels. Captions are short and descriptive, in sentence case, without "Figure 3" (figures are numbered automatically). Use exactly these fenced blocks:
\`\`\`slide
{"page": "m3fa2c-p4", "figure": 2, "caption": "…"}
\`\`\`
  a figure from the slides — the teacher's own figure, so always the first choice when the slides have it. A page's "FIGURES:" list numbers the figures found on it (#1, #2 …) with their position and labels: give that number as "figure" to show just that figure, cut out of the slide. Leave "figure" out to show the whole page, only when the whole page is the picture or the page has no FIGURES list but clearly shows the figure. Never give a number that is not in the page's list.
\`\`\`plot
{"title": "…", "x": {"label": "t (s)", "min": -4, "max": 4}, "y": {"label": "x(t)"}, "curves": [{"expr": "exp(-abs(x))", "label": "…"}]}
\`\`\`
  a graph of up to 4 functions of x. expr may use + - * / ^ ( ), numbers, x, pi, e and sin cos tan asin acos atan sinh cosh tanh exp ln log10 sqrt abs sign floor ceil min max u (unit step) rect sinc (sin(pi x)/(pi x)).
\`\`\`mermaid
flowchart LR
  A[Input x(n)] --> B[System h(n)] --> C[Output y(n)]
\`\`\`
  block diagrams, signal flow, processes, classifications, state machines. Plain labels in [ ], no styling, no HTML.
\`\`\`figure
{"description": "what should be drawn", "source": "slide id or mm:ss"}
\`\`\`
  when a drawing is needed that the blocks above cannot show faithfully (a circuit, a field pattern, a device cross-section). The teacher will add it.

Every ## section ends its heading with the source tag {src: …; mm:ss} so students can jump to that part of the lecture.`;

export interface NoteTaskSpec {
  title: string;
  date: string;
  courseCode: string;
  topics: string[];
  instruction: string;
}

export function noteTaskBlock(t: NoteTaskSpec): string {
  return [
    "TASK",
    `Write the class note for the lecture "${clean(t.title, 200) || "Lecture"}" of ${clean(t.date, 20)} (${clean(t.courseCode, 20)}).`,
    t.topics.length ? `Topics covered: ${t.topics.map((x) => clean(x, 150)).join("; ")}.` : "",
    t.instruction ? `The teacher's instruction (follow it): ${clean(t.instruction, 1000)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export interface CoInfo {
  code: string;
  statement: string;
  bloom: number;
}

export function courseBlock(code: string, name: string, cos: CoInfo[]): string {
  return `COURSE ${clean(code, 20)}: ${clean(name, 200)}\nCOs:\n${cos.map((c) => `${clean(c.code, 10)} (BL${c.bloom}): ${clean(c.statement, 300)}`).join("\n") || "(none)"}`;
}

/**
 * Accept the model's note: strip a wrapping code fence, require a title and some body, and turn any
 * figure block whose JSON does not parse into a "figure" placeholder so the page never breaks.
 */
export function checkNote(raw: string): { ok: true; md: string; warnings: string[] } | { ok: false; reason: string } {
  let md = String(raw ?? "").trim();
  const wrapped = md.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (wrapped) md = wrapped[1]!.trim();
  if (md.length < 300) return { ok: false, reason: "The note came back empty or too short." };
  if (!/^#\s+\S/m.test(md)) md = `# Class note\n\n${md}`;
  const warnings: string[] = [];
  md = md.replace(/```(slide|plot|figure)\s*\n([\s\S]*?)```/g, (all, kind: string, body: string) => {
    try {
      JSON.parse(body);
      return all;
    } catch {
      warnings.push(`A ${kind} block could not be read and was turned into a placeholder.`);
      return "```figure\n" + JSON.stringify({ description: `${kind}: ${body.replace(/\s+/g, " ").trim().slice(0, 300)}` }) + "\n```";
    }
  });
  return { ok: true, md: md.slice(0, 100000), warnings };
}

/**
 * Write the box of each slide figure into the note ({"page": …, "figure": 2} gets "box": […]), so the
 * note shows the same crop later even if the file is replaced. A number not in the page's list is
 * dropped (the whole page is shown) and reported.
 */
export function attachFigureBoxes(md: string, figures: FigureMap): { md: string; cropped: number; warnings: string[] } {
  let cropped = 0;
  const warnings: string[] = [];
  const out = md.replace(/```slide[^\n]*\n([\s\S]*?)```/g, (all, body: string) => {
    let d: Record<string, unknown>;
    try {
      d = JSON.parse(body);
    } catch {
      return all;
    }
    if (d.figure === undefined || d.figure === null || Array.isArray(d.box)) return all;
    const page = String(d.page ?? "").toLowerCase();
    const f = figures[page]?.find((x) => x.n === Number(d.figure));
    if (!f) {
      warnings.push(`Figure ${String(d.figure)} of ${page} was not found; the whole page is shown.`);
      delete d.figure;
    } else {
      d.box = f.box;
      cropped++;
    }
    return "```slide\n" + JSON.stringify(d) + "\n```";
  });
  return { md: out, cropped, warnings };
}

export const STYLE_RULES = `You describe how one teacher teaches, as a short "style card" that another writer will follow to write class notes that sound like this teacher.
Write 250–400 words of plain sentences under these headings: Introducing a topic; Explaining and deriving; Examples and analogies; Emphasis; Notation and units; Language; Note layout.
Base every statement on the evidence given (transcripts, the teacher's edits, the preferences). Quote typical phrases briefly. Do not praise. Do not mention students by name.`;

/** Line-level changes between the AI draft and the approved note, for SM-26. Short and cheap. */
export function editSummary(draft: string, approved: string, maxChars = 3000): string {
  const a = draft.split(/\n/).map((l) => l.trim()).filter(Boolean);
  const b = approved.split(/\n/).map((l) => l.trim()).filter(Boolean);
  const inA = new Set(a);
  const inB = new Set(b);
  const removed = a.filter((l) => !inB.has(l)).map((l) => `- ${l}`);
  const added = b.filter((l) => !inA.has(l)).map((l) => `+ ${l}`);
  return [...removed, ...added].join("\n").slice(0, maxChars);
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
  audio?: number;
}

interface Ctx {
  url: string;
  anon: string;
  auth: string;
  courseId: string;
  usage: Usage[];
  route: RouteStep[];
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
const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

async function logUsage(c: Ctx, task: string, u: Usage | null) {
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
        audio_seconds: Math.round(u?.audio ?? 0),
        cache_hit: !u,
      }),
    });
  } catch {
    /* the meter must never stop the work */
  }
}

/** Retry time from Gemini's 429 body, and whether it is the daily limit. */
function geminiRetry(body: string): { daily: boolean; seconds: number } {
  const daily = /PerDay|per day|daily/i.test(body);
  const m = body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
  return { daily, seconds: m ? Math.ceil(Number(m[1])) : daily ? 3600 : 30 };
}

interface Prompt {
  system: string;
  parts: string[];
  json?: boolean;
  maxOutput?: number;
}

async function callGemini(key: string, model: string, p: Prompt): Promise<{ text: string; usage: Usage }> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: p.system }] },
      contents: [{ role: "user", parts: p.parts.map((text) => ({ text })) }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: p.maxOutput ?? 16000,
        ...(p.json ? { responseMimeType: "application/json" } : {}),
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 429) {
      const r = geminiRetry(body);
      throw new AiError(r.daily ? "daily_limit" : "rate_limited", `Gemini 429: ${body.slice(0, 300)}`, r.seconds);
    }
    throw new AiError("ai_failed", `Gemini ${res.status}: ${body.slice(0, 300)}`);
  }
  const d = await res.json();
  const text = d?.candidates?.[0]?.content?.parts?.map((x: { text?: string; thought?: boolean }) => (x.thought ? "" : x.text ?? "")).join("") ?? "";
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
      max_completion_tokens: Math.min(p.maxOutput ?? 8000, 8000),
      ...(p.json ? { response_format: { type: "json_object" } } : {}),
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
    usage: { provider: "groq", model, input: u.prompt_tokens ?? 0, cached: u.prompt_tokens_details?.cached_tokens ?? 0, output: u.completion_tokens ?? 0 },
  };
}

async function callClaude(key: string, model: string, p: Prompt): Promise<{ text: string; usage: Usage }> {
  const r = await callClaudeApi(key, model, p.json ? `${p.system}\n\nReply with valid JSON only, with no other text.` : p.system, p.parts.join("\n\n"));
  if (r.status === 429 || r.status === 529) throw new AiError("rate_limited", `Claude ${r.status}: ${r.body}`, Math.min(65, r.retryAfter));
  if (r.status !== 200) throw new AiError("ai_failed", `Claude ${r.status}: ${r.body}`);
  return { text: r.text, usage: { provider: "claude", model, input: r.input, cached: r.cached, output: r.output } };
}

/**
 * The AIs that Wingfold Control chose for this operation, in order (teaching material and name-removed transcripts
 * may go to Gemini, AI-6). Groq only when the whole request fits its free 8,000 tokens a minute (about 24,000
 * characters); otherwise the teacher is asked to wait for Gemini (AI-1).
 */
async function ask(c: Ctx, task: string, p: Prompt): Promise<{ text: string; model: string }> {
  const keys: Record<AiProvider, string | undefined> = { gemini: Deno.env.get("GEMINI_API_KEY"), groq: Deno.env.get("GROQ_API_KEY"), claude: Deno.env.get("ANTHROPIC_API_KEY") };
  const size = p.system.length + p.parts.reduce((n, x) => n + x.length, 0);
  const steps = c.route.filter((s) => keys[s.provider] && (s.provider !== "groq" || size <= 24000));
  if (!steps.length) {
    if (keys.groq && !keys.gemini && !keys.claude) throw new AiError("needs_gemini", "This lecture is too long for Groq's free limit; add GEMINI_API_KEY.");
    throw new AiError("ai_not_configured", "No API key for the AIs chosen for this operation (GEMINI_API_KEY, GROQ_API_KEY or ANTHROPIC_API_KEY).");
  }
  const errors: AiError[] = [];
  for (const s of steps) {
    try {
      const model =
        s.model ?? (s.provider === "gemini" ? Deno.env.get("GEMINI_NOTES_MODEL") ?? Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest"
        : s.provider === "groq" ? Deno.env.get("GROQ_MODEL") ?? "openai/gpt-oss-120b" : "claude-haiku-5-5");
      const r = s.provider === "gemini" ? await callGemini(keys.gemini!, model, p) : s.provider === "groq" ? await callGroq(keys.groq!, model, p) : await callClaude(keys.claude!, model, p);
      c.usage.push(r.usage);
      await logUsage(c, task, r.usage);
      return { text: r.text, model };
    } catch (e) {
      errors.push(e instanceof AiError ? e : new AiError("ai_failed", e instanceof Error ? e.message : String(e)));
    }
  }
  const pick = errors.find((e) => e.code === "rate_limited") ?? errors.find((e) => e.code === "daily_limit") ?? errors[0];
  throw new AiError(pick?.code ?? "ai_failed", errors.map((e) => e.message).join(" | ").slice(0, 600), pick?.retryAfter);
}

interface RecordingRow {
  id: string;
  course_id: string;
  lecture_date: string;
  title: string;
  topic_ids: string[];
  language: string;
  /** Migration 018 (presented from the app); absent before it is run. */
  material_id?: string | null;
  slide_log?: unknown;
}

interface SegmentRow {
  recording_id: string;
  idx: number;
  storage_path: string | null;
  mime: string;
  bytes: number;
  offset_s: number;
  duration_s: number;
  transcript: Seg[] | null;
}

async function recording(c: Ctx, id: string): Promise<RecordingRow> {
  const base = `lecture_recordings?id=eq.${id}&course_id=eq.${c.courseId}&select=id,course_id,lecture_date,title,topic_ids,language`;
  let rows: RecordingRow[];
  try {
    rows = await rest<RecordingRow[]>(c, `${base},material_id,slide_log`);
  } catch {
    rows = await rest<RecordingRow[]>(c, base); // migration 018 not run yet
  }
  if (!rows[0]) throw new AiError("not_found", "Recording not found.");
  return rows[0];
}

async function topicTitles(c: Ctx, ids: string[]): Promise<string[]> {
  const uuids = ids.filter(isUuid);
  if (!uuids.length) return [];
  const out = new Map<string, string>();
  for (const t of await rest<{ id: string; title: string }[]>(c, `topics?id=in.${inList(uuids)}&select=id,title`)) out.set(t.id, t.title);
  for (const t of await rest<{ id: string; title: string }[]>(c, `material_topics?id=in.${inList(uuids)}&select=id,title`)) out.set(t.id, t.title);
  return uuids.map((i) => out.get(i)).filter((x): x is string => Boolean(x));
}

async function courseInfo(c: Ctx) {
  const [course] = await rest<{ code: string; name: string }[]>(c, `courses?id=eq.${c.courseId}&select=code,name`);
  const cos = await rest<{ code: string; statement: string; bloom_level: number }[]>(c, `course_outcomes?course_id=eq.${c.courseId}&select=code,statement,bloom_level&order=code`);
  return { code: course?.code ?? "", name: course?.name ?? "", cos: cos.map((x) => ({ code: x.code, statement: x.statement, bloom: x.bloom_level })) };
}

// ---- transcribe -------------------------------------------------------------------------------

/**
 * Up to 50 key terms of at most 64 characters (course name, topic titles, CO wording) for the paid
 * service. It refuses a term with a comma or semicolon in it, so a title like "Analog, discrete and
 * digital signals." becomes two terms, "Analog" and "discrete and digital signals".
 */
export function keyTerms(courseName: string, topics: string[], terms: string[] = []): string[] {
  const out: string[] = [];
  for (const t of [courseName, ...topics, ...terms]) {
    for (const part of String(t ?? "").split(/[,;]/)) {
      const v = clean(part.replace(/[.:!?\s]+$/, ""), 64).replace(/[,;]/g, " ").trim();
      if (v && !out.includes(v)) out.push(v);
      if (out.length >= 50) return out;
    }
  }
  return out;
}

/** The paid service's language and mode for the lecture's language setting. */
export function paidLanguage(language: string): { language_code: string; mode: string } {
  if (language === "en") return { language_code: "en-IN", mode: "transcribe" };
  if (language === "bn") return { language_code: "bn-IN", mode: "codemix" };
  if (language === "hi") return { language_code: "hi-IN", mode: "codemix" };
  return { language_code: "unknown", mode: "transcribe" };
}

interface PaidSegment {
  text?: string;
  start?: number | null;
  end?: number | null;
}

/** The paid service's answer for one piece, moved to lecture time. */
export function paidToSegments(d: { transcript?: string; segments?: PaidSegment[] }, offset: number, duration: number): Seg[] {
  const out: Seg[] = [];
  for (const g of d?.segments ?? []) {
    const t = clean(g.text, 2000);
    if (!t) continue;
    const num = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
    const s0 = num(g.start) ?? 0;
    const e0 = num(g.end) ?? duration;
    out.push({ s: +(offset + s0).toFixed(2), e: +(offset + Math.max(s0, e0)).toFixed(2), t });
  }
  if (!out.length) {
    const t = clean(d?.transcript, 4000);
    if (t) out.push({ s: +offset.toFixed(2), e: +(offset + duration).toFixed(2), t });
  }
  return out;
}

/** Which paid service the key is for: PAID_TRANSCRIPTION_PROVIDER = "elevenlabs" (default) or "sarvam". */
export function paidProvider(setting: string | undefined): "elevenlabs" | "sarvam" {
  return String(setting ?? "").trim().toLowerCase() === "sarvam" ? "sarvam" : "elevenlabs";
}

/** The model for a provider: PAID_TRANSCRIPTION_MODEL when it belongs to that provider, else its default. */
export function paidModel(provider: "elevenlabs" | "sarvam", setting: string | undefined): string {
  const m = String(setting ?? "").trim();
  if (provider === "elevenlabs") return m.startsWith("scribe") ? m : "scribe_v2";
  return m.startsWith("saaras") || m.startsWith("saarika") ? m : "saaras:v4";
}

/** ElevenLabs' language code for the lecture's language (null: let it detect the language). */
export function elevenLanguage(language: string): string | null {
  return language === "en" ? "en" : language === "bn" ? "bn" : language === "hi" ? "hi" : null;
}

/**
 * Key terms in the form ElevenLabs takes: at most 50 characters and 5 words each, none of
 * < > { } [ ] \ (it refuses them), up to 50 terms.
 */
export function elevenKeyTerms(terms: string[]): string[] {
  const out: string[] = [];
  for (const t of terms) {
    const v = String(t ?? "")
      .replace(/[<>{}\[\]\\]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 5)
      .join(" ")
      .slice(0, 50)
      .trim();
    if (v && !out.includes(v)) out.push(v);
    if (out.length >= 50) break;
  }
  return out;
}

interface ElevenWord {
  text?: string;
  start?: number | null;
  end?: number | null;
  type?: string;
}

/**
 * ElevenLabs' answer for one piece, moved to lecture time: its words are joined into sentences
 * (a new segment after . ? ! or । , a pause over 1 s, or 20 s of speech); sound tags like
 * "(laughter)" are left out.
 */
export function elevenToSegments(d: { text?: string; words?: ElevenWord[] }, offset: number, duration: number): Seg[] {
  const out: Seg[] = [];
  let text = "";
  let s0: number | null = null;
  let e0 = 0;
  const flush = () => {
    const t = clean(text, 2000);
    if (t && s0 !== null) out.push({ s: +(offset + s0).toFixed(2), e: +(offset + Math.max(s0, e0)).toFixed(2), t });
    text = "";
    s0 = null;
  };
  for (const w of d?.words ?? []) {
    if (w.type === "audio_event") continue;
    const start = Number.isFinite(Number(w.start)) && w.start !== null ? Number(w.start) : null;
    const end = Number.isFinite(Number(w.end)) && w.end !== null ? Number(w.end) : start;
    if (w.type === "spacing") {
      if (text) text += w.text ?? " ";
      continue;
    }
    if (s0 !== null && start !== null && (start - e0 > 1 || start - s0 > 20)) flush();
    if (s0 === null) s0 = start ?? e0;
    text += w.text ?? "";
    if (end !== null) e0 = end;
    if (/[.?!।]["')\]]*$/.test(String(w.text ?? "").trim())) flush();
  }
  flush();
  if (!out.length) {
    const t = clean(d?.text, 4000);
    if (t) out.push({ s: +offset.toFixed(2), e: +(offset + duration).toFixed(2), t });
  }
  return out;
}

export const PAID_MAX_SECONDS = 30;
export const PAID_MAX_BYTES = 2 * 1024 * 1024;

async function paidChunkTask(c: Ctx, b: { recordingId: string; idx: number; offset: number; duration: number; audio: string }) {
  const key = Deno.env.get("PAID_TRANSCRIPTION_API_KEY");
  if (!key) throw new AiError("paid_not_configured", "Paid transcription is not set up: add PAID_TRANSCRIPTION_API_KEY in Supabase (Edge Functions → Secrets).");
  const rec = await recording(c, b.recordingId);
  const [seg] = await rest<SegmentRow[]>(c, `lecture_segments?recording_id=eq.${b.recordingId}&idx=eq.${b.idx}&select=recording_id,idx`);
  if (!seg) throw new AiError("not_found", "Audio segment not found.");
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(b.audio), (ch) => ch.charCodeAt(0));
  } catch {
    throw new AiError("bad_audio", "The audio piece could not be read.");
  }
  if (bytes.length > PAID_MAX_BYTES) throw new AiError("too_large", "This audio piece is too large.");

  const { name: courseName, cos } = await courseInfo(c);
  const topics = await topicTitles(c, rec.topic_ids);
  const provider = paidProvider(Deno.env.get("PAID_TRANSCRIPTION_PROVIDER"));
  const model = paidModel(provider, Deno.env.get("PAID_TRANSCRIPTION_MODEL"));
  const terms = keyTerms(courseName, topics, cos.map((x) => x.statement.split(/[,.;:]/)[0] ?? "").slice(0, 6));
  const file = new File([bytes as unknown as BlobPart], `piece-${b.idx}-${Math.round(b.offset)}.mp3`, { type: "audio/mpeg" });
  const form = new FormData();
  form.append("file", file);
  form.append(provider === "elevenlabs" ? "model_id" : "model", model);
  let url: string;
  let headers: Record<string, string>;
  if (provider === "elevenlabs") {
    url = "https://api.elevenlabs.io/v1/speech-to-text";
    headers = { "xi-api-key": key };
    const lc = elevenLanguage(rec.language);
    if (lc) form.append("language_code", lc);
    form.append("timestamps_granularity", "word");
    form.append("tag_audio_events", "false");
    form.append("diarize", "false");
    // Key terms help with technical words (ElevenLabs adds about 20% to the cost); "off" leaves them out.
    if ((Deno.env.get("PAID_TRANSCRIPTION_KEYTERMS") ?? "").toLowerCase() !== "off") for (const t of elevenKeyTerms(terms)) form.append("keyterms", t);
  } else {
    url = "https://api.sarvam.ai/speech-to-text";
    headers = { "api-subscription-key": key };
    const lang = paidLanguage(rec.language);
    form.append("mode", lang.mode);
    form.append("language_code", lang.language_code);
    form.append("timestamp_granularity", "segment");
    if (model.startsWith("saaras:v4")) form.append("keyterms", JSON.stringify(terms));
  }

  const res = await fetch(url, { method: "POST", headers, body: form });
  if (!res.ok) {
    const body = await res.text();
    const which = provider === "elevenlabs" ? "an ElevenLabs" : "a Sarvam";
    if (/quota_exceeded|insufficient|credits/i.test(body) && res.status !== 422) throw new AiError("paid_quota", `Paid transcription ${res.status}: out of credits. ${body.slice(0, 200)}`);
    if (/missing_permissions/i.test(body)) throw new AiError("paid_key_invalid", `Paid transcription ${res.status}: the key does not have Speech to Text access. ${body.slice(0, 200)}`);
    if (res.status === 401 || res.status === 403) throw new AiError("paid_key_invalid", `Paid transcription ${res.status}: the key is not ${which} key, or it was revoked. ${body.slice(0, 200)}`);
    if (res.status === 402) throw new AiError("paid_quota", `Paid transcription 402: ${body.slice(0, 200)}`);
    if (res.status === 429) throw new AiError("rate_limited", `Paid transcription 429: ${body.slice(0, 200)}`, Math.min(120, Number(res.headers.get("retry-after")) || 20));
    throw new AiError("ai_failed", `Paid transcription ${res.status}: ${body.slice(0, 300)}`);
  }
  const d = await res.json();
  const transcript = provider === "elevenlabs" ? elevenToSegments(d, b.offset, b.duration) : paidToSegments(d, b.offset, b.duration);
  const usage: Usage = { provider: "paid", model, input: 0, cached: 0, output: 0, audio: b.duration };
  c.usage.push(usage);
  await logUsage(c, "transcribe", usage);
  return { ok: true, transcript, language: d?.language_code ?? null };
}

/**
 * A lecture part kept in the teacher's own Google Drive (migration 017, function "drive"): read with a
 * short-lived token made from the teacher's stored permission. Only the caller's own permission is used.
 */
async function driveAudio(c: Ctx, fileId: string): Promise<Blob> {
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const cid = Deno.env.get("GOOGLE_CLIENT_ID");
  const secret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  if (!service || !cid || !secret) throw new AiError("not_found", "This audio is in Google Drive, and Drive is not set up on the server.");
  const me = await fetch(`${c.url}/auth/v1/user`, { headers: { apikey: c.anon, Authorization: c.auth } });
  const uid = me.ok ? (await me.json())?.id : null;
  if (!uid) throw new AiError("unauthorised", "Please sign in again.");
  const r = await fetch(`${c.url}/rest/v1/drive_connections?user_id=eq.${uid}&select=refresh_token`, { headers: { apikey: service, Authorization: `Bearer ${service}` } });
  const row = r.ok ? (await r.json())?.[0] : null;
  if (!row?.refresh_token) throw new AiError("not_found", "This audio is in Google Drive, which is not connected. Connect it on your Profile page.");
  const t = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cid, client_secret: secret, grant_type: "refresh_token", refresh_token: row.refresh_token }),
  });
  const tok = await t.json().catch(() => ({}));
  if (!t.ok || !tok.access_token) throw new AiError("not_found", "Google Drive refused access. Connect it again on your Profile page.");
  const f = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { Authorization: `Bearer ${tok.access_token}` } });
  if (!f.ok) throw new AiError("not_found", `The audio could not be read from Google Drive (${f.status}).`);
  return f.blob();
}

async function transcribeTask(c: Ctx, recordingId: string, idx: number, force: boolean, cleanPath?: string) {
  const rec = await recording(c, recordingId);
  const [seg] = await rest<SegmentRow[]>(c, `lecture_segments?recording_id=eq.${recordingId}&idx=eq.${idx}&select=*`);
  if (!seg || !seg.storage_path) throw new AiError("not_found", "Audio segment not found.");
  if (seg.transcript && !force) {
    await logUsage(c, "transcribe", null);
    return { ok: true, cached: true, transcript: seg.transcript };
  }
  const key = Deno.env.get("GROQ_API_KEY");
  if (!key) throw new AiError("needs_groq", "Transcription needs GROQ_API_KEY (Groq Whisper, free).");

  // A cleaned copy uploaded by the app is used when it sits in the recording's folder in app storage
  // (for audio kept in the teacher's Google Drive, that folder is <course id>/<recording id>/).
  const inDrive = seg.storage_path.startsWith("gdrive:");
  const folder = inDrive ? `${c.courseId}/${recordingId}/` : seg.storage_path.slice(0, seg.storage_path.lastIndexOf("/") + 1);
  const useClean = Boolean(cleanPath && cleanPath.startsWith(folder) && /^[\w./-]+\.mp3$/.test(cleanPath) && !cleanPath.includes(".."));
  let blob: Blob;
  if (!useClean && inDrive) {
    blob = await driveAudio(c, seg.storage_path.slice("gdrive:".length));
  } else {
    const path = useClean ? cleanPath! : seg.storage_path;
    const audio = await fetch(`${c.url}/storage/v1/object/lectures/${path.split("/").map(encodeURIComponent).join("/")}`, {
      headers: { apikey: c.anon, Authorization: c.auth },
    });
    if (!audio.ok) throw new AiError("not_found", `Audio file could not be read (${audio.status}).`);
    blob = await audio.blob();
  }
  if (blob.size > MAX_SEGMENT_BYTES) throw new AiError("too_large", "This audio segment is over 25 MB.");

  const { name: courseName, cos } = await courseInfo(c);
  const topics = await topicTitles(c, rec.topic_ids);
  const form = new FormData();
  const mime = useClean ? "audio/mpeg" : seg.mime;
  const ext = mime.includes("mp4") || mime.includes("m4a") ? "m4a" : mime.includes("mpeg") || mime.includes("mp3") ? "mp3" : mime.includes("wav") ? "wav" : mime.includes("ogg") ? "ogg" : "webm";
  form.append("file", new File([blob], `segment-${idx}.${ext}`, { type: mime }));
  const model = Deno.env.get("GROQ_STT_MODEL") ?? WHISPER_MODEL;
  form.append("model", model);
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");
  form.append("temperature", "0");
  if (rec.language !== "auto") form.append("language", rec.language);
  form.append("prompt", whisperPrompt(courseName, topics, cos.map((x) => x.statement.split(/[,.;:]/)[0] ?? "").slice(0, 6)));

  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 429) {
      const daily = /per day|\bASD\b|audio seconds per day|RPD/i.test(body);
      throw new AiError(daily ? "daily_limit" : "rate_limited", `Groq Whisper 429: ${body.slice(0, 300)}`, daily ? 3600 : Math.min(120, Number(res.headers.get("retry-after")) || 60));
    }
    throw new AiError("ai_failed", `Groq Whisper ${res.status}: ${body.slice(0, 300)}`);
  }
  const d = await res.json();
  const transcript = toLectureSegments(d?.segments ?? [], Number(seg.offset_s) || 0);
  const usage: Usage = { provider: "groq", model, input: 0, cached: 0, output: 0, audio: Number(d?.duration ?? seg.duration_s ?? 0) };
  c.usage.push(usage);
  await logUsage(c, "transcribe", usage);
  await rest(c, `lecture_segments?recording_id=eq.${recordingId}&idx=eq.${idx}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      transcript,
      detected_language: clean(d?.language, 20) || null,
      duration_s: Number(d?.duration ?? seg.duration_s ?? 0),
      transcribed_at: new Date().toISOString(),
      edited: false,
    }),
  });
  return { ok: true, cached: false, transcript, language: d?.language ?? null };
}

// ---- note -------------------------------------------------------------------------------------

async function transcriptOf(c: Ctx, recordingId: string): Promise<{ segs: Seg[]; missing: number[] }> {
  const rows = await rest<SegmentRow[]>(c, `lecture_segments?recording_id=eq.${recordingId}&select=idx,transcript&order=idx`);
  const missing = rows.filter((r) => !r.transcript).map((r) => r.idx);
  return { segs: rows.flatMap((r) => r.transcript ?? []), missing };
}

/** The names of the course's students (through enrolments), to remove them from the transcript. */
async function rosterNames(c: Ctx): Promise<string[]> {
  const rows = await rest<{ students: { name: string } | { name: string }[] | null }[]>(c, `course_enrollments?course_id=eq.${c.courseId}&select=students(name)`);
  return rows.flatMap((r) => (Array.isArray(r.students) ? r.students : r.students ? [r.students] : [])).map((s) => s.name);
}

async function styleOf(c: Ctx): Promise<{ card: string; prefs: StylePrefs }> {
  const rows = await rest<{ card: string; prefs: StylePrefs }[]>(c, "teaching_styles?select=card,prefs");
  return rows[0] ?? { card: "", prefs: {} };
}

async function slidesOf(c: Ctx, materialIds: string[]): Promise<{ id: string; title: string; pages: string[] }[]> {
  const ids = materialIds.filter(isUuid).slice(0, 20);
  if (!ids.length) return [];
  const mats = await rest<{ id: string; title: string; kind: string; note_text: string | null; current_version: number }[]>(
    c,
    `materials?id=in.${inList(ids)}&course_id=eq.${c.courseId}&select=id,title,kind,note_text,current_version`
  );
  const texts = await rest<{ material_id: string; version: number; pages: string[] }[]>(c, `material_texts?material_id=in.${inList(ids)}&select=material_id,version,pages`);
  return mats.flatMap((m) => {
    if (m.kind === "note" && m.note_text) return [{ id: m.id, title: m.title, pages: [m.note_text.slice(0, 20000)] }];
    const t = texts.filter((x) => x.material_id === m.id).sort((a, b) => b.version - a.version)[0];
    return t ? [{ id: m.id, title: m.title, pages: t.pages }] : [];
  });
}

async function noteTask(c: Ctx, b: { recordingId: string; materialIds: string[]; topicIds: string[]; instruction: string; replaceNoteId?: string; figures: FigureMap }) {
  const rec = await recording(c, b.recordingId);
  const { segs, missing } = await transcriptOf(c, rec.id);
  if (missing.length) throw new AiError("not_transcribed", `Transcribe all parts first (missing ${missing.length}).`);
  if (!segs.length) throw new AiError("empty_transcript", "The transcript is empty.");

  const topicIds = b.topicIds.length ? b.topicIds : rec.topic_ids;
  // The file presented in class is always one of the note's sources.
  const materialIds = [...new Set([...(rec.material_id && isUuid(rec.material_id) ? [rec.material_id] : []), ...b.materialIds])].slice(0, 20);
  const [course, topics, style, slides, names] = await Promise.all([
    courseInfo(c),
    topicTitles(c, topicIds),
    styleOf(c),
    slidesOf(c, materialIds),
    rosterNames(c),
  ]);
  const presented = slides.find((x) => x.id === rec.material_id);
  const marks = slideMarks(rec.slide_log, rec.material_id, presented?.pages.length ?? 2);
  const scrubbed = removeNames(transcriptBlock(segs, 30, marks), names);

  const p: Prompt = {
    system: CLASSNOTE_RULES,
    parts: [
      styleBlock(style.card, style.prefs),
      courseBlock(course.code, course.name, course.cos),
      slides.length ? `SLIDES AND FILES SHOWN IN CLASS\n${slidesBlock(slides, 60000, b.figures)}` : "SLIDES AND FILES SHOWN IN CLASS\n(none: the lecture was on the board)",
      `TRANSCRIPT (times are mm:ss from the start of the lecture)\n${scrubbed.text}`,
      noteTaskBlock({ title: rec.title || topics.join(", "), date: rec.lecture_date, courseCode: course.code, topics, instruction: b.instruction }),
    ],
    maxOutput: 16000,
  };
  const r = await ask(c, "classnote", p);
  const checked = checkNote(r.text);
  if (!checked.ok) throw new AiError("ai_failed", checked.reason);
  const placed = attachFigureBoxes(checked.md, b.figures);
  checked.md = placed.md;
  checked.warnings.push(...placed.warnings);

  const row = {
    course_id: c.courseId,
    recording_id: rec.id,
    topic_ids: topicIds.slice(0, 30),
    material_ids: materialIds.filter(isUuid).slice(0, 20),
    instruction: clean(b.instruction, 1000),
    draft_md: checked.md,
    model: r.model,
    updated_at: new Date().toISOString(),
  };
  let saved: { id: string }[];
  if (b.replaceNoteId && isUuid(b.replaceNoteId)) {
    saved = await rest(c, `class_notes?id=eq.${b.replaceNoteId}&course_id=eq.${c.courseId}&status=eq.draft`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify(row),
    });
  } else {
    saved = await rest(c, "class_notes", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) });
  }
  return { ok: true, noteId: saved[0]?.id, markdown: checked.md, warnings: checked.warnings, namesRemoved: scrubbed.removed, model: r.model, figuresCropped: placed.cropped };
}

// ---- mastery check ------------------------------------------------------------------------------

export const MASTERY_RULES = `You write objective practice questions that check whether a student has really read and understood one class note.

RULES
- Every question is a multiple-choice question with exactly four options and exactly one correct option.
- A student can answer only after reading the note: ask about the ideas, reasoning, conditions, steps and worked results in it. Do not ask for trivia, page numbers, or things the note does not say.
- Mix the levels: about 40% remember/understand, 40% apply (small calculations, choosing the right method, reading a figure described in the note), 20% analyse (why, what changes if, which is wrong).
- Plausible wrong options: the common mistakes a student really makes. Never "all of the above" or "none of the above". Do not make the correct option always the longest. Spread the correct option across A, B, C and D.
- Every question stands alone: do not refer to "the note", "the text", "Figure 2.3" or "above". Write any formula in plain text (for example H(z) = 1/(1 - a z^-1)).
- Each question has one spare version that tests the SAME idea in a different way (different numbers, different wording, different angle), for a student who got it wrong the first time. A spare version must not be a copy with the options shuffled.
- The explanation is one or two sentences saying why the correct option is right.
- Write in the language of the note.`;

export interface MasteryQ {
  slot: number;
  variant: number;
  text: string;
  options: string[];
  correct: number;
  explanation: string;
  bloom: number;
}

/** Checks the AI's questions: drops broken ones, never trusts the model's shape. */
export function checkMastery(raw: string, firstSlot: number, count: number): { ok: true; qs: MasteryQ[] } | { ok: false; reason: string } {
  let d: unknown;
  try {
    d = JSON.parse(raw.replace(/^```(?:json)?|```$/g, "").trim());
  } catch {
    return { ok: false, reason: "The AI did not return questions in the expected form." };
  }
  const list = Array.isArray(d) ? d : Array.isArray((d as { questions?: unknown })?.questions) ? (d as { questions: unknown[] }).questions : null;
  if (!list) return { ok: false, reason: "The AI did not return a list of questions." };
  const out: MasteryQ[] = [];
  const seen = new Set<string>();
  const one = (x: unknown, slot: number, variant: number) => {
    const o = x as { text?: unknown; options?: unknown; correct?: unknown; explanation?: unknown; bloom?: unknown };
    const text = clean(o?.text, 1100);
    const options = Array.isArray(o?.options) ? o.options.map((t) => clean(t, 400)) : [];
    const correct = Number(o?.correct);
    if (text.length < 8 || options.length !== 4 || options.some((t) => !t) || new Set(options.map((t) => t.toLowerCase())).size !== 4) return;
    if (!Number.isInteger(correct) || correct < 0 || correct > 3) return;
    if (/all of the above|none of the above/i.test(options.join(" "))) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const bl = Number(o?.bloom);
    out.push({ slot, variant, text, options, correct, explanation: clean(o?.explanation, 1100), bloom: Number.isInteger(bl) && bl >= 1 && bl <= 6 ? bl : 2 });
  };
  list.slice(0, count).forEach((item, i) => {
    const it = item as { versions?: unknown };
    const vs = Array.isArray(it?.versions) ? it.versions : [item];
    vs.slice(0, 3).forEach((v, k) => one(v, firstSlot + i, k));
  });
  // A slot needs its first question; spare versions are optional.
  const slots = new Set(out.filter((q) => q.variant === 0).map((q) => q.slot));
  const kept = out.filter((q) => slots.has(q.slot));
  if (slots.size < Math.ceil(count * 0.7)) return { ok: false, reason: `Only ${slots.size} of ${count} questions were usable.` };
  return { ok: true, qs: kept };
}

/** The note's own practice questions (the section "## Practice questions"), without their CO/BL tags. */
export function practiceQuestions(md: string): string[] {
  const m = md.match(/^##\s+Practice questions\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im);
  if (!m) return [];
  return m[1]!
    .split("\n")
    .map((l) => l.match(/^\s*\d+[.)]\s+(.+)$/)?.[1] ?? "")
    .map((l) => l.replace(/\*\*\[[^\]]*\]\*\*/g, "").replace(/\[CO\d[^\]]*\]/g, "").trim())
    .filter((l) => l.length > 8)
    .slice(0, 8);
}

const STALE_MS = 6 * 60 * 1000;

async function masteryTask(c: Ctx, b: { noteId: string; force: boolean }) {
  const notes = await rest<{ id: string; draft_md: string; approved_md: string | null; topic_ids: string[] }[]>(
    c,
    `class_notes?id=eq.${b.noteId}&course_id=eq.${c.courseId}&select=id,draft_md,approved_md,topic_ids`
  );
  const note = notes[0];
  if (!note) throw new AiError("not_found", "The class note was not found.");
  const md = (note.approved_md ?? note.draft_md).slice(0, 60000);

  const existing = await rest<{ id: string; status: string }[]>(c, `mastery_sets?class_note_id=eq.${note.id}&select=id,status`);
  const had = existing[0];
  if (had && had.status !== "failed" && !b.force) return { ok: true, setId: had.id, reused: true };
  if (had) {
    const started = await rest<{ id: string }[]>(c, `mastery_attempts?set_id=eq.${had.id}&select=id&limit=1`);
    if (started.length) throw new AiError("students_started", "Students have already started this check, so its questions cannot be replaced. Switch it off instead.");
  }

  const [course, topics] = await Promise.all([courseInfo(c), topicTitles(c, note.topic_ids)]);
  const title = (topics.join(", ") || course.name || "Class note").slice(0, 200);
  const now = new Date().toISOString();

  // Only one run at a time per note: the row is taken by moving it to "generating"; a run that
  // started more than a few minutes ago is treated as dead.
  let setId: string;
  if (had) {
    const cutoff = encodeURIComponent(new Date(Date.now() - STALE_MS).toISOString());
    const took = await rest<{ id: string }[]>(c, `mastery_sets?id=eq.${had.id}&or=(status.neq.generating,updated_at.lt.${cutoff})`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ status: "generating", error: null, title, topic_ids: note.topic_ids.slice(0, 30), updated_at: now }),
    });
    if (!took.length) throw new AiError("busy", "The questions for this note are already being written. Wait a minute and refresh.");
    setId = had.id;
    await rest(c, `mastery_questions?set_id=eq.${setId}`, { method: "DELETE" });
  } else {
    try {
      const made = await rest<{ id: string }[]>(c, "mastery_sets", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ course_id: c.courseId, class_note_id: note.id, topic_ids: note.topic_ids.slice(0, 30), title, status: "generating" }),
      });
      setId = made[0]!.id;
    } catch (e) {
      if (/db 409/.test(e instanceof Error ? e.message : "")) throw new AiError("busy", "The questions for this note are already being written. Wait a minute and refresh.");
      throw e;
    }
  }

  try {
    const own = practiceQuestions(md);
    const p: Prompt = {
      system: MASTERY_RULES,
      parts: [
        courseBlock(course.code, course.name, course.cos),
        `CLASS NOTE\n${md}`,
        `TASK\nWrite exactly 20 questions that together cover the whole note, in the order the ideas appear. ${
          own.length
            ? `The note already has ${own.length} practice question${own.length === 1 ? "" : "s"} that students saw. Turn each of them into one of the 20 (keep the idea; give it four options), as the first ${own.length} question${own.length === 1 ? "" : "s"}, then write the rest so all parts of the note are covered:\n${own.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n`
            : ""
        }For each question give two versions of the same idea: the question and one spare.\nReply only as JSON: {"questions":[{"versions":[{"text":"...","options":["...","...","...","..."],"correct":0,"explanation":"...","bloom":2},{...the spare version...}]}]}. "correct" is the index 0 to 3 of the right option.`,
      ],
      json: true,
      maxOutput: 16000,
    };
    const r = await ask(c, "mastery", p);
    const checked = checkMastery(r.text, 1, 20);
    if (!checked.ok) throw new AiError("ai_failed", checked.reason);
    const rows = checked.qs.map((q) => ({ set_id: setId, slot: q.slot, variant: q.variant, text: q.text, options: q.options, correct_index: q.correct, explanation: q.explanation, bloom_level: q.bloom }));
    // Saved so that a repeat of the same slot replaces it and never collides.
    await rest(c, "mastery_questions?on_conflict=set_id,slot,variant", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) });
    const slotCount = new Set(checked.qs.filter((q) => q.variant === 0).map((q) => q.slot)).size;
    // A new check waits as a draft until the teacher releases it to students.
    await rest(c, `mastery_sets?id=eq.${setId}`, { method: "PATCH", body: JSON.stringify({ status: "draft", error: null, model: r.model, updated_at: new Date().toISOString() }) });
    return { ok: true, setId, questions: slotCount, versions: checked.qs.length, title, fromNote: Math.min(own.length, slotCount) };
  } catch (e) {
    await rest(c, `mastery_sets?id=eq.${setId}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 500), updated_at: new Date().toISOString() }),
    }).catch(() => undefined);
    throw e;
  }
}

// ---- style --------------------------------------------------------------------------------------

async function styleTask(c: Ctx, mode: "draft" | "update") {
  const style = await styleOf(c);
  if (mode === "draft") {
    const recs = await rest<{ id: string }[]>(c, `lecture_recordings?course_id=eq.${c.courseId}&select=id&order=lecture_date.desc&limit=3`);
    const names = await rosterNames(c);
    let evidence = "";
    for (const r of recs) {
      const { segs } = await transcriptOf(c, r.id);
      const t = removeNames(transcriptBlock(segs, 60), names).text;
      evidence += `\n--- LECTURE ---\n${t.slice(0, 12000)}`;
      if (evidence.length > 30000) break;
    }
    if (!evidence.trim()) throw new AiError("empty_transcript", "Transcribe at least one lecture first.");
    const r = await ask(c, "style", {
      system: STYLE_RULES,
      parts: [styleBlock(style.card, style.prefs), `TRANSCRIPTS OF THIS TEACHER'S LECTURES${evidence}`, "TASK\nWrite the style card."],
      maxOutput: 2000,
    });
    return { ok: true, card: clean(r.text, 4000), changes: [] as string[] };
  }
  const notes = await rest<{ draft_md: string; approved_md: string | null }[]>(
    c,
    `class_notes?course_id=eq.${c.courseId}&status=eq.approved&select=draft_md,approved_md&order=approved_at.desc&limit=5`
  );
  const edits = notes
    .filter((n) => n.approved_md && n.approved_md !== n.draft_md)
    .map((n, i) => `--- NOTE ${i + 1}: lines the teacher removed (-) and added (+) ---\n${editSummary(n.draft_md, n.approved_md!)}`)
    .join("\n");
  if (!edits) return { ok: true, card: style.card, changes: [] as string[], nothing: true };
  const r = await ask(c, "style", {
    system: STYLE_RULES,
    parts: [
      styleBlock(style.card, style.prefs),
      `THE TEACHER'S EDITS OF RECENT AI DRAFTS\n${edits}`,
      'TASK\nPropose an updated style card that would have produced the approved versions. Reply as JSON: {"card": "<the full updated card>", "changes": ["<one short sentence per change>"]}.',
    ],
    json: true,
    maxOutput: 2500,
  });
  try {
    const d = JSON.parse(r.text.replace(/^```(?:json)?|```$/g, "").trim());
    return { ok: true, card: clean(d.card, 4000), changes: (Array.isArray(d.changes) ? d.changes : []).map((x: unknown) => clean(x, 300)).slice(0, 10) };
  } catch {
    throw new AiError("ai_failed", "The style proposal could not be read.");
  }
}

// ---- handler ------------------------------------------------------------------------------------

function summarise(u: Usage[]) {
  return u.reduce(
    (a, x) => ({ calls: a.calls + 1, input: a.input + x.input, cached: a.cached + x.cached, output: a.output + x.output, audioSeconds: a.audioSeconds + (x.audio ?? 0) }),
    { calls: 0, input: 0, cached: 0, output: 0, audioSeconds: 0 }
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
  if (!isUuid(courseId)) return json({ ok: false, error: "bad_request" }, 400);
  const c: Ctx = { url, anon, auth, courseId, usage: [], route: FREE_ROUTE };

  try {
    const mine = await rest<boolean>(c, "rpc/is_course_teacher", { method: "POST", body: JSON.stringify({ p_course: courseId }) });
    if (mine !== true) return json({ ok: false, error: "teachers_only" }, 403);
  } catch {
    return json({ ok: false, error: "teachers_only" }, 403);
  }

  const ids = (v: unknown, max: number) => (Array.isArray(v) ? v : []).map((x) => clean(x, 64)).filter(Boolean).slice(0, max);
  // Only the AI-written steps are metered; recording, transcription and the provider check stay free of credits.
  const ctask = body.task === "note" ? "class_note" : body.task === "mastery" ? "class_mastery" : body.task === "style" ? "class_style" : "";
  let gate: Gate | null = null;
  if (ctask) {
    const g = await gateBegin(await gateUser(url, anon, auth), ctask, 1);
    if (!g.ok) return json({ ok: false, error: g.error, message: g.message, needed: g.needed, balance: g.balance }, 402);
    gate = g;
    c.route = g.steps;
  }
  const finish = async (ok: boolean) => {
    if (gate) await gateEnd(gate, ok, c.usage);
    gate = null;
  };
  try {
    if (body.task === "transcribe") {
      const recordingId = clean(body.recordingId, 64);
      const idx = Number(body.idx);
      if (!isUuid(recordingId) || !Number.isInteger(idx) || idx < 0 || idx > 59) return json({ ok: false, error: "bad_request" }, 400);
      const cleanPath = typeof body.cleanPath === "string" ? clean(body.cleanPath, 300) : undefined;
      const r = await transcribeTask(c, recordingId, idx, body.force === true, cleanPath);
      return json({ ...r, usage: summarise(c.usage) });
    }
    if (body.task === "paid-chunk") {
      const recordingId = clean(body.recordingId, 64);
      const idx = Number(body.idx);
      const offset = Number(body.offset);
      const duration = Number(body.duration);
      const audio = typeof body.audio === "string" ? body.audio : "";
      if (!isUuid(recordingId) || !Number.isInteger(idx) || idx < 0 || idx > 59 || !(offset >= 0) || !(duration > 0) || duration > PAID_MAX_SECONDS || !audio)
        return json({ ok: false, error: "bad_request" }, 400);
      const r = await paidChunkTask(c, { recordingId, idx, offset, duration, audio });
      return json({ ...r, usage: summarise(c.usage) });
    }
    if (body.task === "providers") {
      return json({ ok: true, free: Boolean(Deno.env.get("GROQ_API_KEY")), paid: Boolean(Deno.env.get("PAID_TRANSCRIPTION_API_KEY")) });
    }
    if (body.task === "note") {
      const recordingId = clean(body.recordingId, 64);
      if (!isUuid(recordingId)) {
        await finish(false);
        return json({ ok: false, error: "bad_request" }, 400);
      }
      const r = await noteTask(c, {
        recordingId,
        materialIds: ids(body.materialIds, 20),
        topicIds: ids(body.topicIds, 30),
        instruction: clean(body.instruction, 1000),
        replaceNoteId: body.replaceNoteId ? clean(body.replaceNoteId, 64) : undefined,
        figures: cleanFigures(body.figures),
      });
      await finish(r.ok);
      return json({ ...r, usage: summarise(c.usage) });
    }
    if (body.task === "mastery") {
      const noteId = clean(body.noteId, 64);
      if (!isUuid(noteId)) {
        await finish(false);
        return json({ ok: false, error: "bad_request" }, 400);
      }
      const r = await masteryTask(c, { noteId, force: body.force === true });
      await finish(r.ok);
      return json({ ...r, usage: summarise(c.usage) });
    }
    if (body.task === "style") {
      const r = await styleTask(c, body.mode === "update" ? "update" : "draft");
      await finish(r.ok);
      return json({ ...r, usage: summarise(c.usage) });
    }
    return json({ ok: false, error: "bad_request" }, 400);
  } catch (e) {
    await finish(false);
    let code = e instanceof AiError ? e.code : "ai_failed";
    const wait = e instanceof AiError ? e.retryAfter : undefined;
    const daily = code === "daily_limit";
    const status =
      code === "ai_not_configured" || code === "needs_groq" || code === "needs_gemini" || code === "paid_not_configured" ? 503
      : code === "paid_key_invalid" || code === "paid_quota" ? 402
      : code === "rate_limited" || code === "daily_limit" ? 429
      : code === "not_found" ? 404
      : code === "busy" || code === "students_started" ? 409
      : code === "not_transcribed" || code === "empty_transcript" || code === "too_large" || code === "bad_audio" ? 422
      : 502;
    if (code === "daily_limit" || (code === "rate_limited" && (wait ?? 0) > 120)) code = "ai_busy";
    return json(
      { ok: false, error: code, message: code === "ai_busy" || code === "rate_limited" ? busyText(wait, daily) : undefined, retryAfter: wait, detail: (e instanceof Error ? e.message : String(e)).slice(0, 600), usage: summarise(c.usage) },
      status
    );
  }
}

if (typeof Deno !== "undefined") Deno.serve(handler);
