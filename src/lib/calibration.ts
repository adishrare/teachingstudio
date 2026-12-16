/** Question calibration (migration 074): the teacher's browser fits the Rasch model on the CA answers and saves the difficulties. */
import { getSupabaseClient } from "./supabase";
import { fitRasch, itemAdvice, difficultyWord, type ItemFit, type Obs } from "./irt";

export interface CalibratedQuestion { id: string; text: string; co: string | null; bloom: number | null; savedDifficulty: number | null; savedAt: string | null; fit: ItemFit; words: string | null; advice: string | null }
export interface Calibration { students: number; enough: boolean; converged: boolean; questions: CalibratedQuestion[] }

interface DataRow { id: string; text: string; co: string | null; bloom: number | null; saved: number | null; savedAt: string | null }

export async function loadCalibration(courseId: string): Promise<Calibration | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc("irt_data", { p_course: courseId });
  const d = data as { ok: boolean; items: DataRow[]; obs: Obs[] } | null;
  if (error || !d || !d.ok) return null;
  const res = fitRasch(d.items.length, d.obs);
  return {
    students: res.persons, enough: res.enough, converged: res.converged,
    questions: d.items.map((it, k) => {
      const fit = res.items[k]!;
      return { id: it.id, text: it.text, co: it.co, bloom: it.bloom, savedDifficulty: it.saved === null ? null : Number(it.saved), savedAt: it.savedAt, fit, words: fit.difficulty === null ? null : difficultyWord(fit.difficulty), advice: itemAdvice(fit) };
    }),
  };
}

/** Saves difficulties for the questions that have a usable estimate. Returns how many were saved. */
export async function saveCalibration(courseId: string, cal: Calibration): Promise<number> {
  const sb = getSupabaseClient();
  if (!sb) return 0;
  const items = cal.questions.filter((q) => q.fit.difficulty !== null && q.fit.status !== "few").map((q) => ({ id: q.id, difficulty: q.fit.difficulty, se: q.fit.se, n: q.fit.n, infit: q.fit.infit }));
  if (!items.length) return 0;
  const { data } = await sb.rpc("irt_save", { p_course: courseId, p_items: items });
  const r = data as { ok: boolean; saved?: number } | null;
  return r?.ok ? r.saved ?? 0 : 0;
}

export async function startAdaptivePractice(courseId: string, cos: string[], n: number): Promise<{ id?: string; error?: string; adaptive?: boolean }> {
  const sb = getSupabaseClient();
  if (!sb) return { error: "failed" };
  const { data, error } = await sb.rpc("practice_start_adaptive", { p_course: courseId, p_cos: cos, p_n: n });
  const r = data as { ok: boolean; id?: string; error?: string; adaptive?: boolean } | null;
  if (error || !r) return { error: "failed" };
  return r.ok ? { id: r.id, adaptive: r.adaptive } : { error: r.error ?? "failed" };
}
