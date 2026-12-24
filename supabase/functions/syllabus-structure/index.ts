// Supabase Edge Function: syllabus-structure
//
// Turns raw syllabus text (from PDF, OCR, Word or paste) into the syllabus's own structure:
// course, modules in order with hours, topics under each module, and Course Outcomes (3.10).
// Uses only free AI: Gemini (default) with Groq as fallback (5.4). Syllabus text is teaching
// material, so it may go to Gemini (AI-6); no student data is ever sent.
//
// Secrets (Supabase → Edge Functions → Secrets): GEMINI_API_KEY (required unless GROQ_API_KEY is
// set), GROQ_API_KEY (optional fallback), GEMINI_MODEL, GROQ_MODEL (optional overrides).
// The keys are created without any billing account (zero-cost rules ZC-1, ZC-2).
//
// This single file is also imported by the app's unit tests: everything below the
// "Deno only" line runs only inside Supabase.

export interface StructuredTopic {
  title: string;
  hours: number | null;
}
export interface StructuredModule {
  label: string;
  title: string;
  hours: number | null;
  topics: StructuredTopic[];
}
export type ReferenceKind = "text" | "reference" | "link";
export interface StructuredReference {
  kind: ReferenceKind;
  citation: string;
}

export interface StructuredSyllabus {
  courseCode: string;
  courseTitle: string;
  modules: StructuredModule[];
  courseOutcomes: { code: string; statement: string }[];
  references: StructuredReference[];
  notes: string;
}

/**
 * The hours of a module are a budget the syllabus fixes. Topics usually outnumber them, so topics are combined (their names joined with "; ")
 * until they fit, or the hours are shared out when there are fewer topics than hours. Topics that already carry their own stated hours are left alone.
 * (The same logic is in src/lib/syllabus-hours.ts for the app; this file must stay one self-contained piece.)
 */
export function fitModuleHours(moduleHours: number | null, input: { title: string; hours: number | null }[]): { title: string; hours: number | null }[] {
  const H = moduleHours !== null && Number.isFinite(moduleHours) ? Math.round(moduleHours) : 0;
  let topics = input;
  if (H <= 0 || topics.length === 0) return topics;
  const stated = topics.reduce((n, t) => n + (t.hours ?? 0), 0);
  if (topics.every((t) => t.hours !== null) && stated === H) return topics; // the syllabus (or the model) already adds up
  topics = topics.map((t) => ({ title: t.title, hours: null })); // anything else is not trusted: re-fit to the module's hours
  const N = topics.length;
  if (N > H) {
    const out: { title: string; hours: number | null }[] = [];
    const base = Math.floor(N / H);
    let extra = N % H;
    let i = 0;
    for (let g = 0; g < H; g++) {
      const size = base + (extra-- > 0 ? 1 : 0);
      out.push({ title: topics.slice(i, i + size).map((t) => t.title).join("; "), hours: 1 });
      i += size;
    }
    return out;
  }
  const base = Math.floor(H / N);
  let extra = H % N;
  return topics.map((t) => ({ title: t.title, hours: base + (extra-- > 0 ? 1 : 0) }));
}

export const MAX_INPUT_CHARS = 60000;

