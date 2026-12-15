/**
 * Continuous Assessment questions from Study Materials (3.15.4, 3.15.5).
 * The work is done by the Edge Function "ca-questions" (supabase/functions/ca-questions); keys stay
 * on the server. This module decides which topics can be used, calls the function in two steps
 * (topic notes, then questions), and turns its answer into draft questions for the review screen.
 */
import type { GenItem } from "../../supabase/functions/ca-questions/index";
import { deriveBand, type BloomLevel } from "./assessment-framework";
import { topicTree, UNSORTED } from "./materials";
import { youtubeId } from "./materials";
import type { CourseOutcome, QuestionItem, TopicNote, WorkspaceState } from "./store";
import { getSupabaseClient } from "./supabase";

export type { GenItem };

export interface TopicChoice {
  id: string;
  title: string;
  module: string;
  /** Syllabus topic (can be linked to questions and the lesson plan) or a Study Materials topic. */
  syllabus: boolean;
  items: number;
  usable: boolean;
  /** Why it cannot be used, shown beside a disabled topic (CA-2). */
  note: string;
  hasNotes: boolean;
}

/**
 * Topics for "Choose topics" (CA-2): every topic of the course, with whether its material can be
 * used. Files need readable text; notes need text; links are read by the server (YouTube by Gemini).
 */
export function topicChoices(state: WorkspaceState, courseId: string): TopicChoice[] {
  const out: TopicChoice[] = [];
  const syllabusIds = new Set(state.topics.filter((t) => t.courseId === courseId && t.kind !== "lab").map((t) => t.id));
  for (const g of topicTree(state, courseId)) {
    for (const t of g.topics) {
      if (t.id === UNSORTED) continue;
      const items = state.materials.filter((m) => m.courseId === courseId && m.topicIds.includes(t.id));
      const readable = items.filter((m) => {
        if (m.kind === "note") return Boolean(m.noteText?.trim());
        if (m.kind === "link") return Boolean(m.url);
        const v = m.versions.find((x) => x.version === m.currentVersion);
        return Boolean(v && !v.scanned);
      });
      out.push({
        id: t.id,
        title: t.title,
        module: g.module,
        syllabus: syllabusIds.has(t.id),
        items: items.length,
        usable: readable.length > 0,
        note: items.length === 0 ? "no material uploaded" : readable.length === 0 ? "no readable text (scanned)" : "",
        hasNotes: state.topicNotes.some((n) => n.courseId === courseId && n.topicId === t.id),
      });
    }
  }
  return out;
}

/** COs mapped to the chosen topics in the syllabus (CA-4 default); all COs if none are mapped. */
export function defaultCoIds(state: WorkspaceState, courseId: string, topicIds: string[]): string[] {
  const mapped = new Set(
    state.topics.filter((t) => t.courseId === courseId && topicIds.includes(t.id)).flatMap((t) => t.coIds ?? [])
  );
  const cos = state.courseOutcomes.filter((c) => c.courseId === courseId);
  const picked = cos.filter((c) => mapped.has(c.id)).map((c) => c.id);
  return picked.length ? picked : cos.map((c) => c.id);
}

export interface Usage {
  calls: number;
  input: number;
  cached: number;
  output: number;
}

export const MESSAGES = {
  ai_not_configured: "AI is not set up yet: add a free Gemini or Groq key in Supabase (Edge Functions → Secrets).",
  teachers_only: "Only the teacher of this course can generate its questions.",
  unauthorised: "Please sign in again.",
  no_material: "This topic has no material yet. Add a file, note or link to it in Study Materials.",
  no_readable_material:
    "Nothing in this topic could be read. YouTube videos must be Public (Unlisted and Private videos cannot be read by the AI); scanned files and pages that need sign-in have no text. Add a Public video, a text PDF, the slides or a note.",
  no_cos: "Add the course's COs (Syllabus) before generating questions.",
  video_needs_gemini: "YouTube videos can only be read with a Gemini key.",
  video_unreadable: "Gemini could not open the YouTube video. It must be Public (not Unlisted or Private) and not age-restricted.",
  ai_busy: "The free AI is very busy right now because many people are using it. Please try again a little later.",
  no_credits: "You do not have enough AI credits for this. Buy more credits, or wait for your monthly credits to renew.",
  not_entitled: "Your plan does not allow this right now. Please contact Wingfold Edu support.",
  rate_limited: "The free AI allows only a few requests a minute.",
  daily_limit: "The free AI's daily limit has been reached. Try again after 1:30 pm IST (midnight Pacific time), or add questions by hand.",
  ai_failed: "The free AI service did not answer. Try again later, or add questions by hand.",
  timeout: "The AI took too long to answer (Supabase stops a function after about 150 seconds). Try again; work already done is kept.",
  function_unreachable:
    'Could not reach the AI function. In Supabase, open Edge Functions and check that a function named exactly "ca-questions" is deployed (see docs/AI_SETUP.md). Meanwhile, add questions by hand.',
  missing_tables: "Run migration 010 in the Supabase SQL Editor first (docs/SUPABASE_SETUP.md).",
  offline: "AI question generation needs the online system (Supabase). In this demo, add questions by hand.",
} satisfies Record<string, string>;

