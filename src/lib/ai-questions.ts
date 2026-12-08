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
  const syllabusIds = new Set(state.topics.filter((t) => t.courseId === courseId).map((t) => t.id));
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
    "The material of this topic could not be read (scanned files, or links whose pages have no text). Add a text PDF, the slides or a note.",
  no_cos: "Add the course's COs (Syllabus) before generating questions.",
  video_needs_gemini: "YouTube videos can only be read with a Gemini key.",
  ai_failed: "The free AI service did not answer (it may be busy or its daily limit reached). Try again later, or add questions by hand.",
  function_unreachable:
    'Could not reach the AI function. In Supabase, open Edge Functions and check that a function named exactly "ca-questions" is deployed (see docs/AI_SETUP.md). Meanwhile, add questions by hand.',
  missing_tables: "Run migration 010 in the Supabase SQL Editor first (docs/SUPABASE_SETUP.md).",
  offline: "AI question generation needs the online system (Supabase). In this demo, add questions by hand.",
} satisfies Record<string, string>;

const message = (code: string | undefined): string | undefined => (MESSAGES as Record<string, string>)[code ?? ""];

async function invoke<T>(body: Record<string, unknown>): Promise<T & { usage?: Usage }> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error(MESSAGES.offline);
  const { data, error } = await supabase.functions.invoke("ca-questions", { body });
  if (error) {
    let payload: { error?: string; detail?: string } = {};
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") payload = await ctx.json();
    } catch {
      /* not JSON */
    }
    let code = payload.error ?? "";
    if (!code && /failed to send a request/i.test(error.message)) code = "function_unreachable";
    if (/relation .*(topic_notes|ai_result_cache|ai_usage)|42P01/i.test(payload.detail ?? "")) code = "missing_tables";
    // A 422 carries a useful answer (for example which topics still need notes): hand it back.
    if (payload.error === "notes_needed") return payload as unknown as T & { usage?: Usage };
    throw new Error(message(code) ?? `AI question generation failed: ${payload.detail ?? error.message}`);
  }
  return data as T & { usage?: Usage };
}

export interface NotesResult {
  ok: boolean;
  notes?: string;
  cached?: boolean;
  fingerprint?: string;
  skipped?: string[];
  error?: string;
}

/** Topic notes: written by AI the first time, then served from the saved copy (3.15.5). */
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

export type Stage = { step: "notes"; topic: string; index: number; of: number } | { step: "questions" };

/**
 * Whole flow: notes for each chosen topic (reused when ready), then the questions.
 * Returns the generated items, the notes now on the server, and the tokens used.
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
    onStage({ step: "notes", topic: titles.get(topicId) ?? "topic", index: ++i, of: req.topicIds.length });
    const n = await prepareNotes(req.courseId, topicId, titles.get(topicId) ?? "");
    add(n.usage);
    if (!n.ok || !n.notes) throw new Error(`${titles.get(topicId) ?? "A topic"}: ${message(n.error) ?? MESSAGES.ai_failed}`);
    skipped.push(...(n.skipped ?? []));
    notes.push({
      courseId: req.courseId,
      topicId,
      sourceKey: n.fingerprint ?? "",
      notes: n.notes,
      edited: false,
      updatedAt: new Date().toISOString(),
    });
  }
  onStage({ step: "questions" });
  const q = await requestQuestions(req);
  add(q.usage);
  if (!q.ok || !q.items) throw new Error(message(q.error) ?? MESSAGES.ai_failed);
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
    const m = /^m([0-9a-f]{5})(?:-p(\d+))?$/.exec(s);
    if (!m) return s;
    const item = state.materials.find((x) => x.courseId === courseId && x.id.replace(/[^0-9a-f]/gi, "").toLowerCase().startsWith(m[1]!));
    if (!item) return s;
    return m[2] ? `${item.title}, p. ${m[2]}` : item.title;
  };
}

/** A YouTube link in the topic (for the "read by Gemini" note in the topic list). */
export const isVideoLink = (url?: string) => Boolean(youtubeId(url));
