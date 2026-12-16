/**
 * The Circuit lab's drawing model: parts on a grid joined by wires, and the step from that drawing to
 * a SPICE netlist that src/lib/spice.ts checks and ngspice runs. No drawing code lives here, so all of
 * it is unit-tested, including runs of the real engine on the example circuits.
 *
 * Rules a student can rely on (they are shown in the editor):
 *  - Parts and wires sit on a grid. A part's pins are at grid points.
 *  - Wires run straight, left-right or up-down. Everything that shares a grid point is connected,
 *    so wires that cross at a grid point are joined (the editor draws a dot there).
 *  - Net labels with the same name are connected, even with no wire between them.
 *  - The ground part is node 0. Every circuit needs one and a source.
 */
import { checkNetlist, parseSpiceNumber, type Analysis } from "./spice";

export const GRID_W = 48;
export const GRID_H = 32;
export const MAX_PARTS = 150;
export const MAX_WIRES = 500;

export type Rot = 0 | 90 | 180 | 270;
export type PartType = "R" | "C" | "L" | "V" | "I" | "GND" | "LABEL" | "D" | "LED" | "ZENER" | "NPN" | "PNP" | "NMOS" | "PMOS" | "OPAMP";
export type Params = Record<string, string>;

export interface Part {
  id: string;
  type: PartType;
  x: number;
  y: number;
  rot: Rot;
  params: Params;
}
export interface Wire {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
export interface Circuit {
  parts: Part[];
  wires: Wire[];
}

export interface ParamDef {
  key: string;
  label: string;
  def: string;
  /** A fixed list of choices instead of free text. */
  options?: [value: string, label: string][];
  /** Shown only when this returns true (for example the frequency of a sine source). */
  when?: (p: Params) => boolean;
  /** Must be a positive number (R, L, C, frequency …). */
  positive?: boolean;
  /** Plain text such as a net label, not a number. */
  text?: boolean;
}
export interface PinDef {
  name: string;
  x: number;
  y: number;
}
export interface PartDef {
  type: PartType;
  label: string;
  /** What the part is called in the parts list, for screen readers and tooltips. */
  hint: string;
  pins: PinDef[];
  /** Bounding box in grid units, before rotation: [x0, y0, x1, y1]. */
  box: [number, number, number, number];
  params: ParamDef[];
  defaultRot: Rot;
  /** Designator letter shown on the drawing: R1, C2 … */
  letter: string;
}

const isKind = (...k: string[]) => (p: Params) => k.includes(p.kind ?? "dc");

export const PARTS: Record<PartType, PartDef> = {
  R: { type: "R", label: "Resistor", hint: "Resistor", letter: "R", pins: [{ name: "a", x: -2, y: 0 }, { name: "b", x: 2, y: 0 }], box: [-2, -0.6, 2, 0.6], defaultRot: 0, params: [{ key: "value", label: "Resistance (Ω)", def: "1k", positive: true }] },
  C: { type: "C", label: "Capacitor", hint: "Capacitor", letter: "C", pins: [{ name: "a", x: -2, y: 0 }, { name: "b", x: 2, y: 0 }], box: [-2, -0.8, 2, 0.8], defaultRot: 0, params: [{ key: "value", label: "Capacitance (F)", def: "100n", positive: true }] },
  L: { type: "L", label: "Inductor", hint: "Inductor", letter: "L", pins: [{ name: "a", x: -2, y: 0 }, { name: "b", x: 2, y: 0 }], box: [-2, -0.6, 2, 0.4], defaultRot: 0, params: [{ key: "value", label: "Inductance (H)", def: "10m", positive: true }] },
  V: {
    type: "V", label: "Voltage source", hint: "Voltage source, + pin first", letter: "V", pins: [{ name: "+", x: -2, y: 0 }, { name: "-", x: 2, y: 0 }], box: [-2, -1, 2, 1], defaultRot: 90,
    params: [
      { key: "kind", label: "Type", def: "dc", options: [["dc", "DC (steady)"], ["ac", "AC (for a frequency sweep)"], ["sine", "Sine wave"], ["pulse", "Square pulse"]] },
      { key: "value", label: "Volts (level, or peak)", def: "5" },
      { key: "freq", label: "Frequency (Hz)", def: "1k", positive: true, when: isKind("sine", "pulse") },
    ],
  },
  I: { type: "I", label: "Current source", hint: "DC current source, arrow shows the direction", letter: "I", pins: [{ name: "from", x: -2, y: 0 }, { name: "to", x: 2, y: 0 }], box: [-2, -1, 2, 1], defaultRot: 90, params: [{ key: "value", label: "Amps", def: "1m" }] },
  GND: { type: "GND", label: "Ground", hint: "Ground (0 V reference)", letter: "", pins: [{ name: "g", x: 0, y: 0 }], box: [-0.8, 0, 0.8, 1.4], defaultRot: 0, params: [] },
  LABEL: { type: "LABEL", label: "Net label", hint: "Names a wire, so you can plot it", letter: "", pins: [{ name: "n", x: 0, y: 0 }], box: [0, -0.5, 2.4, 0.5], defaultRot: 0, params: [{ key: "name", label: "Name (letters and digits)", def: "out", text: true }] },
  D: { type: "D", label: "Diode", hint: "Diode, triangle points to the cathode", letter: "D", pins: [{ name: "a", x: -2, y: 0 }, { name: "k", x: 2, y: 0 }], box: [-2, -0.8, 2, 0.8], defaultRot: 0, params: [] },
  LED: { type: "LED", label: "LED", hint: "Light-emitting diode (about 1.9 V when on)", letter: "D", pins: [{ name: "a", x: -2, y: 0 }, { name: "k", x: 2, y: 0 }], box: [-2, -1.4, 2, 0.8], defaultRot: 0, params: [] },
  ZENER: { type: "ZENER", label: "Zener diode", hint: "Zener diode", letter: "D", pins: [{ name: "a", x: -2, y: 0 }, { name: "k", x: 2, y: 0 }], box: [-2, -0.8, 2, 0.8], defaultRot: 0, params: [{ key: "vz", label: "Zener voltage (V)", def: "5.1", positive: true }] },
  NPN: { type: "NPN", label: "NPN transistor", hint: "NPN transistor: base left, collector top, emitter bottom", letter: "Q", pins: [{ name: "b", x: -2, y: 0 }, { name: "c", x: 2, y: -2 }, { name: "e", x: 2, y: 2 }], box: [-2, -2, 2, 2], defaultRot: 0, params: [{ key: "bf", label: "Current gain (β)", def: "100", positive: true }] },
  PNP: { type: "PNP", label: "PNP transistor", hint: "PNP transistor: base left, emitter top, collector bottom", letter: "Q", pins: [{ name: "b", x: -2, y: 0 }, { name: "e", x: 2, y: -2 }, { name: "c", x: 2, y: 2 }], box: [-2, -2, 2, 2], defaultRot: 0, params: [{ key: "bf", label: "Current gain (β)", def: "100", positive: true }] },
  NMOS: { type: "NMOS", label: "N-MOSFET", hint: "N-channel MOSFET: gate left, drain top, source bottom", letter: "M", pins: [{ name: "g", x: -2, y: 0 }, { name: "d", x: 2, y: -2 }, { name: "s", x: 2, y: 2 }], box: [-2, -2, 2, 2], defaultRot: 0, params: [{ key: "vto", label: "Threshold voltage (V)", def: "1" }] },
  PMOS: { type: "PMOS", label: "P-MOSFET", hint: "P-channel MOSFET: gate left, source top, drain bottom", letter: "M", pins: [{ name: "g", x: -2, y: 0 }, { name: "s", x: 2, y: -2 }, { name: "d", x: 2, y: 2 }], box: [-2, -2, 2, 2], defaultRot: 0, params: [{ key: "vto", label: "Threshold voltage (V)", def: "-1" }] },
  OPAMP: { type: "OPAMP", label: "Op-amp", hint: "Ideal op-amp: + input top, − input bottom (no supply limits)", letter: "U", pins: [{ name: "+", x: -3, y: -1 }, { name: "-", x: -3, y: 1 }, { name: "out", x: 3, y: 0 }], box: [-3, -2, 3, 2], defaultRot: 0, params: [{ key: "gain", label: "Open-loop gain", def: "100k", positive: true }] },
};
export const PART_ORDER: PartType[] = ["R", "C", "L", "V", "I", "GND", "LABEL", "D", "LED", "ZENER", "NPN", "PNP", "NMOS", "PMOS", "OPAMP"];

export function defaultParams(t: PartType): Params {
  return Object.fromEntries(PARTS[t].params.map((p) => [p.key, p.def]));
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------
export function rotate(x: number, y: number, rot: Rot): [number, number] {
  switch (rot) {
    case 90: return [-y, x];
    case 180: return [-x, -y];
    case 270: return [y, -x];
    default: return [x, y];
  }
}
export function pinPoints(p: Part): { name: string; x: number; y: number }[] {
  return PARTS[p.type].pins.map((pin) => {
    const [rx, ry] = rotate(pin.x, pin.y, p.rot);
    return { name: pin.name, x: p.x + rx, y: p.y + ry };
  });
}
/** The part's box on the sheet, after turning: [x0, y0, x1, y1]. */
export function partBox(p: Part): [number, number, number, number] {
  const [a, b, c, d] = PARTS[p.type].box;
  const pts = [rotate(a, b, p.rot), rotate(c, b, p.rot), rotate(a, d, p.rot), rotate(c, d, p.rot)];
  const xs = pts.map((q) => q[0] + p.x);
  const ys = pts.map((q) => q[1] + p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
const key = (x: number, y: number) => `${x},${y}`;
/** Every grid point a wire passes through (wires are straight, so this is a plain walk). */
export function wirePoints(w: Wire): [number, number][] {
  const out: [number, number][] = [];
  const dx = Math.sign(w.x2 - w.x1);
  const dy = Math.sign(w.y2 - w.y1);
  if (dx !== 0 && dy !== 0) return [[w.x1, w.y1], [w.x2, w.y2]];
  let x = w.x1;
  let y = w.y1;
  out.push([x, y]);
  while (x !== w.x2 || y !== w.y2) {
    x += dx;
    y += dy;
    out.push([x, y]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reading the drawing: nets, names and checks
// ---------------------------------------------------------------------------
export interface Probe {
  /** ngspice vector name: v(out), i(v1). */
  id: string;
  label: string;
}
export interface Described {
  /** Designator of each part by id (R1, C2, U1 …); ground and labels have none. */
  names: Map<string, string>;
  /** Net name of every grid point that is part of a net, for drawing and probing. */
  netAt: Map<string, string>;
  probes: Probe[];
  errors: string[];
  warnings: string[];
  /** Part ids that the checks complain about, so the editor can mark them. */
  flagged: Set<string>;
}

class Dsu {
  private p = new Map<string, string>();
  find(a: string): string {
    if (!this.p.has(a)) this.p.set(a, a);
    let r = a;
    while (this.p.get(r) !== r) r = this.p.get(r)!;
    let c = a;
    while (this.p.get(c) !== r) {
      const n = this.p.get(c)!;
      this.p.set(c, r);
      c = n;
    }
    return r;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p.set(ra, rb);
  }
  keys() {
    return [...this.p.keys()];
  }
}

const labelName = (p: Part) => {
  const s = (p.params.name ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "");
  return s ? (/^[a-z]/.test(s) ? s : `n${s}`) : "";
};

/** R1, R2 … in the order the parts were added. */
export function designators(c: Circuit): Map<string, string> {
  const count: Record<string, number> = {};
  const out = new Map<string, string>();
  for (const p of c.parts) {
    const l = PARTS[p.type].letter;
    if (!l) continue;
    count[l] = (count[l] ?? 0) + 1;
    out.set(p.id, `${l}${count[l]}`);
  }
  return out;
}

export function describe(c: Circuit): Described {
  const names = designators(c);
  const dsu = new Dsu();
  const errors: string[] = [];
  const warnings: string[] = [];
  const flagged = new Set<string>();
  for (const w of c.wires) {
    const pts = wirePoints(w);
    for (let i = 0; i < pts.length; i++) {
      dsu.find(key(pts[i]![0], pts[i]![1]));
      if (i) dsu.union(key(pts[i - 1]![0], pts[i - 1]![1]), key(pts[i]![0], pts[i]![1]));
    }
  }
  const pins = new Map<string, { part: Part; pin: string; k: string }[]>(); // root → element pins
  const labels: { part: Part; k: string; name: string }[] = [];
  const grounds: string[] = [];
  for (const p of c.parts) {
    const pp = pinPoints(p);
    for (const q of pp) dsu.find(key(q.x, q.y));
    if (p.type === "GND") grounds.push(key(pp[0]!.x, pp[0]!.y));
    else if (p.type === "LABEL") labels.push({ part: p, k: key(pp[0]!.x, pp[0]!.y), name: labelName(p) });
  }
  // Labels with the same name are one net.
  const byName = new Map<string, string>();
  for (const l of labels) {
    if (!l.name) {
      warnings.push("A net label has no name.");
      flagged.add(l.part.id);
      continue;
    }
    const first = byName.get(l.name);
    if (first) dsu.union(first, l.k);
    else byName.set(l.name, l.k);
  }
  for (const g of grounds.slice(1)) dsu.union(grounds[0]!, g);
  const groundRoot = grounds.length ? dsu.find(grounds[0]!) : null;
  for (const p of c.parts) {
    if (p.type === "GND" || p.type === "LABEL") continue;
    for (const q of pinPoints(p)) {
      const r = dsu.find(key(q.x, q.y));
      if (!pins.has(r)) pins.set(r, []);
      pins.get(r)!.push({ part: p, pin: q.name, k: key(q.x, q.y) });
    }
  }
  // Names: ground is 0, a label names its net, the rest are n1, n2 …
  const rootName = new Map<string, string>();
  if (groundRoot) rootName.set(groundRoot, "0");
  for (const l of labels) {
    if (!l.name) continue;
    const r = dsu.find(l.k);
    if (!rootName.has(r)) rootName.set(r, l.name);
  }
  let n = 0;
  const nameOf = (r: string) => {
    if (!rootName.has(r)) {
      let cand: string;
      do cand = `n${++n}`;
      while ([...rootName.values()].includes(cand));
      rootName.set(r, cand);
    }
    return rootName.get(r)!;
  };
  for (const p of c.parts) for (const q of pinPoints(p)) if (p.type !== "GND" && p.type !== "LABEL") nameOf(dsu.find(key(q.x, q.y)));
  const netAt = new Map<string, string>();
  for (const k of dsu.keys()) {
    const r = dsu.find(k);
    if (rootName.has(r)) netAt.set(k, rootName.get(r)!);
  }

  const elements = c.parts.filter((p) => p.type !== "GND" && p.type !== "LABEL");
  if (!grounds.length) errors.push("Add a ground part: it is the 0 V reference every circuit needs.");
  if (!elements.some((p) => p.type === "V" || p.type === "I")) errors.push("Add a voltage or current source.");
  if (elements.length < 2) errors.push("Draw at least two parts.");
  // Values
  for (const p of elements) {
    for (const d of PARTS[p.type].params) {
      if (d.when && !d.when(p.params)) continue;
      const raw = (p.params[d.key] ?? "").trim();
      if (d.options || d.text) continue;
      const v = parseSpiceNumber(raw);
      if (v === null || (d.positive && v <= 0)) {
        errors.push(`${names.get(p.id)}: “${raw || "empty"}” is not a ${d.positive ? "positive " : ""}number for ${d.label.replace(/\s*\(.*\)/, "").toLowerCase()}. Write numbers like 4.7k, 100n or 2.5.`);
        flagged.add(p.id);
      }
    }
  }
  // Every pin must meet something.
  for (const [r, list] of pins) {
    if (list.length === 1 && r !== groundRoot) {
      const e = list[0]!;
      errors.push(`${names.get(e.part.id)} pin “${e.pin}” is not connected to anything.`);
      flagged.add(e.part.id);
    }
  }
  // A part with all pins on one net does nothing (a short).
  for (const p of elements) {
    const roots = new Set(pinPoints(p).map((q) => dsu.find(key(q.x, q.y))));
    if (roots.size === 1) {
      errors.push(`${names.get(p.id)} has all its pins on the same wire, so it is shorted out.`);
      flagged.add(p.id);
    }
  }
  // Everything must reach ground.
  if (groundRoot) {
    const reach = new Set<string>([groundRoot]);
    const partsRoots = elements.map((p) => ({ p, roots: pinPoints(p).map((q) => dsu.find(key(q.x, q.y))) }));
    let grew = true;
    while (grew) {
      grew = false;
      for (const { roots } of partsRoots) {
        if (roots.some((r) => reach.has(r))) for (const r of roots) if (!reach.has(r)) (reach.add(r), (grew = true));
      }
    }
    for (const { p, roots } of partsRoots) {
      if (!roots.some((r) => reach.has(r))) {
        errors.push(`${names.get(p.id)} is not connected to ground, directly or through other parts.`);
        flagged.add(p.id);
      }
    }
  }
  // Probes: named nets first, then the rest, then source currents.
  const probes: Probe[] = [];
  const seen = new Set<string>();
  const netNames = [...rootName.entries()].filter(([r]) => r !== groundRoot).map(([, nm]) => nm);
  netNames.sort((a, b) => Number(/^n\d+$/.test(a)) - Number(/^n\d+$/.test(b)) || a.localeCompare(b, "en", { numeric: true }));
  for (const nm of netNames) if (!seen.has(nm)) (seen.add(nm), probes.push({ id: `v(${nm})`, label: `Voltage at ${nm}` }));
  for (const p of elements) if (p.type === "V") probes.push({ id: `i(${names.get(p.id)!.toLowerCase()})`, label: `Current through ${names.get(p.id)}` });
  return { names, netAt, probes, errors, warnings, flagged };
}

// ---------------------------------------------------------------------------
// Netlist
// ---------------------------------------------------------------------------
export interface AnalysisSetup {
  kind: Analysis;
  dcSource: string;
  dcStart: string;
  dcStop: string;
  dcStep: string;
  acKind: "dec" | "oct" | "lin";
  acPoints: string;
  acStart: string;
  acStop: string;
  tranStep: string;
  tranStop: string;
}
export const DEFAULT_ANALYSIS: AnalysisSetup = {
  kind: "op", dcSource: "", dcStart: "0", dcStop: "5", dcStep: "0.1",
  acKind: "dec", acPoints: "20", acStart: "10", acStop: "100k",
  tranStep: "10u", tranStop: "5m",
};

export type Built = { ok: true; netlist: string; plot: string[]; warnings: string[] } | { ok: false; errors: string[] };

const MODELS: Record<string, string> = {
  D: ".model DSTD D(Is=1e-14 Rs=1)",
  LED: ".model DLED D(Is=1e-18 N=2 Rs=5)",
  NPN: ".model QNPN NPN(Bf=100 Is=1e-14)",
  PNP: ".model QPNP PNP(Bf=100 Is=1e-14)",
  NMOS: ".model MNMOS NMOS(Level=1 Vto=1 Kp=100u)",
  PMOS: ".model MPMOS PMOS(Level=1 Vto=-1 Kp=50u)",
};

function vSpice(p: Params): string {
  const v = (p.value ?? "0").trim();
  const f = parseSpiceNumber(p.freq ?? "1k") ?? 1000;
  switch (p.kind ?? "dc") {
    case "ac": return `DC 0 AC ${v}`;
    case "sine": return `SIN(0 ${v} ${p.freq})`;
    case "pulse": return `PULSE(0 ${v} 0 1n 1n ${(1 / f / 2).toPrecision(6)} ${(1 / f).toPrecision(6)})`;
    default: return `DC ${v}`;
  }
}

export function buildNetlist(c: Circuit, a: AnalysisSetup, plot: string[] = []): Built {
  const d = describe(c);
  const errors = [...d.errors];
  const elements = c.parts.filter((p) => p.type !== "GND" && p.type !== "LABEL");
  const vs = elements.filter((p) => p.type === "V");
  if (a.kind === "ac" && !vs.some((p) => p.params.kind === "ac")) errors.push("An AC sweep needs a voltage source of type “AC (for a frequency sweep)”. Select the source and change its type.");
  if (a.kind === "dc") {
    const ok = [...elements.filter((p) => p.type === "V" || p.type === "I")].some((p) => d.names.get(p.id) === a.dcSource);
    if (!ok) errors.push("Choose which source the DC sweep changes.");
  }
  if (errors.length) return { ok: false, errors };

  // Rebuild the name lookup through netAt: it already folds labels and ground in.
  const net = (x: number, y: number) => d.netAt.get(key(x, y)) ?? "0";
  const lines: string[] = [];
  const models = new Set<string>();
  for (const p of elements) {
    const nm = d.names.get(p.id)!;
    const pp = Object.fromEntries(pinPoints(p).map((q) => [q.name, net(q.x, q.y)]));
    switch (p.type) {
      case "R": case "C": case "L": lines.push(`${nm} ${pp.a} ${pp.b} ${p.params.value}`); break;
      case "V": lines.push(`${nm} ${pp["+"]} ${pp["-"]} ${vSpice(p.params)}`); break;
      case "I": lines.push(`${nm} ${pp.from} ${pp.to} DC ${p.params.value}`); break;
      case "D": models.add(MODELS.D!); lines.push(`${nm} ${pp.a} ${pp.k} DSTD`); break;
      case "LED": models.add(MODELS.LED!); lines.push(`${nm} ${pp.a} ${pp.k} DLED`); break;
      case "ZENER": {
        const m = `DZ${nm}`;
        models.add(`.model ${m} D(Bv=${p.params.vz} Ibv=5m Rs=2)`);
        lines.push(`${nm} ${pp.a} ${pp.k} ${m}`);
        break;
      }
      case "NPN": case "PNP": {
        const m = `Q${p.type}${nm}`;
        models.add(`.model ${m} ${p.type}(Bf=${p.params.bf} Is=1e-14)`);
        lines.push(`${nm} ${pp.c} ${pp.b} ${pp.e} ${m}`);
        break;
      }
      case "NMOS": case "PMOS": {
        const m = `M${p.type}${nm}`;
        models.add(`.model ${m} ${p.type}(Level=1 Vto=${p.params.vto} Kp=${p.type === "NMOS" ? "100u" : "50u"})`);
        lines.push(`${nm} ${pp.d} ${pp.g} ${pp.s} ${pp.s} ${m} W=100u L=1u`);
        break;
      }
      case "OPAMP": lines.push(`E${nm} ${pp.out} 0 ${pp["+"]} ${pp["-"]} ${p.params.gain}`); break;
      default: break;
    }
  }
  let analysis: string;
  switch (a.kind) {
    case "op": analysis = ".op"; break;
    case "dc": analysis = `.dc ${a.dcSource} ${a.dcStart} ${a.dcStop} ${a.dcStep}`; break;
    case "ac": analysis = `.ac ${a.acKind} ${a.acPoints} ${a.acStart} ${a.acStop}`; break;
    default: analysis = `.tran ${a.tranStep} ${a.tranStop}`;
  }
  const wanted = plot.filter((id) => d.probes.some((q) => q.id === id));
  const netlist = ["Schematic", ...lines, ...models, ...(wanted.length ? [`* plot: ${wanted.join(" ")}`] : []), analysis].join("\n");
  const chk = checkNetlist(netlist);
  if (!chk.ok) return { ok: false, errors: [chk.error] };
  return { ok: true, netlist, plot: wanted, warnings: d.warnings };
}

// ---------------------------------------------------------------------------
// Saving and loading (a plain JSON file; imported files are checked as data)
// ---------------------------------------------------------------------------
export function serialize(c: Circuit, a?: AnalysisSetup): string {
  return JSON.stringify({ app: "wingfold-circuit-lab", v: 1, parts: c.parts, wires: c.wires, analysis: a }, null, 1);
}

const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export function parseCircuit(text: string): { ok: true; circuit: Circuit; analysis?: AnalysisSetup } | { ok: false; error: string } {
  if (text.length > 200_000) return { ok: false, error: "That file is too large to be a circuit." };
  let d: unknown;
  try {
    d = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file is not a circuit saved from the Circuit lab." };
  }
  const o = d as { app?: unknown; parts?: unknown; wires?: unknown; analysis?: unknown };
  if (!o || o.app !== "wingfold-circuit-lab" || !Array.isArray(o.parts) || !Array.isArray(o.wires)) return { ok: false, error: "That file is not a circuit saved from the Circuit lab." };
  if (o.parts.length > MAX_PARTS || o.wires.length > MAX_WIRES) return { ok: false, error: "That circuit is too big for the Circuit lab." };
  const parts: Part[] = [];
  for (const raw of o.parts as Record<string, unknown>[]) {
    const t = raw?.type as PartType;
    if (!PARTS[t] || !isInt(raw.x, 0, GRID_W) || !isInt(raw.y, 0, GRID_H) || ![0, 90, 180, 270].includes(raw.rot as number)) return { ok: false, error: "The file has a part that cannot be read." };
    const params = defaultParams(t);
    const given = (raw.params ?? {}) as Record<string, unknown>;
    for (const def of PARTS[t].params) {
      const g = str(given[def.key], 30).trim();
      if (!g) continue;
      if (def.options && !def.options.some(([v]) => v === g)) continue;
      params[def.key] = g;
    }
    parts.push({ id: str(raw.id, 12) || `p${parts.length + 1}`, type: t, x: raw.x, y: raw.y, rot: raw.rot as Rot, params });
  }
  const wires: Wire[] = [];
  for (const raw of o.wires as Record<string, unknown>[]) {
    if (!isInt(raw?.x1, 0, GRID_W) || !isInt(raw.y1, 0, GRID_H) || !isInt(raw.x2, 0, GRID_W) || !isInt(raw.y2, 0, GRID_H)) return { ok: false, error: "The file has a wire that cannot be read." };
    if (raw.x1 !== raw.x2 && raw.y1 !== raw.y2) return { ok: false, error: "The file has a slanted wire." };
    wires.push({ id: str(raw.id, 12) || `w${wires.length + 1}`, x1: raw.x1, y1: raw.y1, x2: raw.x2, y2: raw.y2 });
  }
  const ids = new Set<string>();
  for (const x of [...parts, ...wires]) {
    if (ids.has(x.id)) return { ok: false, error: "The file repeats an item." };
    ids.add(x.id);
  }
  let analysis: AnalysisSetup | undefined;
  const a = o.analysis as Partial<AnalysisSetup> | undefined;
  if (a && typeof a === "object") {
    analysis = { ...DEFAULT_ANALYSIS };
    for (const k of Object.keys(DEFAULT_ANALYSIS) as (keyof AnalysisSetup)[]) {
      const v = a[k];
      if (typeof v === "string") (analysis as unknown as Record<string, string>)[k] = v.slice(0, 20);
    }
    if (!["op", "dc", "ac", "tran"].includes(analysis.kind)) analysis.kind = "op";
    if (!["dec", "oct", "lin"].includes(analysis.acKind)) analysis.acKind = "dec";
  }
  return { ok: true, circuit: { parts, wires }, analysis };
}

// ---------------------------------------------------------------------------
// Editing helpers (kept here so they can be tested without a screen)
// ---------------------------------------------------------------------------
let counter = 0;
export function newId(prefix: string, c: Circuit): string {
  const used = new Set([...c.parts, ...c.wires].map((x) => x.id));
  let id: string;
  do id = `${prefix}${++counter}`;
  while (used.has(id));
  return id;
}

/** Add straight wires from (x1,y1) to (x2,y2): along x first, then y. Zero-length wires are dropped. */
export function addRoute(c: Circuit, x1: number, y1: number, x2: number, y2: number): Circuit {
  const segs: [number, number, number, number][] = [];
  if (x1 !== x2) segs.push([x1, y1, x2, y1]);
  if (y1 !== y2) segs.push([x2, y1, x2, y2]);
  let out = c;
  for (const s of segs) {
    if (out.wires.length >= MAX_WIRES) break;
    out = { ...out, wires: [...out.wires, { id: newId("w", out), x1: s[0], y1: s[1], x2: s[2], y2: s[3] }] };
  }
  return out;
}

export function inBounds(x: number, y: number) {
  return x >= 0 && y >= 0 && x <= GRID_W && y <= GRID_H;
}
export function partFits(p: Part): boolean {
  return pinPoints(p).every((q) => inBounds(q.x, q.y));
}