export const SYSTEM_PROMPT = `You convert university course syllabus text into structured JSON for a teacher.
The text may come from OCR and may contain line-break errors, page headers, footers, page numbers,
tables flattened into lines, and several courses one after another.

Rules:
1. If a course code or course title is given, extract ONLY that course's syllabus. Ignore all other courses. If the given code does not appear in the text but the text holds exactly one course (for example a laboratory paper whose own code differs), extract that one course and say so in "notes".
2. Keep the syllabus's own order and its own module/unit names (e.g. "Module 1", "Unit II", "Module III").
3. A topic is a teachable item listed under a module. Split long lines into separate topics at semicolons,
   commas between distinct concepts, or full stops, but keep a concept and its qualifier together
   (e.g. "FIR filter design using windowing methods" is one topic). Do not invent topics. Rule 4c may then combine them again.
4. Module hours: the lecture hours or "L" stated for the module (e.g. "8L", "(8 hours)", "8 Hrs"); null if not stated.
   Topic hours only if the syllabus states hours for that topic, else null.
4c. LECTURE HOURS ARE A BUDGET. When a module states its hours (for example "[6]", "8L", "(10 hours)"), the hours of its topics must add up to EXACTLY that number, never more. A module usually lists more concepts than it has hours, so combine related concepts that one lecture period can cover into ONE topic entry (join their names with "; "), until there are no more entries than hours; then give each entry its hours (1 for a normal period, 2 or more for a heavy one) so that the total equals the module's hours. Keep every concept of the syllabus in some entry; combine, never drop. Example: a module of 6 hours listing 10 concepts becomes 6 entries of 1 hour, each holding one or two related concepts. Before answering, add up each module's topic hours and regroup if the sum is not the module's hours. If a module states no hours, give its topics hours null.
4b. Follow the syllabus's own structure; institutes differ. If it has modules, units or groups (a sub-heading such as "Experiments using discrete components" counts as a group), use them as modules. If it has none (for example a laboratory paper with only a "List of experiments"), return exactly ONE module whose label and title are both empty strings, holding every item as a topic. Never invent a module name. A numbered experiment or lesson is a topic; keep its number out of the title.
5. Never treat these as topics: course code/title lines, credit/contact-hour tables (L-T-P), prerequisites,
   course objectives, text books, reference books, assessment schemes, page headers/footers, university names.
6. Course Outcomes: the numbered outcomes (CO1, CO2, … or "On completion, students will be able to: 1. …").
   Give each a code CO1, CO2, … in order and the statement starting with its action verb. Empty list if none.
   Outcomes written with the course code, such as "ECE2151.1." or "EC2151.2", are CO1, CO2 and so on. If the text lists course outcomes twice (a repeated heading), use each outcome once.
6b. References: near the end of a syllabus, text books, reference books and web links or online courses (NPTEL, SWAYAM, websites) are listed. Return each as an entry of "references": kind "text" for text books, "reference" for reference books, "link" for web pages and online courses; "citation" is that one entry complete and as printed (authors, title, edition, publisher, year, or the web address), with line breaks repaired. Leave out the headings and numbering. Empty list if there are none. They are never topics.
7. Fix obvious OCR errors in words (e.g. "Z-transfonn" -> "Z-transform") but do not change meaning.
8. "notes": one short sentence about anything the teacher should check (e.g. "Hours for Module 3 not stated").
Return only JSON matching the schema.`;

export function buildUserPrompt(text: string, courseCode?: string, courseTitle?: string): string {
  const target = [courseCode && `course code ${courseCode}`, courseTitle && `title "${courseTitle}"`].filter(Boolean).join(", ");
  return `${target ? `Extract the syllabus of the course with ${target}.` : "Extract the syllabus."}\n\nSYLLABUS TEXT:\n"""\n${text.slice(0, MAX_INPUT_CHARS)}\n"""`;
}

/** The request when the syllabus is the attached PDF itself (read by the model directly, with no OCR step in between). */
export function buildPdfPrompt(courseCode?: string, courseTitle?: string): string {
  const target = [courseCode && `course code ${courseCode}`, courseTitle && `title "${courseTitle}"`].filter(Boolean).join(", ");
  return `${target ? `Extract the syllabus of the course with ${target}` : "Extract the syllabus"} from the attached PDF. Read the pages as they are, including scanned pages and tables.`;
}

/** The largest PDF accepted, as base64 characters (about 6 MB of file). */
export const MAX_PDF_BASE64 = 8_400_000;
export const isPdfBase64 = (b: unknown): b is string => typeof b === "string" && b.length > 100 && b.length <= MAX_PDF_BASE64 && b.startsWith("JVBER") && /^[A-Za-z0-9+/=]+$/.test(b);

/** JSON schema in the OpenAPI subset that Gemini's responseSchema accepts. */
export const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    courseCode: { type: "STRING" },
    courseTitle: { type: "STRING" },
    modules: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          label: { type: "STRING" },
          title: { type: "STRING" },
          hours: { type: "NUMBER", nullable: true },
          topics: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: { title: { type: "STRING" }, hours: { type: "NUMBER", nullable: true } },
              required: ["title"],
            },
          },
        },
        required: ["label", "title", "topics"],
      },
    },
    references: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { kind: { type: "STRING", enum: ["text", "reference", "link"] }, citation: { type: "STRING" } },
        required: ["kind", "citation"],
      },
    },
    courseOutcomes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { code: { type: "STRING" }, statement: { type: "STRING" } },
        required: ["code", "statement"],
      },
    },
    notes: { type: "STRING" },
  },
  required: ["courseCode", "courseTitle", "modules", "courseOutcomes", "notes"],
};

