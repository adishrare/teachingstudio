"use client";

/**
 * Circuit lab: draw a circuit as a schematic, check it, and simulate it with ngspice in the browser.
 * Nothing is sent anywhere: the drawing stays on this device (autosaved here, or saved as a file).
 *
 * Drawing model and rules: src/lib/schematic.ts. Simulator: src/lib/spice-run.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Download, FlipHorizontal2, Minus, MousePointer2, Plus, Redo2, RotateCw, Trash2, Undo2, Upload, Cable } from "lucide-react";
import {
  addRoute, buildNetlist, DEFAULT_ANALYSIS, defaultParams, describe, GRID_H, GRID_W, MAX_PARTS, newId, parseCircuit,
  partBox, partFits, PART_ORDER, PARTS, pinPoints, serialize, wirePoints,
  type AnalysisSetup, type Circuit, type Part, type PartType, type Rot,
} from "@/lib/schematic";
import { EXAMPLES } from "@/lib/schematic-examples";
import { runSpice } from "@/lib/spice-run";
import type { SpiceCurves } from "@/lib/spice";
import { Results } from "@/components/notes/SpiceFigure";
import { PartIcon, PartShape } from "./symbols";

type Tool = "select" | "wire" | PartType;
type Sel = { kind: "part" | "wire"; id: string } | null;
interface Hist {
  past: Circuit[];
  present: Circuit;
  future: Circuit[];
}
const EMPTY: Circuit = { parts: [], wires: [] };
const STORE = "wingfold-circuit-lab-draft";
const ZOOMS = [1, 1.5, 2, 3];
const INK = "var(--color-ink)";
const ACCENT = "var(--color-clay)";
const BAD = "#B3261E";
const input = "w-full rounded-lg border border-line bg-white px-2 py-1.5 text-sm dark:bg-dark-bg";
const btn = "inline-flex shrink-0 whitespace-nowrap min-h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm font-semibold hover:bg-mist disabled:opacity-40 dark:bg-dark-card dark:hover:bg-dark-bg";

const nextRot = (r: Rot): Rot => ((r + 90) % 360) as Rot;

function valueText(p: Part): string {
  const v = p.params;
  switch (p.type) {
    case "R": case "C": case "L": return v.value ?? "";
    case "V": return v.kind === "ac" ? `AC ${v.value} V` : v.kind === "sine" ? `${v.value} V, ${v.freq} Hz` : v.kind === "pulse" ? `0–${v.value} V, ${v.freq} Hz` : `${v.value} V`;
    case "I": return `${v.value} A`;
    case "ZENER": return `${v.vz} V`;
    case "OPAMP": return "ideal";
    default: return "";
  }
}

export function CircuitLab() {
  const [hist, setHist] = useState<Hist>({ past: [], present: EMPTY, future: [] });
  const circuit = hist.present;
  const [tool, setTool] = useState<Tool>("select");
  const [placeRot, setPlaceRot] = useState<Rot>(0);
  const [sel, setSel] = useState<Sel>(null);
  const [wireStart, setWireStart] = useState<{ x: number; y: number } | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [view, setView] = useState({ x: 2, y: 4, zoom: 1.5 });
  const [analysis, setAnalysis] = useState<AnalysisSetup>(DEFAULT_ANALYSIS);
  const [plot, setPlot] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [result, setResult] = useState<{ curves: SpiceCurves; netlist: string } | null>(null);
  const [note, setNote] = useState("");
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<
    | { kind: "part"; id: string; offX: number; offY: number; moved: boolean }
    | { kind: "pan"; cx: number; cy: number; vx: number; vy: number }
    | null
  >(null);
  const focusSnap = useRef<Circuit | null>(null);

  // ---- history
  const commit = useCallback((next: Circuit) => setHist((h) => ({ past: [...h.past, h.present].slice(-100), present: next, future: [] })), []);
  const live = useCallback((next: Circuit) => setHist((h) => ({ ...h, present: next })), []);
  const undo = useCallback(() => setHist((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1]!, future: [h.present, ...h.future] } : h)), []);
  const redo = useCallback(() => setHist((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0]!, future: h.future.slice(1) } : h)), []);

  // ---- autosave on this device only
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE);
      if (raw) {
        const r = parseCircuit(raw);
        if (r.ok) {
          setHist({ past: [], present: r.circuit, future: [] });
          if (r.analysis) setAnalysis(r.analysis);
        }
      }
    } catch { /* storage blocked: fine */ }
    if (typeof window !== "undefined" && window.innerWidth < 700) setView({ x: 3, y: 5, zoom: 2 });
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(STORE, serialize(circuit, analysis));
    } catch { /* ignore */ }
  }, [circuit, analysis]);

  const described = useMemo(() => describe(circuit), [circuit]);
  const vw = GRID_W / view.zoom;
  const vh = GRID_H / view.zoom;
  const vx = Math.max(0, Math.min(GRID_W - vw, view.x));
  const vy = Math.max(0, Math.min(GRID_H - vh, view.y));

  const selPart = sel?.kind === "part" ? circuit.parts.find((p) => p.id === sel.id) : undefined;
  const sources = circuit.parts.filter((p) => p.type === "V" || p.type === "I").map((p) => described.names.get(p.id)!);
  useEffect(() => {
    if (analysis.kind === "dc" && !sources.includes(analysis.dcSource)) setAnalysis((a) => ({ ...a, dcSource: sources[0] ?? "" }));
  }, [analysis.kind, analysis.dcSource, sources.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- points and hit tests
  const toGrid = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return { fx: 0, fy: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { fx: p.x, fy: p.y };
  };
  const clampPt = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));
  const partAt = (fx: number, fy: number): Part | undefined => {
    for (let i = circuit.parts.length - 1; i >= 0; i--) {
      const p = circuit.parts[i]!;
      const [x0, y0, x1, y1] = partBox(p);
      if (fx >= x0 - 0.25 && fx <= x1 + 0.25 && fy >= y0 - 0.25 && fy <= y1 + 0.25) return p;
    }
    return undefined;
  };
  const wireAt = (fx: number, fy: number) =>
    circuit.wires.find((w) => {
      const x0 = Math.min(w.x1, w.x2);
      const x1 = Math.max(w.x1, w.x2);
      const y0 = Math.min(w.y1, w.y2);
      const y1 = Math.max(w.y1, w.y2);
      return fx >= x0 - 0.3 && fx <= x1 + 0.3 && fy >= y0 - 0.3 && fy <= y1 + 0.3;
    });

  const choose = (t: Tool) => {
    setTool(t);
    setWireStart(null);
    setSel(null);
    if (t !== "select" && t !== "wire") setPlaceRot(PARTS[t].defaultRot);
  };

  const place = (x: number, y: number) => {
    if (tool === "select" || tool === "wire") return;
    if (circuit.parts.length >= MAX_PARTS) return setNote(`A circuit can have at most ${MAX_PARTS} parts.`);
    const p: Part = { id: newId("p", circuit), type: tool, x, y, rot: placeRot, params: defaultParams(tool) };
    if (!partFits(p)) return setNote("That part would stick out of the sheet. Place it further in.");
    setNote("");
    commit({ ...circuit, parts: [...circuit.parts, p] });
  };

  // ---- pointer handling
  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const { fx, fy } = toGrid(e);
    const gx = clampPt(fx, GRID_W);
    const gy = clampPt(fy, GRID_H);
    svgRef.current?.setPointerCapture(e.pointerId);
    if (tool === "wire") {
      if (!wireStart) return setWireStart({ x: gx, y: gy });
      if (wireStart.x !== gx || wireStart.y !== gy) {
        commit(addRoute(circuit, wireStart.x, wireStart.y, gx, gy));
        setWireStart({ x: gx, y: gy });
      }
      return;
    }
    if (tool !== "select") return place(gx, gy);
    const part = partAt(fx, fy);
    if (part) {
      setSel({ kind: "part", id: part.id });
      drag.current = { kind: "part", id: part.id, offX: fx - part.x, offY: fy - part.y, moved: false };
      return;
    }
    const w = wireAt(fx, fy);
    if (w) {
      setSel({ kind: "wire", id: w.id });
      return;
    }
    setSel(null);
    drag.current = { kind: "pan", cx: e.clientX, cy: e.clientY, vx, vy };
  };
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const { fx, fy } = toGrid(e);
    setHover({ x: clampPt(fx, GRID_W), y: clampPt(fy, GRID_H) });
    const d = drag.current;
    if (!d) return;
    if (d.kind === "pan") {
      const r = svgRef.current!.getBoundingClientRect();
      const k = vw / r.width;
      setView((v) => ({ ...v, x: Math.max(0, Math.min(GRID_W - vw, d.vx - (e.clientX - d.cx) * k)), y: Math.max(0, Math.min(GRID_H - vh, d.vy - (e.clientY - d.cy) * k)) }));
      return;
    }
    const p = circuit.parts.find((q) => q.id === d.id);
    if (!p) return;
    const nx = Math.round(fx - d.offX);
    const ny = Math.round(fy - d.offY);
    if (nx === p.x && ny === p.y) return;
    const moved: Part = { ...p, x: nx, y: ny };
    if (!partFits(moved)) return;
    const next = { ...circuit, parts: circuit.parts.map((q) => (q.id === p.id ? moved : q)) };
    if (!d.moved) {
      d.moved = true;
      commit(next);
    } else live(next);
  };
  const onUp = () => {
    drag.current = null;
  };

  // ---- actions
  const rotateSel = () => {
    if (selPart) {
      const r: Part = { ...selPart, rot: nextRot(selPart.rot) };
      if (partFits(r)) commit({ ...circuit, parts: circuit.parts.map((p) => (p.id === r.id ? r : p)) });
    } else if (tool !== "select" && tool !== "wire") setPlaceRot(nextRot(placeRot));
  };
  const deleteSel = () => {
    if (!sel) return;
    commit(sel.kind === "part" ? { ...circuit, parts: circuit.parts.filter((p) => p.id !== sel.id) } : { ...circuit, wires: circuit.wires.filter((w) => w.id !== sel.id) });
    setSel(null);
  };
  const keyHandler = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA") return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === "z") {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
    if ((e.ctrlKey || e.metaKey) && k === "y") return redo();
    if (k === "r") rotateSel();
    else if (k === "delete" || k === "backspace") deleteSel();
    else if (k === "escape") {
      setWireStart(null);
      setTool("select");
      setSel(null);
    } else if (k === "w") choose("wire");
    else if (k === "v" || k === "s") choose("select");
  };

  const setParam = (key: string, value: string, record: boolean) => {
    if (!selPart) return;
    const next = { ...circuit, parts: circuit.parts.map((p) => (p.id === selPart.id ? { ...p, params: { ...p.params, [key]: value } } : p)) };
    if (record) commit(next);
    else live(next);
  };

  const run = async () => {
    setNote("");
    setResult(null);
    const b = buildNetlist(circuit, analysis, plot);
    if (!b.ok) return setProblems(b.errors);
    setProblems([]);
    setBusy(true);
    const r = await runSpice(b.netlist);
    setBusy(false);
    if (!r.ok) return setProblems([r.error]);
    setResult({ curves: r.curves, netlist: b.netlist });
  };

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(done);
    } catch {
      setNote("Your browser did not allow copying. Select the text and copy it by hand.");
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([serialize(circuit, analysis)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "circuit.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const load = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 200_000) return setNote("That file is too large to be a circuit.");
    const r = parseCircuit(await f.text());
    if (!r.ok) return setNote(r.error);
    commit(r.circuit);
    if (r.analysis) setAnalysis(r.analysis);
    setResult(null);
    setSel(null);
    setNote("Circuit loaded.");
  };
  const useExample = (id: string) => {
    const e = EXAMPLES.find((x) => x.id === id)!;
    if (circuit.parts.length && !window.confirm("Replace the circuit on the sheet with this example? You can undo this.")) return;
    commit(e.circuit);
    setAnalysis(e.analysis);
    setPlot(e.plot);
    setResult(null);
    setProblems([]);
    setSel(null);
    setNote(e.about);
  };
  const zoom = (dir: 1 | -1) => {
    const i = Math.max(0, Math.min(ZOOMS.length - 1, ZOOMS.indexOf(view.zoom) + dir));
    const z = ZOOMS[i]!;
    const cx = vx + vw / 2;
    const cy = vy + vh / 2;
    setView({ zoom: z, x: Math.max(0, Math.min(GRID_W - GRID_W / z, cx - GRID_W / z / 2)), y: Math.max(0, Math.min(GRID_H - GRID_H / z, cy - GRID_H / z / 2)) });
  };

  // Junction dots: where three or more wire pieces and pins meet.
  const dots = useMemo(() => {
    const edges = new Set<string>();
    const deg = new Map<string, number>();
    const bump = (k: string) => deg.set(k, (deg.get(k) ?? 0) + 1);
    for (const w of circuit.wires) {
      const pts = wirePoints(w);
      for (let i = 1; i < pts.length; i++) {
        const a = `${pts[i - 1]![0]},${pts[i - 1]![1]}`;
        const b = `${pts[i]![0]},${pts[i]![1]}`;
        const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (edges.has(ek)) continue;
        edges.add(ek);
        bump(a);
        bump(b);
      }
    }
    for (const p of circuit.parts) for (const q of pinPoints(p)) bump(`${q.x},${q.y}`);
    return [...deg.entries()].filter(([, n]) => n >= 3).map(([k]) => k.split(",").map(Number) as [number, number]);
  }, [circuit]);

  const ghost: Part | null = tool !== "select" && tool !== "wire" && hover ? { id: "ghost", type: tool, x: hover.x, y: hover.y, rot: placeRot, params: defaultParams(tool) } : null;
  const route = tool === "wire" && wireStart && hover ? addRoute(EMPTY, wireStart.x, wireStart.y, hover.x, hover.y).wires : [];
  const cursor = tool === "select" ? "default" : "crosshair";

  return (
    <div className="space-y-4" onKeyDown={keyHandler}>
      {/* Examples and file */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap">
        <span className="shrink-0 text-sm font-semibold">Start from:</span>
        {EXAMPLES.map((e) => (
          <button key={e.id} type="button" className={btn} onClick={() => useExample(e.id)} title={e.about}>{e.title}</button>
        ))}
        <span className="mx-1 hidden h-6 border-l border-line sm:inline-block" aria-hidden />
        <button type="button" className={btn} onClick={download}><Download className="h-4 w-4" aria-hidden /> Save file</button>
        <label className={`${btn} cursor-pointer`}>
          <Upload className="h-4 w-4" aria-hidden /> Open file
          <input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>

      {/* Parts */}
      <div role="toolbar" aria-label="Parts" className="flex gap-1.5 overflow-x-auto rounded-xl border border-line bg-white p-2 sm:flex-wrap dark:bg-dark-card">
        <button type="button" aria-pressed={tool === "select"} onClick={() => choose("select")} className={`${btn} ${tool === "select" ? "!bg-slate !text-white" : ""}`}><MousePointer2 className="h-4 w-4" aria-hidden /> Select</button>
        <button type="button" aria-pressed={tool === "wire"} onClick={() => choose("wire")} className={`${btn} ${tool === "wire" ? "!bg-slate !text-white" : ""}`}><Cable className="h-4 w-4" aria-hidden /> Wire</button>
        <span className="mx-1 border-l border-line" aria-hidden />
        {PART_ORDER.map((t) => (
          <button key={t} type="button" aria-pressed={tool === t} title={PARTS[t].hint} aria-label={PARTS[t].label} onClick={() => choose(t)} className={`flex min-h-9 shrink-0 flex-col items-center rounded-lg border px-1.5 py-0.5 text-[10px] font-semibold leading-tight hover:bg-mist dark:hover:bg-dark-bg ${tool === t ? "border-slate bg-mist dark:bg-dark-bg" : "border-line"}`}>
            <PartIcon type={t} />
            {PARTS[t].label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} onClick={undo} disabled={!hist.past.length}><Undo2 className="h-4 w-4" aria-hidden /> Undo</button>
        <button type="button" className={btn} onClick={redo} disabled={!hist.future.length}><Redo2 className="h-4 w-4" aria-hidden /> Redo</button>
        <button type="button" className={btn} onClick={rotateSel} disabled={!selPart && (tool === "select" || tool === "wire")}><RotateCw className="h-4 w-4" aria-hidden /> Rotate</button>
        <button type="button" className={btn} onClick={deleteSel} disabled={!sel}><Trash2 className="h-4 w-4" aria-hidden /> Delete</button>
        <button type="button" className={btn} onClick={() => { if (circuit.parts.length && window.confirm("Clear the whole sheet? You can undo this.")) { commit(EMPTY); setSel(null); setResult(null); } }} disabled={!circuit.parts.length && !circuit.wires.length}><FlipHorizontal2 className="h-4 w-4" aria-hidden /> Clear</button>
        <span className="ml-auto flex items-center gap-1">
          <button type="button" className={btn} aria-label="Zoom out" onClick={() => zoom(-1)} disabled={view.zoom === ZOOMS[0]}><Minus className="h-4 w-4" aria-hidden /></button>
          <span className="w-10 text-center text-xs text-muted">{Math.round(view.zoom * 100)}%</span>
          <button type="button" className={btn} aria-label="Zoom in" onClick={() => zoom(1)} disabled={view.zoom === ZOOMS[ZOOMS.length - 1]}><Plus className="h-4 w-4" aria-hidden /></button>
        </span>
      </div>
      <p className="text-xs text-muted" aria-live="polite">
        {tool === "wire" ? (wireStart ? "Tap where the wire should end. Tap again to carry on, double-tap or press Esc to stop." : "Tap where the wire starts.") : tool === "select" ? "Tap a part to select it, drag to move it, drag empty space to look around. Keys: R turn, Delete remove, W wire, Ctrl+Z undo." : `Tap the sheet to place a ${PARTS[tool].label.toLowerCase()}. Use Rotate before placing. Esc to stop.`}
      </p>

      {/* Sheet */}
      <div tabIndex={0} className="overflow-hidden rounded-xl border border-line bg-white outline-none focus-visible:ring-2 focus-visible:ring-clay dark:bg-dark-card" style={{ aspectRatio: "3 / 2" }}>
        <svg
          ref={svgRef}
          viewBox={`${vx} ${vy} ${vw} ${vh}`}
          className="h-full w-full select-none"
          style={{ touchAction: "none", cursor }}
          role="img"
          aria-label={`Circuit sheet with ${circuit.parts.length} parts and ${circuit.wires.length} wires. The netlist below lists the circuit in text.`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={() => setHover(null)}
          onDoubleClick={() => setWireStart(null)}
        >
          <defs>
            <pattern id="lab-grid" width="1" height="1" patternUnits="userSpaceOnUse">
              <circle cx="0" cy="0" r="0.045" fill="var(--color-muted)" opacity="0.55" />
            </pattern>
          </defs>
          <rect x="0" y="0" width={GRID_W} height={GRID_H} fill="url(#lab-grid)" />
          <rect x="0" y="0" width={GRID_W} height={GRID_H} fill="none" stroke="var(--color-line)" vectorEffect="non-scaling-stroke" />
          {circuit.wires.map((w) => (
            <line key={w.id} x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} stroke={sel?.kind === "wire" && sel.id === w.id ? ACCENT : INK} strokeWidth={sel?.kind === "wire" && sel.id === w.id ? 3 : 1.8} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ))}
          {dots.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="0.17" fill={INK} />)}
          {circuit.parts.map((p) => {
            const selected = sel?.kind === "part" && sel.id === p.id;
            const bad = described.flagged.has(p.id);
            const color = bad ? BAD : selected ? ACCENT : INK;
            const [x0, y0, x1] = partBox(p);
            const name = described.names.get(p.id);
            const val = valueText(p);
            return (
              <g key={p.id}>
                {selected && <rect x={x0 - 0.2} y={y0 - 0.2} width={partBox(p)[2] - x0 + 0.4} height={partBox(p)[3] - y0 + 0.4} fill="none" stroke={ACCENT} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" rx="0.2" />}
                <g transform={`translate(${p.x} ${p.y}) rotate(${p.rot})`}>
                  <PartShape type={p.type} kind={p.params.kind} color={color} />
                </g>
                {pinPoints(p).map((q) => <circle key={q.name} cx={q.x} cy={q.y} r="0.13" fill={color} />)}
                {p.type === "LABEL" ? (
                  <text x={x0 + (p.rot === 0 ? 0.65 : 0.3)} y={p.y + 0.2} fontSize="0.6" fill={color} fontWeight="700">{(p.params.name ?? "").slice(0, 8)}</text>
                ) : name ? (
                  <text x={p.rot === 90 || p.rot === 270 ? x1 + 0.35 : (x0 + x1) / 2} y={p.rot === 90 || p.rot === 270 ? (partBox(p)[1] + partBox(p)[3]) / 2 + 0.2 : y0 - 0.2} textAnchor={p.rot === 90 || p.rot === 270 ? "start" : "middle"} fontSize="0.62" fill={color}>
                    <tspan fontWeight="700">{name}</tspan>
                    {val ? <tspan> {val}</tspan> : null}
                  </text>
                ) : null}
              </g>
            );
          })}
          {ghost && (
            <g opacity="0.45" pointerEvents="none">
              <g transform={`translate(${ghost.x} ${ghost.y}) rotate(${ghost.rot})`}>
                <PartShape type={ghost.type} kind={ghost.params.kind} color={ACCENT} />
              </g>
            </g>
          )}
          {route.map((w, i) => <line key={i} x1={w.x1} y1={w.y1} x2={w.x2} y2={w.y2} stroke={ACCENT} strokeWidth={2} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />)}
          {wireStart && <circle cx={wireStart.x} cy={wireStart.y} r="0.25" fill={ACCENT} pointerEvents="none" />}
          {tool === "wire" && hover && <circle cx={hover.x} cy={hover.y} r="0.2" fill="none" stroke={ACCENT} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
          {!circuit.parts.length && !circuit.wires.length && (
            <text x={GRID_W / 2} y={GRID_H / 2} textAnchor="middle" fontSize="0.9" fill="var(--color-muted)" pointerEvents="none">Pick a part above and tap here, or start from an example.</text>
          )}
        </svg>
      </div>
      {note && <p role="status" className="rounded-xl bg-mist px-4 py-2 text-sm dark:bg-dark-bg">{note}</p>}

      {/* Selected part */}
      {selPart && (
        <section aria-label="Selected part" className="rounded-xl border border-line bg-white p-3 dark:bg-dark-card">
          <h2 className="text-sm font-black">{PARTS[selPart.type].label}{described.names.get(selPart.id) ? ` ${described.names.get(selPart.id)}` : ""}</h2>
          {PARTS[selPart.type].params.length === 0 ? (
            <p className="mt-1 text-xs text-muted">Nothing to set for this part.</p>
          ) : (
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              {PARTS[selPart.type].params.filter((d) => !d.when || d.when(selPart.params)).map((d) => (
                <label key={d.key} className="text-xs font-semibold">
                  {d.label}
                  {d.options ? (
                    <select className={`${input} mt-1`} value={selPart.params[d.key] ?? d.def} onChange={(e) => setParam(d.key, e.target.value, true)}>
                      {d.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  ) : (
                    <input
                      className={`${input} mt-1`}
                      value={selPart.params[d.key] ?? ""}
                      maxLength={d.text ? 12 : 14}
                      inputMode={d.text ? "text" : "text"}
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={d.def}
                      onFocus={() => { focusSnap.current = circuit; }}
                      onChange={(e) => setParam(d.key, e.target.value.replace(/\s/g, ""), false)}
                      onBlur={() => {
                        const s = focusSnap.current;
                        focusSnap.current = null;
                        if (s && s !== circuit) setHist((h) => ({ ...h, past: [...h.past, s].slice(-100), future: [] }));
                      }}
                    />
                  )}
                </label>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Checks */}
      <section aria-label="Checks" className="rounded-xl border border-line bg-white p-3 text-sm dark:bg-dark-card">
        <h2 className="text-sm font-black">Checks</h2>
        {circuit.parts.length === 0 ? (
          <p className="mt-1 text-xs text-muted">Draw a circuit to see checks here.</p>
        ) : described.errors.length === 0 ? (
          <p className="mt-1 text-xs text-deep-sage dark:text-sky">No problems found. The circuit is ready to simulate.</p>
        ) : (
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs" role="status">{described.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        )}
        <p className="mt-2 text-xs text-muted">Wires that cross at a grid point are joined (a dot is drawn). Net labels with the same name are joined too. Parts that have a problem are drawn in red.</p>
      </section>

      {/* Simulate */}
      <section aria-label="Simulate" className="rounded-xl border border-line bg-white p-3 dark:bg-dark-card">
        <h2 className="text-sm font-black">Simulate</h2>
        <div className="mt-2 grid gap-3 sm:grid-cols-4">
          <label className="text-xs font-semibold">
            Analysis
            <select className={`${input} mt-1`} value={analysis.kind} onChange={(e) => setAnalysis({ ...analysis, kind: e.target.value as AnalysisSetup["kind"] })}>
              <option value="op">Operating point (steady values)</option>
              <option value="dc">DC sweep (change a source)</option>
              <option value="ac">AC sweep (frequency response)</option>
              <option value="tran">Transient (changes with time)</option>
            </select>
          </label>
          {analysis.kind === "dc" && (
            <>
              <label className="text-xs font-semibold">Source to change
                <select className={`${input} mt-1`} value={analysis.dcSource} onChange={(e) => setAnalysis({ ...analysis, dcSource: e.target.value })}>
                  {sources.map((s) => <option key={s}>{s}</option>)}
                </select>
              </label>
              <Field label="From" v={analysis.dcStart} set={(v) => setAnalysis({ ...analysis, dcStart: v })} />
              <Field label="To" v={analysis.dcStop} set={(v) => setAnalysis({ ...analysis, dcStop: v })} />
              <Field label="Step" v={analysis.dcStep} set={(v) => setAnalysis({ ...analysis, dcStep: v })} />
            </>
          )}
          {analysis.kind === "ac" && (
            <>
              <label className="text-xs font-semibold">Spacing
                <select className={`${input} mt-1`} value={analysis.acKind} onChange={(e) => setAnalysis({ ...analysis, acKind: e.target.value as AnalysisSetup["acKind"] })}>
                  <option value="dec">Per decade</option><option value="oct">Per octave</option><option value="lin">Even steps</option>
                </select>
              </label>
              <Field label="Points" v={analysis.acPoints} set={(v) => setAnalysis({ ...analysis, acPoints: v })} />
              <Field label="From (Hz)" v={analysis.acStart} set={(v) => setAnalysis({ ...analysis, acStart: v })} />
              <Field label="To (Hz)" v={analysis.acStop} set={(v) => setAnalysis({ ...analysis, acStop: v })} />
            </>
          )}
          {analysis.kind === "tran" && (
            <>
              <Field label="Step (s)" v={analysis.tranStep} set={(v) => setAnalysis({ ...analysis, tranStep: v })} />
              <Field label="Stop time (s)" v={analysis.tranStop} set={(v) => setAnalysis({ ...analysis, tranStop: v })} />
            </>
          )}
        </div>
        {analysis.kind !== "op" && described.probes.length > 0 && (
          <fieldset className="mt-3">
            <legend className="text-xs font-semibold">Show on the graph (leave all empty to show the first four voltages)</legend>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {described.probes.map((q) => (
                <label key={q.id} className="flex items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={plot.includes(q.id)} onChange={(e) => setPlot(e.target.checked ? [...plot, q.id].slice(-4) : plot.filter((x) => x !== q.id))} />
                  {q.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void run()} disabled={busy || !circuit.parts.length} className="min-h-10 rounded-xl bg-slate px-5 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? "Simulating…" : "Run simulation"}</button>
          <span className="text-xs text-muted">Runs on your device with ngspice. The first run downloads the simulator (about 6 MB).</span>
        </div>
        {problems.length > 0 && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm" role="alert">{problems.map((e, i) => <li key={i}>{e}</li>)}</ul>}
        {result && (
          <div className="mt-3">
            <Results c={result.curves} />
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer font-semibold">Show the netlist (the circuit as text)</summary>
              <pre className="mt-1 overflow-auto rounded-lg bg-mist p-2 leading-5 dark:bg-dark-bg">{result.netlist}</pre>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={btn} onClick={() => void copy(result.netlist, "Netlist copied.")}><Copy className="h-4 w-4" aria-hidden /> Copy netlist</button>
                <button type="button" className={btn} onClick={() => void copy("```spice\n" + result.netlist + "\n```", "Copied. Paste it into a class note to show this circuit with a Run button.")}><Copy className="h-4 w-4" aria-hidden /> Copy as class-note block</button>
              </div>
            </details>
          </div>
        )}
      </section>
    </div>
  );
}

function Field({ label, v, set }: { label: string; v: string; set: (v: string) => void }) {
  return (
    <label className="text-xs font-semibold">
      {label}
      <input className={`${input} mt-1`} value={v} maxLength={14} autoCapitalize="none" spellCheck={false} onChange={(e) => set(e.target.value.replace(/\s/g, ""))} />
    </label>
  );
}
