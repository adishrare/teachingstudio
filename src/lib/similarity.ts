/**
 * Copying check (DPR SIM-1 to SIM-4). After an assignment closes, the answers to each question are compared
 * with each other, inside the teacher's browser (nothing is sent anywhere). A flag is a pointer to look at,
 * never proof, and it never changes a mark.
 */

export interface AnswerInput {
  studentId: string;
  text: string;
}

export interface Passage {
  /** The shared words, as written in the first answer. */
  text: string;
  words: number;
}

export interface Flag {
  a: string;
  b: string;
  /** 0 to 100: how much of the shorter answer's wording is shared. */
  score: number;
  passages: Passage[];
}

export interface CheckOptions {
  /** Flag pairs at or above this score (0 to 100). */
  threshold?: number;
  /** Words in a shared run before it counts (a shingle). */
  shingle?: number;
  /** Answers shorter than this many words are not compared: short answers match by chance. */
  minWords?: number;
  /** Text to ignore: the question itself and the model answer, which students may quote. */
  ignore?: string[];
}

export const DEFAULTS = { threshold: 60, shingle: 4, minWords: 20 };

/** Words only, lower case, without LaTeX commands and punctuation. */
export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\\[a-z]+/g, " ")
    .replace(/[^\p{L}\p{N}.+\-*/=^<>]+/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[.,;:]+|[.,;:]+$/g, ""))
    .filter(Boolean);
}

function shingles(words: string[], k: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + k <= words.length; i++) out.add(words.slice(i, i + k).join(" "));
  return out;
}

/** Shared runs of at least `min` words, longest first, found by walking the second answer against the first. */
export function sharedPassages(a: string[], b: string[], min: number): { start: number; len: number }[] {
  const index = new Map<string, number[]>();
  for (let i = 0; i < a.length; i++) {
    const list = index.get(a[i]!) ?? [];
    list.push(i);
    index.set(a[i]!, list);
  }
  const used = new Array<boolean>(a.length).fill(false);
  const runs: { start: number; len: number }[] = [];
  for (let j = 0; j < b.length; j++) {
    let best = { start: -1, len: 0 };
    for (const i of index.get(b[j]!) ?? []) {
      if (used[i]) continue;
      let n = 0;
      while (i + n < a.length && j + n < b.length && !used[i + n] && a[i + n] === b[j + n]) n++;
      if (n > best.len) best = { start: i, len: n };
    }
    if (best.len >= min) {
      for (let n = 0; n < best.len; n++) used[best.start + n] = true;
      runs.push(best);
      j += best.len - 1;
    }
  }
  return runs.sort((x, y) => y.len - x.len);
}

/** Compare every pair of answers to one question. Flags are sorted from the most similar. */
export function checkCopying(answers: AnswerInput[], opts: CheckOptions = {}): Flag[] {
  const k = opts.shingle ?? DEFAULTS.shingle;
  const minWords = opts.minWords ?? DEFAULTS.minWords;
  const threshold = opts.threshold ?? DEFAULTS.threshold;
  const skip = new Set<string>();
  for (const t of opts.ignore ?? []) shingles(tokens(t), k).forEach((s) => skip.add(s));
  const rows = answers
    .map((x) => {
      const words = tokens(x.text);
      const set = shingles(words, k);
      skip.forEach((s) => set.delete(s));
      return { id: x.studentId, words, set };
    })
    .filter((r) => r.words.length >= minWords && r.set.size > 0);
  const flags: Flag[] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const A = rows[i]!;
      const B = rows[j]!;
      let shared = 0;
      const [small, big] = A.set.size <= B.set.size ? [A.set, B.set] : [B.set, A.set];
      for (const s of small) if (big.has(s)) shared++;
      const score = Math.round((100 * shared) / small.size);
      if (score < threshold) continue;
      const passages = sharedPassages(A.words, B.words, Math.max(k, 6)).slice(0, 6).map((r) => ({ text: A.words.slice(r.start, r.start + r.len).join(" "), words: r.len }));
      flags.push({ a: A.id, b: B.id, score, passages });
    }
  }
  return flags.sort((x, y) => y.score - x.score);
}

/** Pairs that share answers form groups (A matches B, B matches C: one group of three). */
export function groupFlags(flags: Flag[]): string[][] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    const p = parent.get(x) ?? x;
    if (p === x) return x;
    const r = find(p);
    parent.set(x, r);
    return r;
  };
  for (const f of flags) parent.set(find(f.a), find(f.b));
  const groups = new Map<string, Set<string>>();
  for (const f of flags) {
    for (const id of [f.a, f.b]) {
      const r = find(id);
      groups.set(r, (groups.get(r) ?? new Set()).add(id));
    }
  }
  return [...groups.values()].map((g) => [...g]).sort((x, y) => y.length - x.length);
}

/** Splits an answer into pieces, marking the words that fall inside a shared passage (for highlighting). */
export function highlightAnswer(text: string, passages: Passage[]): { text: string; hit: boolean }[] {
  const needles = passages.map((p) => p.text.split(" "));
  const pieces = text.split(/(\s+)/);
  const norm = pieces.map((p) => (/^\s+$/.test(p) ? "" : tokens(p).join(" ")));
  const hit = new Array<boolean>(pieces.length).fill(false);
  for (const words of needles) {
    // positions of non-space pieces that carry a word
    const idx = norm.map((n, i) => (n ? i : -1)).filter((i) => i >= 0);
    for (let s = 0; s + words.length <= idx.length; s++) {
      if (words.every((w, n) => norm[idx[s + n]!] === w)) {
        for (let i = idx[s]!; i <= idx[s + words.length - 1]!; i++) hit[i] = true;
      }
    }
  }
  const out: { text: string; hit: boolean }[] = [];
  pieces.forEach((p, i) => {
    const last = out[out.length - 1];
    if (last && last.hit === hit[i]) last.text += p;
    else out.push({ text: p, hit: hit[i]! });
  });
  return out;
}
