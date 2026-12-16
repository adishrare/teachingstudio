/**
 * Circuit simulation with ngspice (run in the browser as WebAssembly, in a worker: see
 * src/workers/spice.worker.ts). This file holds the parts that need no WebAssembly and are unit-tested:
 * reading SPICE numbers, checking a netlist before it is run, and turning the engine's output into
 * plain curves for drawing.
 *
 * A netlist is DATA. The checker only lets through the plain circuit commands listed in ALLOWED_DOT;
 * the ngspice scripting language (.control … .endc: shell, write, source, file access) and every
 * file-loading command (.include, .lib, .load, .osdi) are refused, and the size and length of the run
 * are capped so a netlist from an AI or a student cannot freeze the page.
 */

export const MAX_CHARS = 20_000;
export const MAX_LINES = 400;
export const MAX_POINTS = 20_000;
export const RUN_LIMIT_MS = 20_000;

const ALLOWED_DOT = new Set([
  "title", "end", "ends", "subckt", "param", "model", "op", "dc", "ac", "tran", "tf",
  "temp", "options", "option", "ic", "nodeset", "func", "global", "save", "meas", "measure",
]);
/** First letters of circuit elements: R L C V I E F G H D Q M J K B S W T X. */
const ELEMENT = /^[rlcvifeghdqmjkbswtx]/i;
const ANALYSES = ["op", "dc", "ac", "tran"] as const;
export type Analysis = (typeof ANALYSES)[number];

const SUFFIX: Record<string, number> = { t: 1e12, g: 1e9, meg: 1e6, k: 1e3, m: 1e-3, mil: 25.4e-6, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };

/** "4.7k" → 4700, "100n" → 1e-7, "1meg" → 1e6, "2e-3" → 0.002; null when it is not a number. */
export function parseSpiceNumber(s: string): number | null {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)([a-z]*)$/i.exec(s.trim());
  if (!m) return null;
  const base = Number(m[1]);
  const tail = m[2]!.toLowerCase();
  if (!tail) return base;
  // SPICE ignores trailing unit letters ("10uF", "5V"): the scale is the longest known prefix.
  for (const key of ["meg", "mil", "t", "g", "k", "m", "u", "n", "p", "f"]) {
    if (tail.startsWith(key)) return base * SUFFIX[key]!;
  }
  return base; // "5v", "10ohm": a unit with no scale
}

export interface NetlistInfo {
  analysis: Analysis;
  /** The netlist to hand to ngspice: title first, continuation lines joined, ".end" last. */
  netlist: string;
  /** Traces the author asked to see, from a line like "* plot: v(out) v(in)". */
  plot: string[];
  /** How many points the run will produce (op: 1). */
  points: number;
}
export type NetlistCheck = ({ ok: true } & NetlistInfo) | { ok: false; error: string };

/** Join "+" continuation lines and drop blank lines; comments are kept apart for the plot request. */
function logicalLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trimEnd();
    if (!line.trim()) continue;
    if (line.trimStart().startsWith("+") && out.length > 1) out[out.length - 1] += " " + line.trimStart().slice(1).trim();
    else out.push(line);
  }
  return out;
}

function sweepPoints(analysis: Analysis, args: string[]): number | string {
  const n = (i: number) => parseSpiceNumber(args[i] ?? "");
  if (analysis === "op") return 1;
  if (analysis === "tran") {
    const step = n(0);
    const stop = n(1);
    if (step === null || stop === null || step <= 0 || stop <= 0) return "The .tran line needs a step and a stop time, for example “.tran 10u 5m”.";
    return Math.ceil(stop / step) + 1;
  }
  if (analysis === "ac") {
    const kind = (args[0] ?? "").toLowerCase();
    const pts = n(1);
    const f1 = n(2);
    const f2 = n(3);
    if (!["dec", "oct", "lin"].includes(kind) || pts === null || f1 === null || f2 === null || pts < 1 || f1 <= 0 || f2 < f1) {
      return "The .ac line should look like “.ac dec 20 10 1meg” (dec, oct or lin, points, start, stop).";
    }
    if (kind === "lin") return Math.ceil(pts);
    const decades = kind === "dec" ? Math.log10(f2 / f1) : Math.log2(f2 / f1);
    return Math.ceil(pts * decades) + 1;
  }
  // dc: ".dc V1 0 5 0.1"
  const start = n(1);
  const stop = n(2);
  const step = n(3);
  if (!args[0] || start === null || stop === null || step === null || step === 0) return "The .dc line should look like “.dc V1 0 5 0.1” (source, start, stop, step).";
  return Math.floor(Math.abs((stop - start) / step)) + 1;
}