const clean = (v: unknown, max = 300) =>
  String(v ?? "")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const hoursOf = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 && n <= 200 ? Math.round(n) : null;
};

/** Validate and tidy the model's JSON so the app only ever receives well-formed data. */
export function normaliseStructure(raw: unknown): StructuredSyllabus {
  const r = (raw ?? {}) as Record<string, unknown>;
  const arr = Array.isArray(r.modules) ? r.modules : [];
  const modules: StructuredModule[] = arr
    .slice(0, 30)
    .map((m, i) => {
      const mm = (m ?? {}) as Record<string, unknown>;
      const topics = (Array.isArray(mm.topics) ? mm.topics : [])
        .slice(0, 80)
        .map((t) => (typeof t === "string" ? { title: t, hours: null } : (t as Record<string, unknown>)))
        .map((t) => ({ title: clean(t.title), hours: hoursOf(t.hours) }))
        .filter((t) => t.title.length >= 3);
      const moduleHours = hoursOf(mm.hours);
      return {
        label: clean(mm.label, 40) || (arr.length === 1 && !clean(mm.title, 200) ? "" : `Module ${i + 1}`),
        title: clean(mm.title, 200),
        hours: moduleHours,
        topics: fitModuleHours(moduleHours, topics),
      };
    })
    .filter((m) => m.topics.length > 0);

  const courseOutcomes = (Array.isArray(r.courseOutcomes) ? r.courseOutcomes : [])
    .slice(0, 20)
    .map((c, i) => {
      const cc = (c ?? {}) as Record<string, unknown>;
      const code = clean(cc.code, 10).replace(/\s+/g, "").toUpperCase();
      return { code: /^CO\d{1,2}$/.test(code) ? code : `CO${i + 1}`, statement: clean(cc.statement, 400) };
    })
    .filter((c) => c.statement.length >= 8);

  const references: StructuredReference[] = (Array.isArray(r.references) ? r.references : [])
    .slice(0, 40)
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const kind: ReferenceKind = o.kind === "text" || o.kind === "link" ? o.kind : "reference";
      return { kind, citation: clean(o.citation, 500) };
    })
    .filter((x) => x.citation.length >= 8);

  return {
    courseCode: clean(r.courseCode, 30),
    courseTitle: clean(r.courseTitle, 200),
    modules,
    courseOutcomes,
    references,
    notes: clean(r.notes, 300),
  };
}

/** Pull a JSON object out of a model reply (tolerates code fences or leading text). */
export function parseModelJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
  try {
    return JSON.parse(t);
  } catch {
    const s = t.indexOf("{");
    const e = t.lastIndexOf("}");
    if (s >= 0 && e > s) return JSON.parse(t.slice(s, e + 1));
    throw new Error("The AI reply was not JSON.");
  }
}

// ----------------------------------------------------------------------------------------------
// Deno only (Supabase Edge Runtime)
// ----------------------------------------------------------------------------------------------
declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Promise<Response>): void };

/** Map COs to topics (3.10.3): the AI proposes, the teacher checks and changes by clicking. */
export const CO_MAP_PROMPT = `You map an engineering course's topics to its Course Outcomes (COs), as a teacher would for NBA.
For EVERY topic, check EVERY CO in turn and ask: does a student need this topic to achieve this CO?
Rate each CO the topic serves: 3 = the CO is mainly about this topic; 2 = the topic is clearly needed for the CO
(for example a concept CO and the CO that applies, analyses or designs with that concept); 1 = only a slight link.
Do not stop at the first match: a topic commonly serves two or more COs. Give a single CO only when no other CO
really uses the topic. Do not give every CO to every topic either. Use only the CO codes given; every topic gets at
least one CO rated 2 or 3. Follow the teacher's instruction if one is given.
Reply with JSON only: {"map": [{"t": <topic number>, "co": [{"c": "CO1", "w": 3}, {"c": "CO3", "w": 2}]}]}`;

export interface CoMapInput {
  topics: { title: string; module?: string }[];
  cos: { code: string; statement: string }[];
  instruction?: string;
}

export function buildCoMapPrompt(i: CoMapInput): string {
  const cos = i.cos.map((c) => `${clean(c.code, 10)}: ${clean(c.statement, 300)}`).join("\n");
  const topics = i.topics.map((t, n) => `${n + 1}. ${t.module ? `[${clean(t.module, 80)}] ` : ""}${clean(t.title, 200)}`).join("\n");
  return [`COURSE OUTCOMES\n${cos}`, `TOPICS\n${topics}`, i.instruction ? `TEACHER'S INSTRUCTION\n${clean(i.instruction, 600)}` : ""].filter(Boolean).join("\n\n");
}

