/**
 * AI helpers of Assignments (DPR 3.16, AS-3, AS-5, AS-8, AS-27): the app side of the Edge Function
 * "assignment-ai". Everything the AI returns is a proposal that the teacher edits or accepts.
 */
import { getSupabaseClient } from "./supabase";
import { cleanText, createId, type AssignmentEvaluation, type AssignmentQuestion, type AssignmentSubmission, type CourseOutcome } from "./store";
import type { BloomLevel } from "./assessment-framework";

export const AI_MESSAGES: Record<string, string> = {
  ai_not_configured: "AI is not set up yet: add a free Gemini or Groq key in Supabase (Edge Functions → Secrets).",
  teachers_only: "Only the teacher of this course can use the AI here.",
  unauthorised: "Please sign in again.",
  no_material: "Give the AI something to work from: choose a topic that has notes, paste text, or read a PDF.",
  no_outcomes: "Add the course's COs (Syllabus) first.",
  ai_busy: "The free AI is very busy right now because many people are using it. Please try again a little later.",
  no_credits: "You do not have enough AI credits for this. Buy more credits, or wait for your monthly credits to renew.",
  not_entitled: "Your plan does not allow this right now. Please contact Wingfold Edu support.",
  rate_limited: "The free AI allows only a few requests a minute. Try again shortly.",
  ai_failed: "The AI service did not answer. Try again later, or do it by hand.",
  timeout: "The AI took too long to answer. Try again with fewer questions or answers at a time.",
  function_unreachable: 'Could not reach the AI function. In Supabase → Edge Functions, check that "assignment-ai" is deployed.',
  offline: "The AI needs the online system (Supabase). In this demo, do it by hand.",
  bad_request: "The AI could not use that request.",
  ai_not_enabled: "Rubric scoring is not switched on yet. Marks can still be proposed without a rubric, or entered by hand.",
  text_too_short: "There is too little text in that file to read a format from. For a scanned paper, run OCR first or choose a text-based PDF or a Word file.",
};

/** Codes whose message is written by the server (Wingfold Control knows the credits and the time to wait). */
const OWN_WORDS = ["ai_busy", "no_credits", "not_entitled"];

export class AssignmentAiError extends Error {
  constructor(public code: string, detail = "") {
    super(OWN_WORDS.includes(code) && detail ? detail : [AI_MESSAGES[code] ?? "The AI could not do that.", detail && !["rate_limited", "offline", "function_unreachable"].includes(code) ? `Details: ${detail}` : ""].filter(Boolean).join(" "));
  }
}

export async function call<T>(body: Record<string, unknown>): Promise<T> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new AssignmentAiError("offline");
  const { data, error } = await supabase.functions.invoke("assignment-ai", { body });
  if (error) {
    let payload: { error?: string; detail?: string; message?: string } = {};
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
    if (!code && [502, 504, 546].includes(status)) code = "timeout";
    if (code === "no_material" || code === "no_outcomes") throw new AssignmentAiError(code);
    throw new AssignmentAiError(code || "ai_failed", (OWN_WORDS.includes(code) ? payload.message ?? "" : payload.detail ?? (code ? "" : error.message)).slice(0, 400));
  }
  return data as T;
}

export interface GeneratedItem {
  q: string;
  co: string;
  bl: number;
  v: string;
  m: number;
  a: string;
  vw?: boolean;
}

export interface GenerateRequest {
  courseId: string;
  topicIds: string[];
  sourceText: string;
  count: number;
  maxLevel: number;
  marksEach?: number;
  coCodes?: string[];
  avoid?: string[];
}

export async function generateQuestions(r: GenerateRequest): Promise<{ items: GeneratedItem[]; shortBy: number; failed: string[] }> {
  const d = await call<{ ok: boolean; items?: GeneratedItem[]; shortBy?: number; failed?: string[]; error?: string }>({ task: "generate", ...r });
  if (!d.ok) throw new AssignmentAiError(d.error ?? "ai_failed");
  return { items: d.items ?? [], shortBy: d.shortBy ?? 0, failed: d.failed ?? [] };
}

