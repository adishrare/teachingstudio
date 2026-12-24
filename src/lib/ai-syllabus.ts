/**
 * Calls the syllabus-structure Edge Function (supabase/functions/syllabus-structure) and turns
 * its answer into topic and CO drafts for the Syllabus screen (3.10). Keys stay on the server.
 */
import type { StructuredSyllabus } from "../../supabase/functions/syllabus-structure/index";
import { getSupabaseClient } from "./supabase";
import { proposeBloomLevelFromText } from "./syllabus-parser";
import type { BloomLevel } from "./assessment-framework";

export type { StructuredSyllabus };
export type { StructuredReference } from "../../supabase/functions/syllabus-structure/index";

export interface TopicDraft {
  moduleName: string;
  title: string;
  lectureHours: number;
  hoursEstimated: boolean;
}
export interface CoDraft {
  code: string;
  statement: string;
  bloomLevel: BloomLevel;
}

const MESSAGES: Record<string, string> = {
  ai_not_configured: "AI is not set up yet (no Gemini or Groq key on the server). Use “Extract without AI” for now.",
  teachers_only: "Only teachers can use AI structuring.",
  unauthorised: "Please sign in again.",
  text_too_short: "There is too little text to structure.",
  ai_failed: "The free AI service did not answer (it may be busy or its daily limit reached). Try again later or use “Extract without AI”.",
};

MESSAGES.gateway_refused =
  "Supabase refused the request before the AI function ran. In Supabase, open Edge Functions, syllabus-structure, Settings, and turn OFF \u201cVerify JWT with legacy secret\u201d, then save. The function checks that the person is a teacher itself.";
MESSAGES.function_unreachable =
  "Could not reach the AI function. In Supabase, open Edge Functions and check that a function named exactly " +
  "\"syllabus-structure\" is listed, and that its Logs show no start-up error. Meanwhile, use Extract without AI.";

/** Course codes written in a text, upper case without spaces or dashes ("ECE 2151" and "ECE-2151" both become ECE2151). */
export function codesInText(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\b([A-Z]{2,5})[\s-]?(\d{3,4}[A-Z]?)\b/g)) found.add(`${m[1]}${m[2]}`);
  return [...found];
}

/**
 * The course code to send to the AI. A syllabus often carries its own code (a lab paper has a code of its own, different from the theory paper's),
 * so the course's code is sent only when the text contains it; otherwise the AI reads whatever single course the text holds.
 * "other" lists the codes that were in the text instead, so the teacher can be told.
 */
export function codeToSend(text: string, courseCode: string | undefined): { code: string | undefined; other: string[] } {
  const want = (courseCode ?? "").toUpperCase().replace(/[\s-]/g, "");
  if (!want) return { code: undefined, other: [] };
  const inText = codesInText(text);
  return inText.includes(want) ? { code: courseCode, other: [] } : { code: undefined, other: inText };
}