/**
 * Keep only valid topic numbers and known CO codes. Each CO comes rated 1–3 ({"c","w"}); a topic keeps
 * every CO rated 2 or 3, strongest first (if all are rated 1, the strongest one). Plain codes count as 3.
 */
export function normaliseCoMap(raw: unknown, topicCount: number, codes: string[]): Record<number, string[]> {
  const known = new Map(codes.map((c) => [c.toUpperCase().replace(/\s+/g, ""), c]));
  const out: Record<number, string[]> = {};
  const list = (raw as { map?: unknown })?.map;
  if (!Array.isArray(list)) return out;
  for (const e of list) {
    const t = Number((e as { t?: unknown })?.t);
    if (!Number.isInteger(t) || t < 1 || t > topicCount) continue;
    const given = (e as { co?: unknown })?.co ?? [];
    const best = new Map<string, number>();
    for (const item of Array.isArray(given) ? given : [given]) {
      const obj = item !== null && typeof item === "object" ? (item as { c?: unknown; co?: unknown; w?: unknown }) : null;
      const code = known.get(String(obj ? (obj.c ?? obj.co) : item).toUpperCase().replace(/\s+/g, ""));
      if (!code) continue;
      const w = obj ? Math.min(3, Math.max(1, Math.round(Number(obj.w)) || 2)) : 3;
      best.set(code, Math.max(best.get(code) ?? 0, w));
    }
    const ranked = [...best.entries()].sort((a, b) => b[1] - a[1]);
    const kept = ranked.filter(([, w]) => w >= 2).map(([c]) => c);
    if (kept.length) out[t - 1] = kept;
    else if (ranked[0]) out[t - 1] = [ranked[0][0]];
  }
  return out;
}

/** Map COs to POs and PSOs (the course articulation matrix, 3.10.3): the AI proposes, the teacher checks. */
export const ARTICULATION_PROMPT = `You fill the course articulation matrix of an engineering course for NBA accreditation.
Work through the Course Outcomes (COs) one at a time. For each CO, read EVERY Programme Outcome (PO) and Programme Specific
Outcome (PSO) in the list, in order, and decide whether achieving the CO helps develop it. Do not stop after the first few:
the later outcomes (tools, society, environment, ethics, teamwork, communication, project management, lifelong learning) are
read just as carefully as the first ones.
Rate 3 = substantial (the CO is mainly about this outcome), 2 = moderate, 1 = slight but real. A weak link still gets a 1; leave
an outcome out only when the CO does not touch it at all.
Match the wording: compare what the CO makes a student able to do (its action verb, its subject, and the topics listed under
it) with what each outcome describes, and judge from those texts. Where a CO or its topics are analysis, design, circuits,
devices or systems that an engineer today works out with simulation or software (circuit simulators such as SPICE, MATLAB,
CAD and EDA tools, measurement and design tools), give the "modern tool usage" outcome at least a 1 or 2. Where the CO applies
knowledge to practical devices and products, give the society, safety, environment or sustainability outcomes a 1. Where a CO
needs reading, explaining or documenting results, give communication a 1; where it asks for independent study of new devices or
techniques, give lifelong learning a 1. Recall and understanding COs rarely earn 3 on design, investigation or ethics outcomes;
COs that apply, analyse, design or evaluate do.
Spread the ratings honestly: use 3 sparingly, only where the CO is clearly central; most links are 2 or 1. A CO normally maps to
3 to 7 outcomes, never more than 8, and the whole matrix should reach the higher-numbered POs and the PSOs wherever the wording
supports it, instead of stopping at the first few.
Use only the codes given. Follow the teacher's instruction if one is given.
Reply with JSON only: {"map": [{"co": "CO1", "po": [{"p": "PO1", "w": 3}, {"p": "PO5", "w": 2}, {"p": "PSO2", "w": 1}]}]}`;

export interface ArticulationInput {
  cos: { code: string; statement: string; topics?: string[] }[];
  pos: { code: string; statement: string }[];
  instruction?: string;
}

