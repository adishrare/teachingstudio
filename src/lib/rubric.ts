/** Rubric text the teacher types: one criterion per line, "Name | marks | what earns the marks". Pure, so it is tested. */
import type { RubricCriterion } from "./store";

export const RUBRIC_MIN = 2;
export const RUBRIC_MAX = 6;

export function parseRubricText(text: string, total: number): { ok: true; rubric: RubricCriterion[] } | { ok: false; error: string } {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < RUBRIC_MIN || lines.length > RUBRIC_MAX) return { ok: false, error: `Write ${RUBRIC_MIN} to ${RUBRIC_MAX} criteria, one per line.` };
  const rubric: RubricCriterion[] = [];
  for (const [k, line] of lines.entries()) {
    const [name = "", marksText = "", ...rest] = line.split("|").map((x) => x.trim());
    const marks = Number(marksText);
    if (!name) return { ok: false, error: `Line ${k + 1} needs a name before the first |.` };
    if (!Number.isFinite(marks) || marks <= 0 || marks > 20 || Math.round(marks * 2) !== marks * 2) return { ok: false, error: `Line ${k + 1}: marks must be a number in steps of 0.5, like 2 or 1.5.` };
    rubric.push({ name: name.slice(0, 60), marks, descriptor: rest.join(" | ").slice(0, 300) });
  }
  const sum = rubric.reduce((a, r) => a + r.marks, 0);
  if (Math.abs(sum - total) > 0.001) return { ok: false, error: `The criteria add up to ${sum} but the question is worth ${total}.` };
  return { ok: true, rubric };
}

export const rubricToText = (r: RubricCriterion[] | undefined): string => (r ?? []).map((c) => `${c.name} | ${c.marks} | ${c.descriptor}`).join("\n");
