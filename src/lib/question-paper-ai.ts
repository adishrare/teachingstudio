/** The app side of the question paper tasks of the Edge Function "assignment-ai" (QP-1 to QP-3). */
import { AssignmentAiError, call } from "./assignment-ai";
import { normaliseTemplate, questionsFromAi, type AiQuestion } from "./question-paper";
import type { CourseOutcome, QpQuestion, QpTemplate, SyllabusTopic } from "./store";

/** Read the format of a sample paper from its text. */
export async function readTemplate(courseId: string, text: string, sourceName: string): Promise<QpTemplate> {
  const d = await call<{ ok: boolean; template?: unknown; error?: string }>({ task: "qp_template", courseId, text });
  if (!d.ok || !d.template) throw new AssignmentAiError(d.error ?? "ai_failed");
  return normaliseTemplate(d.template, courseId, sourceName);
}

export interface PaperRequest {
  courseId: string;
  template: QpTemplate;
  topics: SyllabusTopic[];
  cos: CourseOutcome[];
  /** Questions wanted per group (defaults to every group's count): used to replace one question. */
  counts?: number[];
  target?: { co?: string; bl?: number };
  avoid?: string[];
}

export async function draftQuestions(r: PaperRequest): Promise<{ questions: QpQuestion[]; shortBy: number; failed: string[] }> {
  const coCode = new Map(r.cos.map((c) => [c.id, c.code]));
  const d = await call<{ ok: boolean; items?: Omit<AiQuestion, "m">[]; shortBy?: number; failed?: string[]; error?: string }>({
    task: "qp_paper",
    courseId: r.courseId,
    groups: r.template.groups.map((g) => ({ title: g.title, basis: g.basis, moduleName: g.moduleName ?? "", kind: g.kind, count: g.count, marksEach: g.marksEach })),
    topics: r.topics.map((t) => ({ id: t.id, module: t.moduleName, title: t.title, cos: t.coIds.map((id) => coCode.get(id)).filter(Boolean) })),
    ...(r.counts ? { counts: r.counts } : {}),
    ...(r.target ? { target: r.target } : {}),
    ...(r.avoid?.length ? { avoid: r.avoid } : {}),
  });
  if (!d.ok) throw new AssignmentAiError(d.error ?? "ai_failed");
  const { questions, dropped } = questionsFromAi((d.items ?? []).map((x) => ({ ...x, m: 0 })), r.template, r.cos, r.topics);
  return { questions, shortBy: (d.shortBy ?? 0) + dropped, failed: d.failed ?? [] };
}
