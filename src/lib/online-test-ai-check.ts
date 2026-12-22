/** The teacher asks the AI to read the written answers of an online test against the model answers. The AI only PROPOSES marks and a short comment.
 *  Names never leave: the AI sees the question, the model answer and the answer text, numbered. Nothing becomes a mark until the teacher confirms it. */
import { proposeMarks } from "./assignment-ai";
import { saveAiProposals, writtenAnswers, type WrittenAnswer } from "./online-test-exam";

export const roundHalf = (n: number) => Math.round(n * 2) / 2;

/** Groups the answers still to be marked by question, each group at most `size` answers. */
export function batches(list: WrittenAnswer[], size = 40): WrittenAnswer[][] {
  const by = new Map<string, WrittenAnswer[]>();
  for (const a of list) if (!a.confirmed && (a.answerText ?? "").trim()) by.set(a.questionId, [...(by.get(a.questionId) ?? []), a]);
  return [...by.values()].flatMap((g) => Array.from({ length: Math.ceil(g.length / size) }, (_, i) => g.slice(i * size, (i + 1) * size)));
}

export async function aiCheckTest(courseId: string, testId: string): Promise<{ ok: true; proposed: number; left: number } | { ok: false; error: string }> {
  const w = await writtenAnswers(testId);
  if (!w.ok) return w;
  let proposed = 0, left = 0;
  const perAttempt = new Map<string, { questionId: string; marks: number; comment: string }[]>();
  try {
    for (const group of batches(w.answers)) {
      const q = group[0]!;
      const cap = Math.min(20, q.marks), factor = q.marks / cap; // the marking service takes up to 20 marks; scale the answer back to the real marks
      const r = await proposeMarks({ courseId, question: { prompt: q.prompt, modelAnswer: q.modelAnswer, marks: cap }, answers: group.map((a, i) => ({ i, text: a.answerText ?? "" })) });
      left += r.missing.length;
      for (const m of r.marks) {
        const a = group[m.i];
        if (!a) continue;
        perAttempt.set(a.attemptId, [...(perAttempt.get(a.attemptId) ?? []), { questionId: a.questionId, marks: Math.min(q.marks, roundHalf(m.marks * factor)), comment: m.comment }]);
        proposed++;
      }
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "The AI could not check the answers." };
  }
  for (const [attempt, items] of perAttempt) { const r = await saveAiProposals(attempt, items); if (!r.ok) return r; }
  return { ok: true, proposed, left };
}
