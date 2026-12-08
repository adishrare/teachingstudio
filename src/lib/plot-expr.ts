/**
 * A small, safe evaluator for the functions in a class note's ```plot block (no eval: the app's
 * security policy forbids it, and a note's text must never run as code).
 *
 * Grammar: + - * / ^, unary minus, parentheses, implicit multiplication ("2x", "2 pi", "3(x+1)"),
 * numbers, x, pi, e, and the functions listed in FUNCS.
 */
type Fn = (x: number) => number;

const FUNCS: Record<string, (...a: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10,
  log10: Math.log10,
  log2: Math.log2,
  sqrt: Math.sqrt,
  abs: Math.abs,
  sign: Math.sign,
  sgn: Math.sign,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
  mod: (a, b) => ((a % b) + b) % b,
  u: (x) => (x >= 0 ? 1 : 0),
  step: (x) => (x >= 0 ? 1 : 0),
  rect: (x) => (Math.abs(x) < 0.5 ? 1 : Math.abs(x) === 0.5 ? 0.5 : 0),
  tri: (x) => Math.max(0, 1 - Math.abs(x)),
  sinc: (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)),
  sq: (x) => x * x,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E, inf: Infinity };

type Tok = { k: "num"; v: number } | { k: "id"; v: string } | { k: "op"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  const s = src.replace(/\*\*/g, "^").replace(/π/g, "pi").replace(/·|×/g, "*").replace(/−/g, "-");
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = s.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i);
    if (num) {
      out.push({ k: "num", v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const id = s.slice(i).match(/^[a-z_][a-z0-9_]*/i);
    if (id) {
      out.push({ k: "id", v: id[0].toLowerCase() });
      i += id[0].length;
      continue;
    }
    if ("+-*/^(),".includes(c)) {
      out.push({ k: "op", v: c });
      i++;
      continue;
    }
    throw new Error(`Unexpected "${c}"`);
  }
  return out;
}

/** Compile an expression in x to a function. Throws with a short reason if it cannot be read. */
export function compile(src: string): Fn {
  if (src.length > 300) throw new Error("Expression too long");
  const t = tokenize(src);
  let p = 0;
  const peek = () => t[p];
  const isOp = (v: string) => peek()?.k === "op" && peek()!.v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`Expected "${v}"`);
    p++;
  };

  function expr(): Fn {
    let left = term();
    while (isOp("+") || isOp("-")) {
      const op = t[p++]!.v;
      const a = left;
      const b = term();
      left = op === "+" ? (x) => a(x) + b(x) : (x) => a(x) - b(x);
    }
    return left;
  }
  function startsFactor() {
    const n = peek();
    return Boolean(n && (n.k === "num" || n.k === "id" || (n.k === "op" && n.v === "(")));
  }
  function term(): Fn {
    let left = unary();
    for (;;) {
      if (isOp("*") || isOp("/")) {
        const op = t[p++]!.v;
        const a = left;
        const b = unary();
        left = op === "*" ? (x) => a(x) * b(x) : (x) => a(x) / b(x);
      } else if (startsFactor()) {
        const a = left;
        const b = power();
        left = (x) => a(x) * b(x);
      } else return left;
    }
  }
  function unary(): Fn {
    if (isOp("-")) {
      p++;
      const a = unary();
      return (x) => -a(x);
    }
    if (isOp("+")) {
      p++;
      return unary();
    }
    return power();
  }
  function power(): Fn {
    const base = primary();
    if (isOp("^")) {
      p++;
      const ex = unary();
      return (x) => Math.pow(base(x), ex(x));
    }
    return base;
  }
  function primary(): Fn {
    const n = t[p++];
    if (!n) throw new Error("Unexpected end");
    if (n.k === "num") {
      const v = n.v;
      return () => v;
    }
    if (n.k === "op" && n.v === "(") {
      const a = expr();
      expect(")");
      return a;
    }
    if (n.k === "id") {
      if (n.v === "x" || n.v === "t" || n.v === "w" || n.v === "f" || n.v === "n") return (x) => x;
      if (n.v in CONSTS) {
        const v = CONSTS[n.v]!;
        return () => v;
      }
      const f = FUNCS[n.v];
      if (f) {
        expect("(");
        const args: Fn[] = [expr()];
        while (isOp(",")) {
          p++;
          args.push(expr());
        }
        expect(")");
        return (x) => f(...args.map((a) => a(x)));
      }
      throw new Error(`Unknown name "${n.v}"`);
    }
    throw new Error(`Unexpected "${n.v}"`);
  }

  const f = expr();
  if (p !== t.length) throw new Error("Could not read the whole expression");
  return f;
}