const message = (code: string | undefined): string | undefined => (MESSAGES as Record<string, string>)[code ?? ""];

/** An AI failure with its code, the provider's own words, and (for limits) when to try again. */
export class AiError extends Error {
  constructor(
    public code: string,
    public detail: string,
    public retryAfter?: number
  ) {
    super(
      ["ai_busy", "no_credits", "not_entitled"].includes(code) && detail
        ? detail
        : [message(code) ?? "AI question generation failed.", detail && !["rate_limited", "offline", "function_unreachable", "missing_tables"].includes(code) ? `Details: ${detail}` : ""]
            .filter(Boolean)
            .join(" ")
    );
  }
}

async function invoke<T>(body: Record<string, unknown>): Promise<T & { usage?: Usage }> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new AiError("offline", "");
  const { data, error } = await supabase.functions.invoke("ca-questions", { body });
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
    if (/relation .*(topic_notes|ai_result_cache|ai_usage)|42P01/i.test(payload.detail ?? "")) code = "missing_tables";
    // A 422 carries a useful answer (for example which topics still need notes): hand it back.
    if (code === "notes_needed" || code === "no_material" || code === "no_readable_material") return payload as unknown as T & { usage?: Usage };
    throw new AiError(code || "ai_failed", (["ai_busy", "no_credits", "not_entitled"].includes(code) ? payload.message ?? "" : payload.detail ?? (code ? "" : error.message)).slice(0, 400), payload.retryAfter);
  }
  return data as T & { usage?: Usage };
}

export interface NotesResult {
  ok: boolean;
  notes?: string;
  cached?: boolean;
  /** More parts (lecture video) remain: call again. */
  partial?: boolean;
  done?: number;
  total?: number;
  fingerprint?: string;
  skipped?: string[];
  error?: string;
}

/** One step of a topic's notes: written by AI the first time, then served from the saved copy (3.15.5). */
export async function prepareNotes(courseId: string, topicId: string, topicTitle: string, force = false) {
  return invoke<NotesResult>({ task: "notes", courseId, topicId, topicTitle, force });
}

export interface QuestionsRequest {
  courseId: string;
  topicIds: string[];
  count: number;
  maxLowPct: number;
  coCodes: string[];
  /** Stems already in the bank for these topics, so the set does not repeat them. */
  avoid: string[];
  fresh?: boolean;
  target?: { co?: string; bl?: number };
}

export interface QuestionsResult {
  ok: boolean;
  items?: GenItem[];
  cached?: boolean;
  shortBy?: number;
  failed?: string[];
  error?: string;
  topicIds?: string[];
}

export async function requestQuestions(r: QuestionsRequest) {
  return invoke<QuestionsResult>({ task: "questions", ...r });
}

export type Stage =
  | { step: "notes"; topic: string; index: number; of: number; part?: number; parts?: number }
  | { step: "wait"; seconds: number }
  | { step: "questions" };

/** Waits used between retries; replaced in tests. */
export const timing = { sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), maxWaits: 6 };

/** Run a call; when the free AI's per-minute limit is hit, wait as it asks and try again (a few times). */
async function withRetry<T>(fn: () => Promise<T>, onStage: (s: Stage) => void, resume: () => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const retryable = e instanceof AiError && (e.code === "rate_limited" || e.code === "timeout");
      if (!retryable || attempt >= timing.maxWaits) throw e;
      const seconds = Math.min(65, Math.max(5, (e as AiError).retryAfter ?? 30));
      for (let left = seconds; left > 0; left--) {
        onStage({ step: "wait", seconds: left });
        await timing.sleep(1000);
      }
      resume();
    }
  }
}

/**
 * Whole flow: notes for each chosen topic (reused when ready; lecture videos read part by part), then
 * the questions. Returns the generated items, the notes now on the server, and the tokens used.
 */
