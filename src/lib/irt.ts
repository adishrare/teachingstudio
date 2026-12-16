/**
 * Item response theory, the simple (Rasch) kind. Each question gets one difficulty number and each student one ability number on the
 * same scale (logits: 0 is average difficulty, +1 is clearly harder, -1 clearly easier). The chance of a right answer is
 * 1 / (1 + e^-(ability - difficulty)). Everything is pure maths, free to run, and tested; the screens show plain words.
 *
 * Honest limits: this is joint maximum likelihood with a small bias correction. It needs enough students per question, one
 * connected group of students answering overlapping questions, and it can say nothing about a question everyone got right or wrong.
 */

export type Obs = readonly [item: number, person: number, correct: 0 | 1];

export type ItemStatus = "ok" | "rough" | "few" | "extreme";
export interface ItemFit {
  item: number;
  /** Logits; null when it cannot be worked out (extreme or too few answers). */
  difficulty: number | null;
  se: number | null;
  n: number;
  /** Share answering correctly, 0..1. */
  facility: number;
  status: ItemStatus;
  /** Infit mean-square: about 1 is as the model expects; high means unpredictable (unclear or mis-keyed), low means over-predictable. */
  infit: number | null;
}
export interface RaschResult { items: ItemFit[]; persons: number; converged: boolean; enough: boolean }

/** Minimum answers before a difficulty is shown at all / shown without the "rough" warning. */
export const MIN_ANSWERS_ROUGH = 15;
export const MIN_ANSWERS_OK = 30;
/** Fewer students than this in the whole calibration and nothing is reported as a difficulty. */
export const MIN_STUDENTS = 20;

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const clampStep = (s: number) => Math.max(-1, Math.min(1, s));

export function fitRasch(nItems: number, obs: readonly Obs[]): RaschResult {
  const persons = new Set(obs.map((o) => o[1])).size;
  const base: ItemFit[] = Array.from({ length: nItems }, (_, item) => ({ item, difficulty: null, se: null, n: 0, facility: 0, status: "few" as ItemStatus, infit: null }));
  const raw = new Map<number, { n: number; s: number }>();
  for (const [i, , c] of obs) {
    const r = raw.get(i) ?? { n: 0, s: 0 };
    r.n++; r.s += c; raw.set(i, r);
  }
  for (const f of base) {
    const r = raw.get(f.item);
    if (r) { f.n = r.n; f.facility = r.s / r.n; }
  }
  if (persons < MIN_STUDENTS) return { items: base, persons, converged: false, enough: false };

  // Drop extreme items (all right / all wrong) and extreme persons until nothing changes: they carry no information for this model.
  let keep = obs.filter((o) => base[o[0]]!.n >= MIN_ANSWERS_ROUGH);
  for (let pass = 0; pass < 4; pass++) {
    const it = new Map<number, { n: number; s: number }>(), pe = new Map<number, { n: number; s: number }>();
    for (const [i, p, c] of keep) {
      const a = it.get(i) ?? { n: 0, s: 0 }; a.n++; a.s += c; it.set(i, a);
      const b = pe.get(p) ?? { n: 0, s: 0 }; b.n++; b.s += c; pe.set(p, b);
    }
    const next = keep.filter(([i, p]) => { const a = it.get(i)!, b = pe.get(p)!; return a.s > 0 && a.s < a.n && b.s > 0 && b.s < b.n; });
    if (next.length === keep.length) break;
    keep = next;
  }
  const itemIds = [...new Set(keep.map((o) => o[0]))];
  const personIds = [...new Set(keep.map((o) => o[1]))];
  if (itemIds.length < 3 || personIds.length < MIN_STUDENTS) {
    for (const f of base) f.status = f.n >= MIN_ANSWERS_ROUGH && (f.facility === 0 || f.facility === 1) ? "extreme" : "few";
    return { items: base, persons, converged: false, enough: false };
  }
  const ii = new Map(itemIds.map((id, k) => [id, k])), pi = new Map(personIds.map((id, k) => [id, k]));
  const K = itemIds.length, N = personIds.length;
  const rows = keep.map(([i, p, c]) => [ii.get(i)!, pi.get(p)!, c] as const);
  const itemN = new Array<number>(K).fill(0), itemS = new Array<number>(K).fill(0), perN = new Array<number>(N).fill(0), perS = new Array<number>(N).fill(0);
  for (const [i, p, c] of rows) { itemN[i]!++; itemS[i]! += c; perN[p]!++; perS[p]! += c; }
  const b = itemN.map((n, k) => Math.log((n - itemS[k]!) / itemS[k]!));
  const mean0 = b.reduce((a, x) => a + x, 0) / K;
  for (let k = 0; k < K; k++) b[k]! -= mean0;
  const th = perN.map((n, k) => Math.log(perS[k]! / (n - perS[k]!)));

  let converged = false;
  for (let iter = 0; iter < 80; iter++) {
    const pe = new Array<number>(N).fill(0), pv = new Array<number>(N).fill(0), ie = new Array<number>(K).fill(0), iv = new Array<number>(K).fill(0);
    for (const [i, p] of rows) { const P = sigmoid(th[p]! - b[i]!); pe[p]! += P; pv[p]! += P * (1 - P); ie[i]! += P; iv[i]! += P * (1 - P); }
    let move = 0;
    for (let p = 0; p < N; p++) { const d = clampStep((perS[p]! - pe[p]!) / pv[p]!); th[p]! += d; move = Math.max(move, Math.abs(d)); }
    const e2 = new Array<number>(K).fill(0), v2 = new Array<number>(K).fill(0);
    for (const [i, p] of rows) { const P = sigmoid(th[p]! - b[i]!); e2[i]! += P; v2[i]! += P * (1 - P); }
    for (let k = 0; k < K; k++) { const d = clampStep((e2[k]! - itemS[k]!) / v2[k]!); b[k]! += d; move = Math.max(move, Math.abs(d)); }
    const m = b.reduce((a, x) => a + x, 0) / K;
    for (let k = 0; k < K; k++) b[k]! -= m;
    if (move < 0.001) { converged = true; break; }
  }
  // Bias correction for joint estimation (items per student, on average).
  const L = rows.length / N;
  const corr = L > 1 ? (L - 1) / L : 1;
  const sumSq = new Array<number>(K).fill(0), info = new Array<number>(K).fill(0);
  for (const [i, p, c] of rows) { const P = sigmoid(th[p]! - b[i]!); sumSq[i]! += (c - P) ** 2; info[i]! += P * (1 - P); }
  for (let k = 0; k < K; k++) {
    const f = base[itemIds[k]!]!;
    f.difficulty = Math.round(b[k]! * corr * 100) / 100;
    f.se = Math.round((1 / Math.sqrt(info[k]!)) * 100) / 100;
    f.infit = Math.round((sumSq[k]! / info[k]!) * 100) / 100;
    f.status = f.n >= MIN_ANSWERS_OK ? "ok" : "rough";
  }
  for (const f of base) if (f.difficulty === null) f.status = f.n >= MIN_ANSWERS_ROUGH && (f.facility === 0 || f.facility === 1) ? "extreme" : "few";
  return { items: base, persons, converged, enough: true };
}