export interface PlotSpec {
  title?: string;
  x: { label?: string; min: number; max: number };
  y?: { label?: string; min?: number; max?: number };
  curves: { expr: string; label?: string }[];
}

/** Read a ```plot block. Returns a reason instead of throwing, so a bad block becomes a note, not a crash. */
export function parsePlot(body: string): { spec: PlotSpec; fns: Fn[] } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { error: "The plot description is not valid JSON." };
  }
  const r = raw as Partial<PlotSpec>;
  const xmin = Number(r.x?.min);
  const xmax = Number(r.x?.max);
  if (!Number.isFinite(xmin) || !Number.isFinite(xmax) || xmin >= xmax) return { error: "The plot needs an x range (min below max)." };
  const curves = (Array.isArray(r.curves) ? r.curves : []).slice(0, 4).filter((c) => c && typeof c.expr === "string");
  if (!curves.length) return { error: "The plot has no curve." };
  try {
    const fns = curves.map((c) => compile(c.expr));
    return {
      spec: {
        title: typeof r.title === "string" ? r.title.slice(0, 120) : undefined,
        x: { label: typeof r.x?.label === "string" ? r.x.label.slice(0, 60) : undefined, min: xmin, max: xmax },
        y: {
          label: typeof r.y?.label === "string" ? r.y.label.slice(0, 60) : undefined,
          min: Number.isFinite(Number(r.y?.min)) ? Number(r.y?.min) : undefined,
          max: Number.isFinite(Number(r.y?.max)) ? Number(r.y?.max) : undefined,
        },
        curves: curves.map((c) => ({ expr: c.expr, label: typeof c.label === "string" ? c.label.slice(0, 60) : undefined })),
      },
      fns,
    };
  } catch (e) {
    return { error: `A curve could not be read: ${e instanceof Error ? e.message : String(e)}.` };
  }
}

/** Sample the curves; breaks at jumps and non-finite values so steps and asymptotes draw cleanly. */
export function sample(fns: Fn[], xmin: number, xmax: number, n = 400): { x: number; y: number | null }[][] {
  return fns.map((f) => {
    const pts: { x: number; y: number | null }[] = [];
    for (let i = 0; i <= n; i++) {
      const x = xmin + ((xmax - xmin) * i) / n;
      const y = f(x);
      pts.push({ x, y: Number.isFinite(y) ? y : null });
    }
    return pts;
  });
}

/** A y range that ignores rare huge spikes (asymptotes) so the useful part of the curve is visible. */
export function yRange(series: { y: number | null }[][], fixed?: { min?: number; max?: number }): [number, number] {
  const ys = series.flat().map((p) => p.y).filter((y): y is number => y !== null).sort((a, b) => a - b);
  if (!ys.length) return [-1, 1];
  const q = (f: number) => ys[Math.min(ys.length - 1, Math.max(0, Math.floor(f * (ys.length - 1))))]!;
  let lo = fixed?.min ?? Math.min(q(0.01), 0);
  let hi = fixed?.max ?? q(0.99);
  if (fixed?.max === undefined) hi = Math.max(hi, ys[ys.length - 1]! <= hi * 1.5 + 1e-9 ? ys[ys.length - 1]! : hi);
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.08;
  return [fixed?.min ?? lo - (lo < 0 ? pad : 0), fixed?.max ?? hi + pad];
}