export async function generateSet(
  req: QuestionsRequest,
  titles: Map<string, string>,
  onStage: (s: Stage) => void
): Promise<{ items: GenItem[]; notes: TopicNote[]; usage: Usage; shortBy: number; failed: string[]; skipped: string[]; cached: boolean }> {
  const usage: Usage = { calls: 0, input: 0, cached: 0, output: 0 };
  const add = (u?: Usage) => {
    if (!u) return;
    usage.calls += u.calls;
    usage.input += u.input;
    usage.cached += u.cached;
    usage.output += u.output;
  };
  const notes: TopicNote[] = [];
  const skipped: string[] = [];
  let i = 0;
  for (const topicId of req.topicIds) {
    const topic = titles.get(topicId) ?? "topic";
    const index = ++i;
    let stage: Stage = { step: "notes", topic, index, of: req.topicIds.length };
    onStage(stage);
    for (let guard = 0; guard < 20; guard++) {
      const n = await withRetry(() => prepareNotes(req.courseId, topicId, topic), onStage, () => onStage(stage));
      add(n.usage);
      if (n.partial) {
        stage = { step: "notes", topic, index, of: req.topicIds.length, part: (n.done ?? 0) + 1, parts: n.total };
        onStage(stage);
        continue;
      }
      if (!n.ok || !n.notes) {
        const why = message(n.error) ?? MESSAGES.ai_failed;
        throw new Error(`${topic}: ${why}${n.skipped?.length ? ` Not read: ${n.skipped.join("; ")}.` : ""}`);
      }
      skipped.push(...(n.skipped ?? []));
      notes.push({ courseId: req.courseId, topicId, sourceKey: n.fingerprint ?? "", notes: n.notes, edited: false, updatedAt: new Date().toISOString() });
      break;
    }
    if (notes.length < index) throw new Error(`${topic}: the notes did not finish. Try again; finished parts are kept.`);
  }
  onStage({ step: "questions" });
  const q = await withRetry(() => requestQuestions(req), onStage, () => onStage({ step: "questions" }));
  add(q.usage);
  if (!q.ok || !q.items) throw new AiError(q.error ?? "ai_failed", "");
  return { items: q.items, notes, usage, shortBy: q.shortBy ?? 0, failed: q.failed ?? [], skipped, cached: Boolean(q.cached) };
}

/** Turn generated items into draft questions of the course bank (CA-6, CA-11). */
export function toDraftQuestions(
  items: GenItem[],
  ctx: { courseId: string; cos: CourseOutcome[]; topicIds: string[]; syllabusTopicIds: Set<string>; newId: () => string; sourceLabel?: (s: string) => string }
): QuestionItem[] {
  const byCode = new Map(ctx.cos.map((c) => [c.code.toUpperCase(), c]));
  const topicId = ctx.topicIds.find((t) => ctx.syllabusTopicIds.has(t));
  return items.flatMap((it) => {
    const co = byCode.get(it.co.toUpperCase());
    if (!co) return [];
    return [
      {
        id: ctx.newId(),
        courseId: ctx.courseId,
        topicId,
        coId: co.id,
        text: it.q,
        options: it.o,
        correctIndex: it.a,
        explanation: it.e,
        bloomLevel: it.bl as BloomLevel,
        verb: it.v,
        marks: 1,
        timeSec: it.t,
        sourceRef: it.s ? (ctx.sourceLabel?.(it.s) ?? it.s) : undefined,
        status: "draft" as const,
        createdBy: "ai" as const,
      },
    ];
  });
}

/** Live Bloom's mix of a set (CA-7, CA-12): share of BL1–2 questions and the count per level. */
export function bloomMix(qs: QuestionItem[]) {
  const per: Record<1 | 2 | 3 | 4, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const q of qs) if (q.bloomLevel >= 1 && q.bloomLevel <= 4) per[q.bloomLevel as 1 | 2 | 3 | 4]++;
  const low = per[1] + per[2];
  const lowPct = qs.length ? Math.round((low / qs.length) * 100) : 0;
  return { per, lowPct, bands: qs.map((q) => deriveBand(q.bloomLevel)) };
}

/** Questions per CO of the course (CA-12 "CO coverage of the set"). */
export function coCoverage(qs: QuestionItem[], cos: CourseOutcome[]) {
  return cos.map((c) => ({ id: c.id, code: c.code, count: qs.filter((q) => q.coId === c.id).length }));
}

/** Stems already in the bank for these topics (no repeats, 3.15.5). */
export function existingStems(state: WorkspaceState, courseId: string, topicIds: string[]): string[] {
  const set = new Set(topicIds);
  const sessionsOnTopics = state.caSessions.filter((s) => s.courseId === courseId && s.topicIds.some((t) => set.has(t)));
  const ids = new Set(sessionsOnTopics.flatMap((s) => s.questionIds));
  return state.questions
    .filter((q) => q.courseId === courseId && (ids.has(q.id) || (q.topicId && set.has(q.topicId))))
    .map((q) => q.text);
}

/** Readable source for a page id: "m3fa2c-p4" → "Z-transform slides, p. 4". */
export function sourceLabeller(state: WorkspaceState, courseId: string) {
  return (s: string) => {
    const m = /^m([0-9a-f]{5})(?:-([pt])(\d+))?$/.exec(s);
    if (!m) return s;
    const item = state.materials.find((x) => x.courseId === courseId && x.id.replace(/[^0-9a-f]/gi, "").toLowerCase().startsWith(m[1]!));
    if (!item) return s;
    if (!m[2]) return item.title;
    return m[2] === "t" ? `${item.title}, from ${m[3]} min` : `${item.title}, p. ${m[3]}`;
  };
}

/** A YouTube link in the topic (for the "read by Gemini" note in the topic list). */
export const isVideoLink = (url?: string) => Boolean(youtubeId(url));