/** Largest PDF sent for direct reading (the server accepts about this much); a bigger file is read from its text instead. */
export const MAX_PDF_BYTES = 6_000_000;

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function structureSyllabusWithAI(
  text: string,
  courseCode?: string,
  courseTitle?: string,
  pdf?: File | null
): Promise<{ syllabus: StructuredSyllabus; provider: string }> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("AI structuring needs the online system (Supabase is not configured).");
  // A PDF is read directly by the AI. A paper's own code may differ from the course's (a lab paper), so the course code is a hint, not a filter.
  const sent = pdf ? { code: courseCode, other: [] as string[] } : codeToSend(text, courseCode);
  const pdfBase64 = pdf && pdf.size <= MAX_PDF_BYTES ? await toBase64(pdf) : undefined;
  const { data, error } = await supabase.functions.invoke("syllabus-structure", {
    body: { text, pdfBase64, courseCode: sent.code, courseTitle: sent.code ? courseTitle : undefined },
  });
  if (error) {
    // Non-2xx: read the function's JSON error if there is one
    let code = "";
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") code = ((await ctx.json()) as { error?: string }).error ?? "";
    } catch {
      /* ignore */
    }
    // A refusal that did not come from the function itself (it answers with JSON): Supabase turned the sign-in away before the function ran.
    const status = (error as { context?: Response }).context?.status;
    if (!code && (status === 401 || status === 403)) code = "gateway_refused";
    if (!code && /not found|404/i.test(error.message)) code = "ai_not_configured";
    // The request never reached a running function: not deployed under this name, or it failed to start.
    if (!code && /failed to send a request/i.test(error.message)) code = "function_unreachable";
    throw new Error(MESSAGES[code] ?? `AI structuring failed: ${error.message}`);
  }
  const r = data as { ok?: boolean; error?: string; syllabus?: StructuredSyllabus; provider?: string };
  if (!r?.ok || !r.syllabus) throw new Error(MESSAGES[r?.error ?? ""] ?? "AI structuring failed.");
  const syllabus = r.syllabus;
  const norm = (x: string) => x.toUpperCase().replace(/[\s-]/g, "");
  const found = syllabus.courseCode ? [syllabus.courseCode] : sent.other;
  if (courseCode && found.length > 0 && !found.some((c) => norm(c) === norm(courseCode))) {
    const note = `The paper is for ${found.slice(0, 3).join(" / ")}, not ${courseCode}. Check that it is the right paper before you add it.`;
    syllabus.notes = syllabus.notes ? `${note} ${syllabus.notes}` : note;
  }
  return { syllabus, provider: r.provider ?? "ai" };
}

/**
 * Topics in syllabus order. A module's stated hours are shared among its topics that have no
 * hours of their own (at least 1 each); if nothing is stated, 2 hours, marked as estimated.
 */
export function syllabusToDrafts(s: StructuredSyllabus): { topics: TopicDraft[]; cos: CoDraft[] } {
  const topics: TopicDraft[] = [];
  for (const m of s.modules) {
    const moduleName = m.title ? `${m.label}: ${m.title}` : m.label;
    const stated = m.topics.reduce((sum, t) => sum + (t.hours ?? 0), 0);
    const without = m.topics.filter((t) => t.hours === null).length;
    const pool = m.hours !== null ? Math.max(0, m.hours - stated) : null;
    let share: number[] = [];
    if (pool !== null && without > 0) {
      const base = Math.max(1, Math.floor(pool / without));
      let extra = Math.max(0, pool - base * without);
      share = Array.from({ length: without }, () => base + (extra-- > 0 ? 1 : 0));
    }
    let k = 0;
    for (const t of m.topics) {
      if (t.hours !== null) {
        topics.push({ moduleName, title: t.title, lectureHours: t.hours, hoursEstimated: false });
      } else {
        const h = share[k++];
        topics.push({ moduleName, title: t.title, lectureHours: h ?? 2, hoursEstimated: h === undefined });
      }
    }
  }
  const cos = s.courseOutcomes.map((c) => ({
    code: c.code,
    statement: c.statement,
    bloomLevel: proposeBloomLevelFromText(c.statement),
  }));
  return { topics, cos };
}

/**
 * AI proposes which COs each topic serves (3.10.3). Returns topic id → CO ids; the teacher checks the
 * result and changes any of it by clicking the CO buttons.
 */
/** Calls the syllabus-structure function for a task and turns its failures into a readable message. */
async function invokeTask(body: Record<string, unknown>, what: string, tail: string): Promise<{ map?: unknown }> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error(`${what} needs the online system (Supabase is not configured).`);
  const { data, error } = await supabase.functions.invoke("syllabus-structure", { body });
  if (error) {
    let code = "";
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") code = ((await ctx.json()) as { error?: string }).error ?? "";
    } catch {
      /* ignore */
    }
    if (!code && /failed to send a request/i.test(error.message)) code = "function_unreachable";
    if (code === "bad_request" || code === "text_too_short") code = "redeploy";
    throw new Error(
      code === "redeploy"
        ? "The AI function is an older version. In Supabase, paste the latest supabase/functions/syllabus-structure/index.ts into the syllabus-structure function and deploy it again."
        : (MESSAGES[code] ?? `${what} failed: ${error.message}`).replace("Use “Extract without AI” for now.", tail)
    );
  }
  const r = data as { ok?: boolean; map?: unknown };
  if (!r?.ok || !r.map) throw new Error("The old AI function does not know this task: deploy the latest syllabus-structure function (docs/AI_SETUP.md).");
  return r;
}

