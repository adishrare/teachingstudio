/**
 * Assessment quality measures that go beyond marks: how well a test's questions hang together (reliability), what the wrong options do
 * (distractor analysis), and how much a student gained relative to the room they had left (normalised learning gain).
 * Every function is pure so it can be tested; the screens only show the results in plain words.
 */

/** Cronbach's alpha for a students × items matrix of marks. With 0/1 marks it equals KR-20. Null when it cannot be worked out. */
export function cronbachAlpha(matrix: number[][]): number | null {
  const n = matrix.length;
  const k = matrix[0]?.length ?? 0;
  if (n < 5 || k < 2 || matrix.some((r) => r.length !== k)) return null;
  const variance = (xs: number[]) => {
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    return xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length;
  };
  const totalVar = variance(matrix.map((r) => r.reduce((a, b) => a + b, 0)));
  if (totalVar === 0) return null;
  let sumItemVar = 0;
  for (let j = 0; j < k; j++) sumItemVar += variance(matrix.map((r) => r[j]!));
  return Math.round((k / (k - 1)) * (1 - sumItemVar / totalVar) * 1000) / 1000;
}
export const kr20 = cronbachAlpha;

export interface Reliability { value: number | null; label: string; advice: string }
/** Plain-words reading of a reliability figure. Short tests (few questions) naturally score lower. */
export function reliabilityNote(alpha: number | null, items: number): Reliability {
  if (alpha === null) return { value: null, label: "Not enough data", advice: "Needs at least 5 students and 2 questions with some variation in the scores." };
  const short = items < 10 ? " Tests with fewer than 10 questions often score lower on this measure even when the questions are good." : "";
  if (alpha >= 0.8) return { value: alpha, label: "Good", advice: "The questions work together well as a measure of the same thing." + short };
  if (alpha >= 0.7) return { value: alpha, label: "Acceptable", advice: "Fine for class use. Look at the weakest questions if you want to improve it." + short };
  if (alpha >= 0.5) return { value: alpha, label: "Low", advice: "The questions measure rather different things, or some are unclear. Review the flagged questions." + short };
  return { value: alpha, label: "Poor", advice: "Marks on this test say little about one skill. Check for mis-keyed or unclear questions before relying on it." + short };
}

export type OptionStatus = "key" | "working" | "unused" | "too-attractive";
export interface OptionRow { label: "A" | "B" | "C" | "D"; count: number; pct: number; correct: boolean; status: OptionStatus }
/**
 * What each option did. A wrong option chosen by under 5% of the students who answered did no work ("unused"); one chosen by more than the
 * right answer is "too-attractive" (the key may be wrong, or the stem misleading).
 */
export function distractorRows(optionCounts: number[], correctIndex: number): OptionRow[] {
  const total = optionCounts.reduce((a, b) => a + b, 0);
  const keyCount = optionCounts[correctIndex] ?? 0;
  return (["A", "B", "C", "D"] as const).map((label, i) => {
    const count = optionCounts[i] ?? 0;
    const correct = i === correctIndex;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    const status: OptionStatus = correct ? "key" : total >= 10 && count > keyCount ? "too-attractive" : total >= 10 && pct < 5 ? "unused" : "working";
    return { label, count, pct, correct, status };
  });
}

/** Hake's normalised gain for one person: the share of the possible improvement that happened. Null when there was no room to improve. */
export function normalisedGain(prePct: number, postPct: number): number | null {
  if (!Number.isFinite(prePct) || !Number.isFinite(postPct) || prePct >= 100) return null;
  return Math.round(((postPct - prePct) / (100 - prePct)) * 100) / 100;
}
export type GainBand = "high" | "medium" | "low";
export const gainBand = (g: number): GainBand => (g >= 0.7 ? "high" : g >= 0.3 ? "medium" : "low");
export const gainWords = (g: number | null): string =>
  g === null ? "no room to improve" : g >= 0.7 ? "high gain" : g >= 0.3 ? "medium gain" : g >= 0 ? "low gain" : "went down";

/** A student's own practice progress: first and latest finished sets, as percentages, plus the gain between them. */
export function practiceProgress(sets: { score: number | null; total: number; submitted: boolean; at: string }[]): { first: number; latest: number; gain: number | null; sets: number } | null {
  const done = sets.filter((s) => s.submitted && s.score !== null && s.total > 0).sort((a, b) => a.at.localeCompare(b.at));
  if (done.length < 2) return null;
  const pct = (s: (typeof done)[number]) => Math.round((100 * (s.score as number)) / s.total);
  const first = pct(done[0]!);
  const latest = pct(done[done.length - 1]!);
  return { first, latest, gain: normalisedGain(first, latest), sets: done.length };
}
