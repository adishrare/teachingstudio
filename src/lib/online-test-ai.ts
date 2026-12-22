/** A whole question paper from AI for an online test: some objective questions and some descriptive ones, each with a CO and a Bloom's level.
 *  It uses the same AI task as the Question paper section (syllabus topics and COs in, tagged questions out). */
import { draftQuestions } from "./question-paper-ai";
import { defaultTemplate, newGroup } from "./question-paper";
import { blankQuestion, type OtQuestion } from "./online-test";
import type { CourseOutcome, QpQuestion, SyllabusTopic } from "./store";

export interface PaperPlan { objective: number; objectiveMarks: number; descriptive: number; descriptiveMarks: number }

/** Splits "stem (A) … (B) … (C) … (D) …" into the stem and four options. Returns null when it does not have exactly four. */
export function splitMcq(text: string): { stem: string; options: [string, string, string, string] } | null {
  const marks = [...text.matchAll(/(?:^|\s)\(([A-D])\)\s/g)];
  if (marks.length !== 4 || marks.map((m) => m[1]).join("") !== "ABCD") return null;
  const at = marks.map((m) => (m.index ?? 0) + (m[0].startsWith("(") ? 0 : 1));
  const stem = text.slice(0, at[0]).trim();
  const opt = (i: number) => text.slice(at[i]! + 4, i < 3 ? at[i + 1] : undefined).trim();
  const options = [opt(0), opt(1), opt(2), opt(3)] as [string, string, string, string];
  return stem && options.every(Boolean) ? { stem, options } : null;
}
/** The right option from an answer key such as "(B) Farad, because …" or "B". */
export function keyLetter(answer: string): number {
  const m = answer.trim().match(/^\(?\s*([A-D])\b/i) ?? answer.match(/\boption\s*\(?([A-D])\b/i) ?? answer.match(/\(([A-D])\)/);
  return m ? "ABCD".indexOf(m[1]!.toUpperCase()) : -1;
}

export function paperTemplate(courseId: string, p: PaperPlan) {
  const t = defaultTemplate(courseId);
  const groups = [];
  if (p.objective > 0) groups.push(newGroup({ title: "Objective", instruction: "Answer all questions.", kind: "mcq", count: p.objective, attempt: p.objective, marksEach: p.objectiveMarks }));
  if (p.descriptive > 0) groups.push(newGroup({ title: "Descriptive", instruction: "Answer all questions.", kind: p.descriptiveMarks >= 5 ? "long" : "short", count: p.descriptive, attempt: p.descriptive, marksEach: p.descriptiveMarks }));
  return { ...t, name: "Online test", groups, fullMarks: p.objective * p.objectiveMarks + p.descriptive * p.descriptiveMarks };
}

/** Turns the AI's questions into test questions. Objective questions whose options or answer cannot be read are left out and counted. */
export function toTestQuestions(qs: QpQuestion[], objectiveGroupId: string | undefined): { questions: OtQuestion[]; dropped: number } {
  let dropped = 0;
  const questions: OtQuestion[] = [];
  for (const q of qs) {
    const base = { co: q.coId, bloom: q.bloomLevel, marks: q.marks, source: "ai" as const };
    if (q.groupId === objectiveGroupId) {
      const s = splitMcq(q.text);
      const k = keyLetter(q.answer);
      if (!s || k < 0) { dropped++; continue; }
      questions.push({ ...blankQuestion("objective"), ...base, text: s.stem, options: s.options, correct: k, modelAnswer: q.answer });
    } else {
      if (q.answer.trim().length < 3) { dropped++; continue; }
      questions.push({ ...blankQuestion("descriptive"), ...base, text: q.text, modelAnswer: q.answer });
    }
  }
  return { questions, dropped };
}

export async function generatePaper(courseId: string, plan: PaperPlan, topics: SyllabusTopic[], cos: CourseOutcome[], avoid: string[]) {
  const template = paperTemplate(courseId, plan);
  const objectiveId = plan.objective > 0 ? template.groups[0]!.id : undefined;
  const r = await draftQuestions({ courseId, template, topics, cos, avoid });
  const out = toTestQuestions(r.questions, objectiveId);
  return { questions: out.questions, dropped: out.dropped, shortBy: r.shortBy, failed: r.failed };
}