/**
 * AI proposes how strongly each CO addresses each PO and PSO (the course articulation matrix, 3.10.3),
 * all in one call. Only the CO and outcome texts and the titles of each CO's topics are sent; no student
 * data. Returns CO id → PO id → strength 1–3; the teacher checks the result and can undo it.
 */
export async function mapArticulationWithAI(
  cos: { id: string; code: string; statement: string; topics?: string[] }[],
  pos: { id: string; code: string; statement: string }[],
  instruction = ""
): Promise<Map<string, Map<string, 1 | 2 | 3>>> {
  const r = await invokeTask(
    { task: "map-articulation", cos: cos.map((c) => ({ code: c.code, statement: c.statement, topics: c.topics })), pos: pos.map((p) => ({ code: p.code, statement: p.statement })), instruction },
    "AI articulation mapping",
    "Fill the matrix by clicking."
  );
  const coByCode = new Map(cos.map((c) => [c.code, c.id]));
  const poByCode = new Map(pos.map((p) => [p.code, p.id]));
  const out = new Map<string, Map<string, 1 | 2 | 3>>();
  for (const [coCode, row] of Object.entries(r.map as Record<string, Record<string, number>>)) {
    const coId = coByCode.get(coCode);
    if (!coId) continue;
    const cells = new Map<string, 1 | 2 | 3>();
    for (const [poCode, w] of Object.entries(row)) {
      const poId = poByCode.get(poCode);
      if (poId && w >= 1 && w <= 3) cells.set(poId, w as 1 | 2 | 3);
    }
    if (cells.size) out.set(coId, cells);
  }
  return out;
}

export async function mapCosWithAI(
  topics: { id: string; title: string; moduleName: string }[],
  cos: { id: string; code: string; statement: string }[],
  instruction: string
): Promise<Map<string, string[]>> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("AI CO mapping needs the online system (Supabase is not configured).");
  const { data, error } = await supabase.functions.invoke("syllabus-structure", {
    body: { task: "map-cos", topics: topics.map((t) => ({ title: t.title, module: t.moduleName })), cos: cos.map((c) => ({ code: c.code, statement: c.statement })), instruction },
  });
  if (error) {
    let code = "";
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") code = ((await ctx.json()) as { error?: string }).error ?? "";
    } catch {
      /* ignore */
    }
    if (!code && /failed to send a request/i.test(error.message)) code = "function_unreachable";
    if (code === "bad_request" || code === "text_too_short") code = "redeploy";
    throw new Error(
      code === "redeploy"
        ? "The AI function is an older version. In Supabase, paste the latest supabase/functions/syllabus-structure/index.ts into the syllabus-structure function and deploy it again."
        : (MESSAGES[code] ?? `AI CO mapping failed: ${error.message}`).replace("Use “Extract without AI” for now.", "Map the COs by clicking them.")
    );
  }
  const r = data as { ok?: boolean; map?: Record<string, string[]> };
  if (!r?.ok || !r.map) throw new Error("The old AI function does not know this task: deploy the latest syllabus-structure function (docs/AI_SETUP.md).");
  const byCode = new Map(cos.map((c) => [c.code, c.id]));
  const out = new Map<string, string[]>();
  for (const [i, codes] of Object.entries(r.map)) {
    const t = topics[Number(i)];
    const ids = codes.map((c) => byCode.get(c)).filter((x): x is string => Boolean(x));
    if (t && ids.length) out.set(t.id, ids);
  }
  return out;
}