export function buildArticulationPrompt(i: ArticulationInput): string {
  const cos = i.cos
    .map((c) => `${clean(c.code, 10)}: ${clean(c.statement, 300)}${c.topics?.length ? ` (topics: ${c.topics.slice(0, 8).map((t) => clean(t, 80)).join("; ")})` : ""}`)
    .join("\n");
  const pos = i.pos.map((p) => `${clean(p.code, 10)}: ${clean(p.statement, 260)}`).join("\n");
  return [`COURSE OUTCOMES\n${cos}`, `PROGRAMME OUTCOMES AND PSOs\n${pos}`, i.instruction ? `TEACHER'S INSTRUCTION\n${clean(i.instruction, 600)}` : ""].filter(Boolean).join("\n\n");
}

/** Keep known codes and strengths 1–3; at most 8 outcomes per CO, strongest first. Returns CO code → PO code → strength. */
export function normaliseArticulation(raw: unknown, coCodes: string[], poCodes: string[]): Record<string, Record<string, number>> {
  const norm = (c: unknown) => String(c).toUpperCase().replace(/\s+/g, "");
  const cos = new Map(coCodes.map((c) => [norm(c), c]));
  const pos = new Map(poCodes.map((c) => [norm(c), c]));
  const out: Record<string, Record<string, number>> = {};
  const list = (raw as { map?: unknown })?.map;
  if (!Array.isArray(list)) return out;
  for (const e of list) {
    const co = cos.get(norm((e as { co?: unknown })?.co));
    if (!co) continue;
    const given = (e as { po?: unknown })?.po;
    const best = new Map<string, number>();
    for (const item of Array.isArray(given) ? given : []) {
      const o = item as { p?: unknown; w?: unknown };
      const po = pos.get(norm(o?.p));
      const w = Math.round(Number(o?.w));
      if (!po || !Number.isFinite(w) || w < 1) continue;
      best.set(po, Math.min(3, Math.max(best.get(po) ?? 0, w)));
    }
    const kept = [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (kept.length) out[co] = { ...(out[co] ?? {}), ...Object.fromEntries(kept) };
  }
  return out;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/** Longest wait for one AI answer before the next provider is tried. Without a limit a slow answer can hold the teacher for minutes. */
const AI_TIMEOUT_MS = 40000;

async function callGemini(key: string, model: string, user: string, pdf?: string): Promise<unknown> {
  // Structuring text needs no step-by-step reasoning; switching "thinking" off is what makes the answer fast and steady.
  const post = (thinkingOff: boolean) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: AbortSignal.timeout(pdf ? AI_TIMEOUT_MS * 2 : AI_TIMEOUT_MS),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: "user", parts: [...(pdf ? [{ inlineData: { mimeType: "application/pdf", data: pdf } }] : []), { text: user }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA, ...(thinkingOff ? { thinkingConfig: { thinkingBudget: 0 } } : {}) },
      }),
    });
  let res = await post(true);
  if (res.status === 400) res = await post(false); // a model that cannot switch thinking off
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  return parseModelJson(text);
}

async function callGroq(key: string, model: string, user: string): Promise<unknown> {
  const post = (low: boolean) => fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    body: JSON.stringify({
      model,
      ...(low && /gpt-oss/.test(model) ? { reasoning_effort: "low" } : {}),
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `${SYSTEM_PROMPT}\nJSON shape: {"courseCode": string, "courseTitle": string, "modules": [{"label": string, "title": string, "hours": number|null, "topics": [{"title": string, "hours": number|null}]}], "courseOutcomes": [{"code": string, "statement": string}], "references": [{"kind": "text"|"reference"|"link", "citation": string}], "notes": string}`,
        },
        { role: "user", content: user },
      ],
    }),
  });
  let res = await post(true);
  if (res.status === 400) res = await post(false);
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return parseModelJson(data?.choices?.[0]?.message?.content ?? "");
}

