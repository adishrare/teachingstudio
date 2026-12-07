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
export interface StructuredSyllabus {
  courseCode: string;
  courseTitle: string;
  modules: StructuredModule[];
  courseOutcomes: { code: string; statement: string }[];
  notes: string;
}

export const MAX_INPUT_CHARS = 60000;

export const SYSTEM_PROMPT = `You convert university course syllabus text into structured JSON for a teacher.
The text may come from OCR and may contain line-break errors, page headers, footers, page numbers,
tables flattened into lines, and several courses one after another.

Rules:
1. If a course code or course title is given, extract ONLY that course's syllabus. Ignore all other courses.
2. Keep the syllabus's own order and its own module/unit names (e.g. "Module 1", "Unit II", "Module III").
3. A topic is a teachable item listed under a module. Split long lines into separate topics at semicolons,
   commas between distinct concepts, or full stops, but keep a concept and its qualifier together
   (e.g. "FIR filter design using windowing methods" is one topic). Do not invent topics.
4. Module hours: the lecture hours or "L" stated for the module (e.g. "8L", "(8 hours)", "8 Hrs"); null if not stated.
   Topic hours only if the syllabus states hours for that topic, else null.
5. Never treat these as topics: course code/title lines, credit/contact-hour tables (L-T-P), prerequisites,
   course objectives, text books, reference books, assessment schemes, page headers/footers, university names.
6. Course Outcomes: the numbered outcomes (CO1, CO2, … or "On completion, students will be able to: 1. …").
   Give each a code CO1, CO2, … in order and the statement starting with its action verb. Empty list if none.
7. Fix obvious OCR errors in words (e.g. "Z-transfonn" -> "Z-transform") but do not change meaning.
8. "notes": one short sentence about anything the teacher should check (e.g. "Hours for Module 3 not stated").
Return only JSON matching the schema.`;

export function buildUserPrompt(text: string, courseCode?: string, courseTitle?: string): string {
  const target = [courseCode && `course code ${courseCode}`, courseTitle && `title "${courseTitle}"`].filter(Boolean).join(", ");
  return `${target ? `Extract the syllabus of the course with ${target}.` : "Extract the syllabus."}\n\nSYLLABUS TEXT:\n"""\n${text.slice(0, MAX_INPUT_CHARS)}\n"""`;
}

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
  const modules: StructuredModule[] = (Array.isArray(r.modules) ? r.modules : [])
    .slice(0, 30)
    .map((m, i) => {
      const mm = (m ?? {}) as Record<string, unknown>;
      const topics = (Array.isArray(mm.topics) ? mm.topics : [])
        .slice(0, 80)
        .map((t) => (typeof t === "string" ? { title: t, hours: null } : (t as Record<string, unknown>)))
        .map((t) => ({ title: clean(t.title), hours: hoursOf(t.hours) }))
        .filter((t) => t.title.length >= 3);
      return {
        label: clean(mm.label, 40) || `Module ${i + 1}`,
        title: clean(mm.title, 200),
        hours: hoursOf(mm.hours),
        topics,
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

  return {
    courseCode: clean(r.courseCode, 30),
    courseTitle: clean(r.courseTitle, 200),
    modules,
    courseOutcomes,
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

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function callGemini(key: string, model: string, user: string): Promise<unknown> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: RESPONSE_SCHEMA },
    }),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  return parseModelJson(text);
}

async function callGroq(key: string, model: string, user: string): Promise<unknown> {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `${SYSTEM_PROMPT}\nJSON shape: {"courseCode": string, "courseTitle": string, "modules": [{"label": string, "title": string, "hours": number|null, "topics": [{"title": string, "hours": number|null}]}], "courseOutcomes": [{"code": string, "statement": string}], "notes": string}`,
        },
        { role: "user", content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Groq ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return parseModelJson(data?.choices?.[0]?.message?.content ?? "");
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

  let body: { text?: string; courseCode?: string; courseTitle?: string };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }
  const text = String(body.text ?? "").trim();
  if (text.length < 40) return json({ ok: false, error: "text_too_short" }, 400);
  const user = buildUserPrompt(text, clean(body.courseCode, 30), clean(body.courseTitle, 200));

  const geminiKey = Deno.env.get("GEMINI_API_KEY");
  const groqKey = Deno.env.get("GROQ_API_KEY");
  if (!geminiKey && !groqKey) return json({ ok: false, error: "ai_not_configured" }, 503);

  const errors: string[] = [];
  if (geminiKey) {
    try {
      const raw = await callGemini(geminiKey, Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest", user);
      return json({ ok: true, provider: "gemini", syllabus: normaliseStructure(raw) });
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (groqKey) {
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