export function checkNetlist(text: string): NetlistCheck {
  if (typeof text !== "string" || !text.trim()) return { ok: false, error: "There is no circuit to simulate." };
  if (text.length > MAX_CHARS) return { ok: false, error: `The circuit is too long (limit ${MAX_CHARS} characters).` };
  const lines = logicalLines(text);
  if (lines.length > MAX_LINES) return { ok: false, error: `The circuit has too many lines (limit ${MAX_LINES}).` };

  const plot: string[] = [];
  const body: string[] = [];
  let analysis: Analysis | null = null;
  let points = 1;
  let elements = 0;
  // The first line of a SPICE file is its title, whatever it says. Keep it harmless.
  const title = lines[0]!.startsWith(".") || lines[0]!.startsWith("*") ? "Circuit" : lines[0]!.replace(/[^\x20-\x7e]/g, "").slice(0, 80);
  const rest = lines[0]!.startsWith(".") || lines[0]!.startsWith("*") ? lines : lines.slice(1);

  for (const line of rest) {
    const t = line.trim();
    if (t.startsWith("*")) {
      const p = /^\*\s*plot\s*:\s*(.+)$/i.exec(t);
      if (p) for (const w of p[1]!.split(/[\s,]+/)) if (/^[a-z]{1,2}\([a-z0-9_.:#\-,]{1,40}\)$/i.test(w) && plot.length < 8) plot.push(w.toLowerCase());
      body.push(t);
      continue;
    }
    if (t.startsWith(".")) {
      const word = /^\.([a-z]+)/i.exec(t)?.[1]?.toLowerCase() ?? "";
      if (!ALLOWED_DOT.has(word)) {
        return { ok: false, error: `The command “.${word || "?"}” is not allowed. Only plain circuit commands (.op .dc .ac .tran .model .param .subckt …) can be run here.` };
      }
      if (word === "end" || word === "title") continue;
      if ((ANALYSES as readonly string[]).includes(word)) {
        if (analysis) return { ok: false, error: "Use one analysis only (.op, .dc, .ac or .tran) in a circuit." };
        analysis = word as Analysis;
        const args = t.split(/\s+/).slice(1);
        const p = sweepPoints(analysis, args);
        if (typeof p === "string") return { ok: false, error: p };
        points = p;
        if (points > MAX_POINTS) return { ok: false, error: `That analysis would make ${points.toLocaleString("en-IN")} points; the limit is ${MAX_POINTS.toLocaleString("en-IN")}. Use a larger step.` };
      }
      body.push(t);
      continue;
    }
    if (!ELEMENT.test(t)) return { ok: false, error: `The line “${t.slice(0, 30)}” does not start with a circuit element (R, L, C, V, I, D, Q, M, E, G, X …).` };
    if (/["'`|;\\]|\.\./.test(t)) return { ok: false, error: "A circuit line must not contain quotes, paths or command characters." };
    elements++;
    body.push(t);
  }
  if (!analysis) return { ok: false, error: "Add one analysis line: .op, .dc, .ac or .tran." };
  if (elements < 2) return { ok: false, error: "A circuit needs at least two parts." };
  if (!body.some((l) => /^[vi]/i.test(l))) return { ok: false, error: "A circuit needs a source (a V or I line)." };
  return { ok: true, analysis, netlist: [title, ...body, ".end"].join("\n"), plot, points };
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------
export interface Trace {
  name: string;
  unit: "V" | "A" | "dB" | "deg" | "";
  y: number[];
}
export interface SpiceCurves {
  analysis: Analysis;
  xName: string;
  xUnit: "s" | "Hz" | "V" | "A" | "";
  x: number[];
  traces: Trace[];
}

export type EngineData = { name: string; type: string; values: (number | { real: number; img: number })[] };
export interface EngineResult {
  dataType: "real" | "complex";
  data: EngineData[];
}

const isFiniteNum = (v: number) => Number.isFinite(v);
const unitOf = (type: string): Trace["unit"] => (type === "voltage" ? "V" : type === "current" ? "A" : "");

/** Engine output → x values and curves. AC gives gain in dB and phase in degrees for each trace. */
export function toCurves(res: EngineResult, analysis: Analysis, wanted: string[] = []): SpiceCurves {
  const xCol = analysis === "op" ? undefined : res.data[0];
  const x = (xCol?.values ?? []).map((v) => (typeof v === "number" ? v : v.real));
  const xUnit: SpiceCurves["xUnit"] = analysis === "tran" ? "s" : analysis === "ac" ? "Hz" : analysis === "dc" ? (/^i/i.test(xCol?.name ?? "") ? "A" : "V") : "";
  const rows = res.data.slice(analysis === "op" ? 0 : 1);
  const pick = (name: string) => rows.find((r) => r.name.toLowerCase() === name.toLowerCase());
  let cols = wanted.map(pick).filter((r): r is EngineData => !!r);
  if (!cols.length) {
    // Default: node voltages first (skip the internal "#branch" currents), at most 4.
    const volts = rows.filter((r) => r.type === "voltage" && !/#branch|\./.test(r.name));
    cols = (volts.length ? volts : rows).slice(0, 4);
  }
  const traces: Trace[] = [];
  for (const c of cols) {
    if (analysis === "ac") {
      const mag: number[] = [];
      const ph: number[] = [];
      for (const v of c.values) {
        const re = typeof v === "number" ? v : v.real;
        const im = typeof v === "number" ? 0 : v.img;
        mag.push(20 * Math.log10(Math.max(Math.hypot(re, im), 1e-300)));
        ph.push((Math.atan2(im, re) * 180) / Math.PI);
      }
      traces.push({ name: c.name, unit: "dB", y: mag }, { name: c.name, unit: "deg", y: ph });
    } else {
      traces.push({ name: c.name, unit: unitOf(c.type), y: c.values.map((v) => (typeof v === "number" ? v : v.real)) });
    }
  }
  return { analysis, xName: xCol?.name ?? "", xUnit, x: x.filter(isFiniteNum).length === x.length ? x : x.map((v) => (isFiniteNum(v) ? v : 0)), traces };
}

/** "3.3 V", "1.2 mA", "4.7 kHz": a value with a unit and an engineering prefix, for tables and axes. */
export function formatEng(v: number, unit = ""): string {
  if (!Number.isFinite(v)) return "—";
  if (v === 0) return `0 ${unit}`.trim();
  const a = Math.abs(v);
  const steps: [number, string][] = [[1e9, "G"], [1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"], [1e-12, "p"]];
  const [scale, p] = steps.find(([s]) => a >= s) ?? steps[steps.length - 1]!;
  return `${+(v / scale).toPrecision(4)} ${p}${unit}`.trim();
}