async function askJson(system: string, user: string): Promise<{ raw: unknown; provider: string }> {
  const geminiKey = Deno.env.get("GEMINI_API_KEY");
  const groqKey = Deno.env.get("GROQ_API_KEY");
  if (!geminiKey && !groqKey) throw Object.assign(new Error("no keys"), { code: "ai_not_configured" });
  const errors: string[] = [];
  if (geminiKey) {
    try {
      const model = Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest";
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      return { raw: parseModelJson(data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? ""), provider: "gemini" };
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (groqKey) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${groqKey}` },
        body: JSON.stringify({
          model: Deno.env.get("GROQ_MODEL") ?? "openai/gpt-oss-120b",
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = await res.json();
      return { raw: parseModelJson(data?.choices?.[0]?.message?.content ?? ""), provider: "groq" };
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw Object.assign(new Error(errors.join(" | ").slice(0, 400)), { code: "ai_failed" });
}

async function handler(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  // Only signed-in teaching roles may use this (SEC-16): check with the caller's own token.
  const auth = req.headers.get("Authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!auth.startsWith("Bearer ") || !url || !anon) return json({ ok: false, error: "unauthorised" }, 401);
  const check = await fetch(`${url}/rest/v1/rpc/can_teach`, {
    method: "POST",
    headers: { apikey: anon, Authorization: auth, "Content-Type": "application/json" },
    body: "{}",
  });
  if (!check.ok || (await check.json()) !== true) return json({ ok: false, error: "teachers_only" }, 403);

  let body: { pdfBase64?: string; text?: string; courseCode?: string; courseTitle?: string; task?: string; topics?: CoMapInput["topics"]; cos?: ArticulationInput["cos"]; pos?: ArticulationInput["pos"]; instruction?: string };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }

  if (body.task === "map-articulation") {
    const cos = (Array.isArray(body.cos) ? body.cos : []).slice(0, 20);
    const pos = (Array.isArray(body.pos) ? body.pos : []).slice(0, 30);
    if (!cos.length || !pos.length) return json({ ok: false, error: "bad_request" }, 400);
    try {
      const r = await askJson(ARTICULATION_PROMPT, buildArticulationPrompt({ cos, pos, instruction: body.instruction }));
      return json({ ok: true, provider: r.provider, map: normaliseArticulation(r.raw, cos.map((c) => String(c.code)), pos.map((p) => String(p.code))) });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "ai_failed";
      return json({ ok: false, error: code, detail: e instanceof Error ? e.message : String(e) }, code === "ai_not_configured" ? 503 : 502);
    }
  }
  if (body.task === "map-cos") {
    const topics = (Array.isArray(body.topics) ? body.topics : []).slice(0, 120);
    const cos = (Array.isArray(body.cos) ? body.cos : []).slice(0, 20) as CoMapInput["cos"];
    if (!topics.length || !cos.length) return json({ ok: false, error: "bad_request" }, 400);
    try {
      const r = await askJson(CO_MAP_PROMPT, buildCoMapPrompt({ topics, cos, instruction: body.instruction }));
      return json({ ok: true, provider: r.provider, map: normaliseCoMap(r.raw, topics.length, cos.map((c) => String(c.code))) });
    } catch (e) {
      const code = (e as { code?: string }).code ?? "ai_failed";
      return json({ ok: false, error: code, detail: e instanceof Error ? e.message : String(e) }, code === "ai_not_configured" ? 503 : 502);
    }
  }
  const text = String(body.text ?? "").trim();
  const pdf = isPdfBase64(body.pdfBase64) ? body.pdfBase64 : undefined;
  if (text.length < 40 && !pdf) return json({ ok: false, error: "text_too_short" }, 400);
  const code = clean(body.courseCode, 30);
  const title = clean(body.courseTitle, 200);
  const user = buildUserPrompt(text, code, title);

  const geminiKey = Deno.env.get("GEMINI_API_KEY");
  const groqKey = Deno.env.get("GROQ_API_KEY");
  if (!geminiKey && !groqKey) return json({ ok: false, error: "ai_not_configured" }, 503);

  const errors: string[] = [];
  if (geminiKey) {
    try {
      const model = Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest";
      if (pdf) {
        try {
          return json({ ok: true, provider: "gemini-pdf", syllabus: normaliseStructure(await callGemini(geminiKey, model, buildPdfPrompt(code, title), pdf)) });
        } catch (e) {
          errors.push(e instanceof Error ? e.message : String(e)); // fall through to the text of the same file
        }
      }
      if (text.length >= 40) return json({ ok: true, provider: "gemini", syllabus: normaliseStructure(await callGemini(geminiKey, model, user)) });
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (groqKey && text.length >= 40) {
    try {
      const raw = await callGroq(groqKey, Deno.env.get("GROQ_MODEL") ?? "openai/gpt-oss-120b", user);
      return json({ ok: true, provider: "groq", syllabus: normaliseStructure(raw) });
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  // Free-tier limits reached or provider error: the app falls back to its own parser.
  return json({ ok: false, error: "ai_failed", detail: errors.join(" | ").slice(0, 400) }, 502);
}

if (typeof Deno !== "undefined") Deno.serve(handler);