export async function draftModelAnswer(r: { courseId: string; prompt: string; marks: number; bl: number; topicIds?: string[]; sourceText?: string }): Promise<string> {
  const d = await call<{ ok: boolean; answer?: string; error?: string }>({ task: "model_answer", ...r });
  if (!d.ok || !d.answer) throw new AssignmentAiError(d.error ?? "ai_failed");
  return d.answer;
}

export interface MarkProposal {
  i: number;
  marks: number;
  comment: string;
}

export async function proposeMarks(r: {
  courseId: string;
  question: { prompt: string; modelAnswer: string; marks: number };
  answers: { i: number; text: string }[];
}): Promise<{ marks: MarkProposal[]; missing: number[] }> {
  const d = await call<{ ok: boolean; marks?: MarkProposal[]; missing?: number[]; error?: string }>({ task: "propose_marks", ...r });
  if (!d.ok) throw new AssignmentAiError(d.error ?? "ai_failed");
  return { marks: d.marks ?? [], missing: d.missing ?? [] };
}

/** Optional rubric scoring (Groq only). Same shape as proposeMarks: the comment carries the marks per criterion. */
export async function scoreWithRubric(r: {
  courseId: string;
  question: { prompt: string; modelAnswer: string; marks: number };
  rubric: { name: string; marks: number; descriptor: string }[];
  answers: { i: number; text: string }[];
}): Promise<{ marks: MarkProposal[]; missing: number[] }> {
  const d = await call<{ ok: boolean; marks?: MarkProposal[]; missing?: number[]; error?: string }>({ task: "rubric_score", ...r });
  if (!d.ok) throw new AssignmentAiError(d.error ?? "ai_failed");
  return { marks: d.marks ?? [], missing: d.missing ?? [] };
}

export interface RemedyResult {
  i: number;
  idea: string;
  practice: { q: string; bl: number; m: number; a: string }[];
  revisit: string[];
}

export async function draftRemedies(r: {
  courseId: string;
  students: { i: number; co: string; coStatement: string; bloom: number; pct: number; missed: string[] }[];
  topics: { id: string; title: string }[];
}): Promise<{ remedies: RemedyResult[]; missing: number[] }> {
  const d = await call<{ ok: boolean; remedies?: RemedyResult[]; missing?: number[]; error?: string }>({ task: "remedy", ...r });
  if (!d.ok) throw new AssignmentAiError(d.error ?? "ai_failed");
  return { remedies: d.remedies ?? [], missing: d.missing ?? [] };
}

/** Generated questions as assignment questions; a question whose CO is unknown is skipped. */
export function toAssignmentQuestions(items: GeneratedItem[], cos: CourseOutcome[], newId: () => string = createId): AssignmentQuestion[] {
  const out: AssignmentQuestion[] = [];
  for (const it of items) {
    const co = cos.find((c) => c.code.toUpperCase() === it.co.toUpperCase());
    if (!co || it.bl < 1 || it.bl > 6) continue;
    out.push({ id: newId(), prompt: cleanText(it.q), coId: co.id, bloomLevel: it.bl as BloomLevel, verb: cleanText(it.v), marks: Math.max(1, Math.round(it.m)), modelAnswer: cleanText(it.a) });
  }
  return out;
}

/**
 * The AI's marks as unaccepted evaluations, one per answer. A mark the teacher has already accepted is
 * never replaced, and the AI can never accept a mark itself (AS-27).
 */
export function mergeProposals(
  existing: AssignmentEvaluation[],
  subs: AssignmentSubmission[],
  proposals: MarkProposal[]
): { next: AssignmentEvaluation[]; applied: number } {
  let applied = 0;
  let next = existing;
  for (const p of proposals) {
    const sub = subs[p.i];
    if (!sub) continue;
    const have = next.find((e) => e.submissionId === sub.id);
    if (have?.acceptedAt) continue;
    const ev: AssignmentEvaluation = { submissionId: sub.id, marks: p.marks, comment: cleanText(p.comment), proposedBy: "ai", ...(have?.highlights ? { highlights: have.highlights } : {}) };
    next = have ? next.map((e) => (e.submissionId === sub.id ? ev : e)) : [...next, ev];
    applied++;
  }
  return { next, applied };
}