export type DifficultyWord = "easy" | "medium" | "hard";
export const difficultyWord = (b: number): DifficultyWord => (b <= -1 ? "easy" : b >= 1 ? "hard" : "medium");

/** One plain-words line a teacher can act on, or null when the question looks fine. */
export function itemAdvice(f: ItemFit): string | null {
  if (f.status === "extreme") return f.facility === 1 ? "Everyone answered this correctly, so it tells you nothing about who is stronger." : "No one answered this correctly. Check the answer key and the wording.";
  if (f.status === "few") return "Not enough answers yet to judge this question.";
  if (f.infit !== null && f.infit > 1.4) return "Behaves unpredictably: strong students miss it or weak ones get it. Check for a wrong key or unclear wording.";
  if (f.infit !== null && f.infit < 0.6) return "Very predictable. It may be giving the answer away or testing something already known.";
  if (f.status === "rough") return "Rough estimate: fewer than 30 answers so far.";
  return null;
}

/** A student's ability from the difficulties of the questions they answered. A mild prior (centred on 0) keeps a perfect or zero score finite. */
export function estimateAbility(answers: { difficulty: number; correct: boolean }[], priorSd = 1.5): { theta: number; n: number } {
  let t = 0;
  for (let i = 0; i < 12; i++) {
    let g = -t / (priorSd * priorSd), h = 1 / (priorSd * priorSd);
    for (const a of answers) { const P = sigmoid(t - a.difficulty); g += (a.correct ? 1 : 0) - P; h += P * (1 - P); }
    const d = clampStep(g / h);
    t += d;
    if (Math.abs(d) < 0.001) break;
  }
  return { theta: Math.round(t * 100) / 100, n: answers.length };
}

/** Success chance 0..1. */
export const successChance = (ability: number, difficulty: number): number => sigmoid(ability - difficulty);

/** For practice we aim for about 70% success (learning without frustration): the difficulty at which that chance holds. */
export const PRACTICE_TARGET_SUCCESS = 0.7;
export const practiceTargetDifficulty = (ability: number): number => ability - Math.log(PRACTICE_TARGET_SUCCESS / (1 - PRACTICE_TARGET_SUCCESS));

/**
 * The next questions for a student: calibrated questions closest to the target difficulty first, never repeating questions already seen,
 * with at most `perCo` from one outcome so the set stays mixed. Questions without a difficulty are used only to fill the set.
 */
export function pickAdaptive(
  pool: { id: string; co: string; difficulty: number | null }[],
  ability: number,
  n: number,
  seen: ReadonlySet<string> = new Set(),
  perCo = 3,
  jitter: () => number = Math.random,
): string[] {
  const target = practiceTargetDifficulty(ability);
  const fresh = pool.filter((q) => !seen.has(q.id));
  const rank = (q: { difficulty: number | null }) => (q.difficulty === null ? 99 : Math.abs(q.difficulty - target) + jitter() * 0.4);
  const sorted = [...fresh].sort((a, b) => rank(a) - rank(b));
  const out: string[] = [], per = new Map<string, number>();
  for (const q of sorted) {
    if (out.length >= n) break;
    if ((per.get(q.co) ?? 0) >= perCo) continue;
    per.set(q.co, (per.get(q.co) ?? 0) + 1);
    out.push(q.id);
  }
  for (const q of sorted) { if (out.length >= n) break; if (!out.includes(q.id)) out.push(q.id); }
  return out;
}

/** The share of a pool that can be matched to the student's level, as a plain test for whether adaptive practice is worth switching on. */
export const calibratedShare = (pool: { difficulty: number | null }[]): number => (pool.length ? pool.filter((q) => q.difficulty !== null).length / pool.length : 0);
