"use client";

/** PhotonForge: draw a 2D photonics structure, set materials, sources, boundaries and monitors, and get a Meep or MPB script. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { COMPONENTS, EDGES, emptyProject, newId, problems, type Component, type Edge, type Material, type Monitor, type Project, type Shape, type Source } from "@/lib/photonforge/model";
import { meepScript, mpbScript } from "@/lib/photonforge/script";

type Tool = "select" | "block" | "cylinder" | "polygon" | "source" | "monitor";
type Sel = { kind: "shape" | "source" | "monitor"; id: string } | null;
const KEY = "pf_project_v1";
const inp = "min-h-9 w-full rounded-lg border border-line bg-white px-2 text-sm dark:bg-dark-card";
const btn = "min-h-9 rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist disabled:opacity-50 dark:hover:bg-dark-bg";
const round = (v: number) => Math.round(v * 1000) / 1000;
const COLORS = ["#9fb8d6", "#d6b49f", "#a9d6a1", "#d6a1c7", "#d6d29f", "#a1d6d3"];

function load(): Project {
  try { const raw = localStorage.getItem(KEY); if (raw) { const p = JSON.parse(raw) as Project; if (p && Array.isArray(p.shapes) && p.cell) return p; } } catch { /* start fresh */ }
  return emptyProject();
}

export function PhotonForge() {
  const [p, setP] = useState<Project>(emptyProject);
  const [past, setPast] = useState<Project[]>([]);
  const [tool, setTool] = useState<Tool>("select");
  const [sel, setSel] = useState<Sel>(null);
  const [tab, setTab] = useState<"draw" | "materials" | "settings" | "script">("draw");
  const [mode, setMode] = useState<"meep" | "mpb">("meep");
  const [draft, setDraft] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [poly, setPoly] = useState<[number, number][]>([]);
  const [zoom, setZoom] = useState(1);
  const [msg, setMsg] = useState("");
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; orig: Project } | null>(null);
  useEffect(() => { setP(load()); }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage may be blocked */ } }, [p]);

  const commit = useCallback((fn: (q: Project) => Project) => { setP((cur) => { setPast((h) => [...h.slice(-49), cur]); return fn(cur); }); }, []);
  const undo = () => setPast((h) => { const last = h[h.length - 1]; if (last) setP(last); return h.slice(0, -1); });
  const issues = useMemo(() => problems(p), [p]);
  const script = useMemo(() => { try { return mode === "meep" ? meepScript(p) : mpbScript(p); } catch (e) { return `# ${e instanceof Error ? e.message : "Could not write the script"}`; } }, [p, mode]);

  // World (cell units, y up, centre origin) <-> screen.
  const pad = 1;
  const vw = (p.cell.sx + 2 * pad) / zoom, vh = (p.cell.sy + 2 * pad) / zoom;
  const toWorld = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = svg.current!.getBoundingClientRect();
    return [round((e.clientX - r.left) / r.width * vw - vw / 2), round(-((e.clientY - r.top) / r.height * vh - vh / 2))];
  };
  const snap = (v: number) => round(Math.round(v * 20) / 20);
  const matColor = (id: string) => COLORS[Math.max(0, p.materials.findIndex((m) => m.id === id)) % COLORS.length];

  const onDown = (e: React.PointerEvent) => {
    const [x, y] = toWorld(e); const sx = snap(x), sy = snap(y);
    if (tool === "block" || tool === "cylinder" || tool === "monitor") { svg.current?.setPointerCapture(e.pointerId); setDraft({ x0: sx, y0: sy, x1: sx, y1: sy }); }
    else if (tool === "polygon") setPoly((q) => [...q, [sx, sy]]);
    else if (tool === "source") {
      const s: Source = { id: newId("src"), name: `Source ${p.sources.length + 1}`, kind: "gaussian", component: "Ez", cx: sx, cy: sy, sx: 0, sy: 1, fcen: 0.15, df: 0.1 };
      commit((q) => ({ ...q, sources: [...q.sources, s] })); setSel({ kind: "source", id: s.id }); setTool("select");
    } else setSel(null);
  };
  const onMove = (e: React.PointerEvent) => {
    const [x, y] = toWorld(e);
    if (draft) setDraft({ ...draft, x1: snap(x), y1: snap(y) });
    else if (drag.current && sel) {
      const dx = snap(x - drag.current.x), dy = snap(y - drag.current.y), o = drag.current.orig;
      setP(move(o, sel, dx, dy));
    }
  };
  const onUp = () => {
    if (draft) {
      const { x0, y0, x1, y1 } = draft; setDraft(null);
      const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), cx = round((x0 + x1) / 2), cy = round((y0 + y1) / 2);
      if (tool === "block" && w > 0 && h > 0) { const s: Shape = { id: newId("s"), kind: "block", name: `Block ${p.shapes.length + 1}`, material: "si", cx, cy, w, h }; commit((q) => ({ ...q, shapes: [...q.shapes, s] })); setSel({ kind: "shape", id: s.id }); }
      if (tool === "cylinder") { const r = round(Math.hypot(x1 - x0, y1 - y0)); if (r > 0) { const s: Shape = { id: newId("s"), kind: "cylinder", name: `Rod ${p.shapes.length + 1}`, material: "si", cx: x0, cy: y0, r }; commit((q) => ({ ...q, shapes: [...q.shapes, s] })); setSel({ kind: "shape", id: s.id }); } }
      if (tool === "monitor") { const m: Monitor = { id: newId("m"), name: `Monitor ${p.monitors.length + 1}`, cx, cy, sx: w, sy: h }; commit((q) => ({ ...q, monitors: [...q.monitors, m] })); setSel({ kind: "monitor", id: m.id }); }
      setTool("select");
    }
    if (drag.current) { const o = drag.current.orig; drag.current = null; setPast((h) => [...h.slice(-49), o]); }
  };
  const finishPoly = () => {
    if (poly.length >= 3) { const s: Shape = { id: newId("s"), kind: "polygon", name: `Polygon ${p.shapes.length + 1}`, material: "si", points: poly }; commit((q) => ({ ...q, shapes: [...q.shapes, s] })); setSel({ kind: "shape", id: s.id }); }
    setPoly([]); setTool("select");
  };
  const startDrag = (e: React.PointerEvent, s: NonNullable<Sel>) => {
    if (tool !== "select") return;
    e.stopPropagation(); setSel(s); svg.current?.setPointerCapture(e.pointerId);
    const [x, y] = toWorld(e); drag.current = { x, y, orig: p };
  };
  const remove = () => {
    if (!sel) return;
    commit((q) => ({ ...q, shapes: q.shapes.filter((s) => !(sel.kind === "shape" && s.id === sel.id)), sources: q.sources.filter((s) => !(sel.kind === "source" && s.id === sel.id)), monitors: q.monitors.filter((s) => !(sel.kind === "monitor" && s.id === sel.id)) }));
    setSel(null);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA") return;
      if (e.key === "Delete" || e.key === "Backspace") remove();
      if (e.key === "Escape") { setPoly([]); setDraft(null); setTool("select"); }
      if (e.key === "z" && (e.ctrlKey || e.metaKey)) undo();
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  });

  const download = (name: string, text: string, type = "text/plain") => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); URL.revokeObjectURL(a.href); };
  const fileName = (ext: string) => `${p.name.replace(/[^A-Za-z0-9_-]+/g, "_") || "photonforge"}.${ext}`;
  const openFile = async (f: File | undefined) => {
    if (!f) return;
    try { const q = JSON.parse(await f.text()) as Project; if (!q || !Array.isArray(q.shapes) || !q.cell || !Array.isArray(q.materials)) throw new Error("x"); commit(() => q); setSel(null); setMsg("Project opened."); } catch { setMsg("That file is not a PhotonForge project."); }
  };
  const selShape = sel?.kind === "shape" ? p.shapes.find((s) => s.id === sel.id) : undefined;
  const selSource = sel?.kind === "source" ? p.sources.find((s) => s.id === sel.id) : undefined;
  const selMon = sel?.kind === "monitor" ? p.monitors.find((s) => s.id === sel.id) : undefined;
  const upShape = (patch: Partial<Shape>) => commit((q) => ({ ...q, shapes: q.shapes.map((s) => (s.id === sel?.id ? ({ ...s, ...patch } as Shape) : s)) }));
  const upSource = (patch: Partial<Source>) => commit((q) => ({ ...q, sources: q.sources.map((s) => (s.id === sel?.id ? { ...s, ...patch } : s)) }));
  const upMon = (patch: Partial<Monitor>) => commit((q) => ({ ...q, monitors: q.monitors.map((s) => (s.id === sel?.id ? { ...s, ...patch } : s)) }));
  const reorder = (id: string, d: -1 | 1) => commit((q) => { const i = q.shapes.findIndex((s) => s.id === id), j = i + d; if (i < 0 || j < 0 || j >= q.shapes.length) return q; const a = [...q.shapes]; [a[i], a[j]] = [a[j]!, a[i]!]; return { ...q, shapes: a }; });

  const stroke = 0.04 / zoom * Math.max(1, p.cell.sx / 12);
  const tools: [Tool, string][] = [["select", "Select / move"], ["block", "Block"], ["cylinder", "Cylinder"], ["polygon", "Polygon"], ["source", "Source"], ["monitor", "Monitor"]];

  return (
    <div className="space-y-3" data-testid="photonforge">
      <div role="tablist" aria-label="Sections" className="flex flex-wrap gap-2">
        {([["draw", "Draw"], ["materials", "Materials"], ["settings", "Cell and boundaries"], ["script", "Script"]] as const).map(([id, label]) => (
          <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)} className={`min-h-9 rounded-xl px-4 py-1.5 text-sm font-bold ${tab === id ? "bg-slate text-white" : "border border-line"}`}>{label}</button>
        ))}
        <span className="flex-1" />
        <button type="button" className={btn} onClick={undo} disabled={past.length === 0}>Undo</button>
        <button type="button" className={btn} onClick={() => download(fileName("pfj"), JSON.stringify(p, null, 1), "application/json")}>Save project</button>
        <label className={`${btn} cursor-pointer`}>Open project<input type="file" accept=".pfj,.json" className="sr-only" onChange={(e) => { void openFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
      </div>
      {msg && <p role="status" className="rounded-xl bg-mist px-4 py-2 text-sm dark:bg-dark-bg">{msg}</p>}

      {tab === "draw" && (
        <div className="grid gap-3 lg:grid-cols-[1fr_18rem]">
          <div className="min-w-0 space-y-2">
            <div role="toolbar" aria-label="Drawing tools" className="flex flex-wrap items-center gap-2">
              {tools.map(([id, label]) => <button key={id} type="button" aria-pressed={tool === id} data-testid={`tool-${id}`} onClick={() => { setTool(id); setPoly([]); }} className={`min-h-9 rounded-lg px-3 text-sm font-semibold ${tool === id ? "bg-slate text-white" : "border border-line"}`}>{label}</button>)}
              {tool === "polygon" && poly.length >= 3 && <button type="button" className={btn} onClick={finishPoly}>Finish polygon</button>}
              <button type="button" className={btn} onClick={remove} disabled={!sel}>Delete</button>
              <span className="flex-1" />
              <button type="button" className={btn} aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}>−</button>
              <button type="button" className={btn} aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(8, z * 1.25))}>+</button>
            </div>
            <svg ref={svg} viewBox={`${-vw / 2} ${-vh / 2} ${vw} ${vh}`} className="aspect-[2/1] w-full touch-none rounded-xl border border-line bg-white dark:bg-dark-card" style={{ aspectRatio: `${p.cell.sx + 2 * pad} / ${p.cell.sy + 2 * pad}`, cursor: tool === "select" ? "default" : "crosshair" }}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={() => tool === "polygon" && finishPoly()} data-testid="pf-canvas" role="img" aria-label="Drawing area">
              <g transform="scale(1,-1)">
                <rect x={-p.cell.sx / 2} y={-p.cell.sy / 2} width={p.cell.sx} height={p.cell.sy} fill="none" stroke="#888" strokeWidth={stroke} strokeDasharray={`${stroke * 4} ${stroke * 3}`} />
                {p.edgeX === "pml" && <><rect x={-p.cell.sx / 2} y={-p.cell.sy / 2} width={p.pml} height={p.cell.sy} fill="#c0392b" opacity={0.12} /><rect x={p.cell.sx / 2 - p.pml} y={-p.cell.sy / 2} width={p.pml} height={p.cell.sy} fill="#c0392b" opacity={0.12} /></>}
                {p.edgeY === "pml" && <><rect x={-p.cell.sx / 2} y={-p.cell.sy / 2} width={p.cell.sx} height={p.pml} fill="#c0392b" opacity={0.12} /><rect x={-p.cell.sx / 2} y={p.cell.sy / 2 - p.pml} width={p.cell.sx} height={p.pml} fill="#c0392b" opacity={0.12} /></>}
                <line x1={-p.cell.sx / 2} x2={p.cell.sx / 2} y1={0} y2={0} stroke="#bbb" strokeWidth={stroke / 2} /><line y1={-p.cell.sy / 2} y2={p.cell.sy / 2} x1={0} x2={0} stroke="#bbb" strokeWidth={stroke / 2} />
                {p.shapes.map((s) => {
                  const on = sel?.kind === "shape" && sel.id === s.id, c = { fill: matColor(s.material), fillOpacity: 0.85, stroke: on ? "#1f4e9c" : "#456", strokeWidth: on ? stroke * 2 : stroke, onPointerDown: (e: React.PointerEvent) => startDrag(e, { kind: "shape", id: s.id }), "data-testid": `shape-${s.id}` };
                  return s.kind === "block" ? <rect key={s.id} x={s.cx - s.w / 2} y={s.cy - s.h / 2} width={s.w} height={s.h} {...c} />
                    : s.kind === "cylinder" ? <circle key={s.id} cx={s.cx} cy={s.cy} r={s.r} {...c} />
                    : <polygon key={s.id} points={s.points.map((q) => q.join(",")).join(" ")} {...c} />;
                })}
                {p.monitors.map((m) => <rect key={m.id} x={m.cx - Math.max(m.sx, 0.04) / 2} y={m.cy - Math.max(m.sy, 0.04) / 2} width={Math.max(m.sx, 0.04)} height={Math.max(m.sy, 0.04)} fill="#2e7d32" fillOpacity={0.15} stroke="#2e7d32" strokeWidth={sel?.id === m.id ? stroke * 3 : stroke * 1.5} onPointerDown={(e) => startDrag(e, { kind: "monitor", id: m.id })} />)}
                {p.sources.map((s) => <g key={s.id} onPointerDown={(e) => startDrag(e, { kind: "source", id: s.id })}>
                  <rect x={s.cx - s.sx / 2} y={s.cy - s.sy / 2} width={Math.max(s.sx, 0.02)} height={Math.max(s.sy, 0.02)} fill="#e67e22" fillOpacity={0.3} stroke="#e67e22" strokeWidth={sel?.id === s.id ? stroke * 3 : stroke * 1.5} />
                  <circle cx={s.cx} cy={s.cy} r={0.12 / zoom * Math.max(1, p.cell.sx / 12)} fill="#e67e22" />
                </g>)}
                {draft && tool === "block" && <rect x={Math.min(draft.x0, draft.x1)} y={Math.min(draft.y0, draft.y1)} width={Math.abs(draft.x1 - draft.x0)} height={Math.abs(draft.y1 - draft.y0)} fill="none" stroke="#1f4e9c" strokeWidth={stroke} />}
                {draft && tool === "monitor" && <rect x={Math.min(draft.x0, draft.x1)} y={Math.min(draft.y0, draft.y1)} width={Math.abs(draft.x1 - draft.x0)} height={Math.abs(draft.y1 - draft.y0)} fill="none" stroke="#2e7d32" strokeWidth={stroke} />}
                {draft && tool === "cylinder" && <circle cx={draft.x0} cy={draft.y0} r={Math.hypot(draft.x1 - draft.x0, draft.y1 - draft.y0)} fill="none" stroke="#1f4e9c" strokeWidth={stroke} />}
                {poly.length > 0 && <polyline points={poly.map((q) => q.join(",")).join(" ")} fill="none" stroke="#1f4e9c" strokeWidth={stroke} />}
              </g>
            </svg>
            <p className="text-xs text-muted">{tool === "select" ? "Click a shape to select it, drag to move it, or type exact values on the right." : tool === "polygon" ? "Click each corner, then double-click or press Finish polygon." : tool === "cylinder" ? "Drag from the centre outwards." : tool === "source" ? "Click where the source goes." : "Drag a rectangle (make it thin for a line)."} Lengths are in units of a. Orange: sources. Green: monitors. Red tint: PML.</p>
          </div>
          <aside className="space-y-3 text-sm" aria-label="Properties">
            <section className="rounded-xl border border-line bg-white p-3 dark:bg-dark-card">
              <h2 className="font-black">Layers</h2>
              <p className="text-xs text-muted">Where shapes overlap, the one lower in this list wins.</p>
              <ul className="mt-1 divide-y divide-line">
                {p.shapes.map((s, i) => (
                  <li key={s.id} className="flex items-center gap-1 py-1">
                    <button type="button" onClick={() => setSel({ kind: "shape", id: s.id })} className={`min-w-0 flex-1 truncate text-left ${sel?.id === s.id ? "font-bold" : ""}`}><span className="mr-1.5 inline-block h-3 w-3 rounded-sm align-middle" style={{ background: matColor(s.material) }} />{s.name}</button>
                    <button type="button" aria-label={`Move ${s.name} up`} className="px-1.5" disabled={i === 0} onClick={() => reorder(s.id, -1)}>↑</button>
                    <button type="button" aria-label={`Move ${s.name} down`} className="px-1.5" disabled={i === p.shapes.length - 1} onClick={() => reorder(s.id, 1)}>↓</button>
                  </li>
                ))}
                {p.shapes.length === 0 && <li className="py-1 text-xs text-muted">Nothing drawn yet.</li>}
              </ul>
            </section>
            {selShape && (
              <section className="space-y-2 rounded-xl border border-line bg-white p-3 dark:bg-dark-card" data-testid="props-shape">
                <h2 className="font-black">Shape</h2>
                <label className="block">Name<input className={inp} value={selShape.name} onChange={(e) => upShape({ name: e.target.value })} /></label>
                <label className="block">Material<select className={inp} value={selShape.material} onChange={(e) => upShape({ material: e.target.value })}>{p.materials.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
                {selShape.kind === "block" && <Nums fields={[["Centre x", selShape.cx, (v) => upShape({ cx: v })], ["Centre y", selShape.cy, (v) => upShape({ cy: v })], ["Width", selShape.w, (v) => upShape({ w: v })], ["Height", selShape.h, (v) => upShape({ h: v })]]} />}
                {selShape.kind === "cylinder" && <Nums fields={[["Centre x", selShape.cx, (v) => upShape({ cx: v })], ["Centre y", selShape.cy, (v) => upShape({ cy: v })], ["Radius", selShape.r, (v) => upShape({ r: v })]]} />}
                {selShape.kind === "polygon" && <label className="block">Corners (x, y per line)<textarea className={`${inp} h-24 py-1 font-mono`} defaultValue={selShape.points.map((q) => q.join(", ")).join("\n")} key={selShape.id} onBlur={(e) => { const pts = e.target.value.split("\n").map((l) => l.split(/[,\s]+/).filter(Boolean).map(Number)).filter((a) => a.length === 2 && a.every(Number.isFinite)) as [number, number][]; upShape({ points: pts }); }} /></label>}
              </section>
            )}
            {selSource && (
              <section className="space-y-2 rounded-xl border border-line bg-white p-3 dark:bg-dark-card" data-testid="props-source">
                <h2 className="font-black">Source</h2>
                <label className="block">Name<input className={inp} value={selSource.name} onChange={(e) => upSource({ name: e.target.value })} /></label>
                <label className="block">Kind<select className={inp} value={selSource.kind} onChange={(e) => upSource({ kind: e.target.value as Source["kind"] })}><option value="gaussian">Gaussian pulse</option><option value="continuous">Continuous wave</option></select></label>
                <label className="block">Field component<select className={inp} value={selSource.component} onChange={(e) => upSource({ component: e.target.value as Component })}>{COMPONENTS.map((c) => <option key={c}>{c}</option>)}</select></label>
                <Nums fields={[["Centre x", selSource.cx, (v) => upSource({ cx: v })], ["Centre y", selSource.cy, (v) => upSource({ cy: v })], ["Size x", selSource.sx, (v) => upSource({ sx: v })], ["Size y", selSource.sy, (v) => upSource({ sy: v })], ["Centre frequency (c/a)", selSource.fcen, (v) => upSource({ fcen: v })], ...(selSource.kind === "gaussian" ? [["Frequency width", selSource.df, (v: number) => upSource({ df: v })] as [string, number, (v: number) => void]] : [])]} />
              </section>
            )}
            {selMon && (
              <section className="space-y-2 rounded-xl border border-line bg-white p-3 dark:bg-dark-card" data-testid="props-monitor">
                <h2 className="font-black">Flux monitor</h2>
                <label className="block">Name<input className={inp} value={selMon.name} onChange={(e) => upMon({ name: e.target.value })} /></label>
                <Nums fields={[["Centre x", selMon.cx, (v) => upMon({ cx: v })], ["Centre y", selMon.cy, (v) => upMon({ cy: v })], ["Size x", selMon.sx, (v) => upMon({ sx: v })], ["Size y", selMon.sy, (v) => upMon({ sy: v })]]} />
              </section>
            )}
            {!sel && <p className="rounded-xl border border-line bg-white p-3 text-xs text-muted dark:bg-dark-card">Select something on the drawing to edit its numbers.</p>}
          </aside>
        </div>
      )}

      {tab === "materials" && (
        <section className="space-y-3 rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">
          <p className="text-xs text-muted">Relative permittivity (ε), permeability (μ) and electric conductivity (σ, Meep units). Dispersive models (Drude, Lorentz) are planned for a later version.</p>
          <ul className="space-y-2">
            {p.materials.map((m) => (
              <li key={m.id} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1fr_6rem_6rem_6rem_auto]">
                <label>Name<input className={inp} value={m.name} onChange={(e) => commit((q) => ({ ...q, materials: q.materials.map((x) => (x.id === m.id ? { ...x, name: e.target.value } : x)) }))} /></label>
                {(["eps", "mu", "sigma"] as const).map((f) => <label key={f}>{f === "eps" ? "ε" : f === "mu" ? "μ" : "σ"}<NumInput value={m[f]} onChange={(v) => commit((q) => ({ ...q, materials: q.materials.map((x) => (x.id === m.id ? { ...x, [f]: v } : x)) }))} /></label>)}
                <button type="button" className={btn} disabled={p.shapes.some((s) => s.material === m.id) || p.materials.length <= 1} onClick={() => commit((q) => ({ ...q, materials: q.materials.filter((x) => x.id !== m.id) }))}>Remove</button>
              </li>
            ))}
          </ul>
          <button type="button" className={btn} onClick={() => commit((q) => ({ ...q, materials: [...q.materials, { id: newId("mat"), name: `Material ${q.materials.length + 1}`, eps: 4, mu: 1, sigma: 0 } as Material] }))}>Add material</button>
        </section>
      )}

      {tab === "settings" && (
        <section className="grid gap-4 rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card md:grid-cols-2">
          <div className="space-y-2">
            <h2 className="font-black">Cell</h2>
            <label className="block">Project name<input className={inp} value={p.name} onChange={(e) => commit((q) => ({ ...q, name: e.target.value }))} /></label>
            <Nums fields={[["Cell width (x)", p.cell.sx, (v) => commit((q) => ({ ...q, cell: { ...q.cell, sx: v } }))], ["Cell height (y)", p.cell.sy, (v) => commit((q) => ({ ...q, cell: { ...q.cell, sy: v } }))], ["Resolution (pixels per a)", p.resolution, (v) => commit((q) => ({ ...q, resolution: v }))], ["Run time (units of a/c)", p.runTime, (v) => commit((q) => ({ ...q, runTime: v }))]]} />
            <h2 className="pt-2 font-black">Monitor frequencies</h2>
            <Nums fields={[["Lowest (c/a)", p.flux.fmin, (v) => commit((q) => ({ ...q, flux: { ...q.flux, fmin: v } }))], ["Highest (c/a)", p.flux.fmax, (v) => commit((q) => ({ ...q, flux: { ...q.flux, fmax: v } }))], ["Number of points", p.flux.nfreq, (v) => commit((q) => ({ ...q, flux: { ...q.flux, nfreq: Math.round(v) } }))]]} />
          </div>
          <div className="space-y-2">
            <h2 className="font-black">Boundaries</h2>
            {(["edgeX", "edgeY"] as const).map((k) => (
              <label key={k} className="block">{k === "edgeX" ? "Left and right (x)" : "Top and bottom (y)"}
                <select className={inp} value={p[k]} onChange={(e) => commit((q) => ({ ...q, [k]: e.target.value as Edge }))}>{EDGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              </label>
            ))}
            <Nums fields={[["PML thickness", p.pml, (v) => commit((q) => ({ ...q, pml: v }))], ...(p.edgeX === "bloch" ? [["Bloch kx", p.kx, (v: number) => commit((q) => ({ ...q, kx: v }))] as [string, number, (v: number) => void]] : []), ...(p.edgeY === "bloch" ? [["Bloch ky", p.ky, (v: number) => commit((q) => ({ ...q, ky: v }))] as [string, number, (v: number) => void]] : [])]} />
            <p className="text-xs text-muted">In Meep an edge with neither PML nor periodicity is a perfect electric wall. Symmetry planes below cut the work in half when the structure and source allow it.</p>
            <label className="flex items-center gap-2"><input type="checkbox" checked={p.mirrorX} onChange={(e) => commit((q) => ({ ...q, mirrorX: e.target.checked }))} /> Mirror symmetry across x = 0</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={p.mirrorY} onChange={(e) => commit((q) => ({ ...q, mirrorY: e.target.checked }))} /> Mirror symmetry across y = 0</label>
            <h2 className="pt-2 font-black">Band structure (MPB)</h2>
            <Nums fields={[["Number of bands", p.mpb.numBands, (v) => commit((q) => ({ ...q, mpb: { ...q.mpb, numBands: Math.max(1, Math.round(v)) } }))], ["Resolution", p.mpb.resolution, (v) => commit((q) => ({ ...q, mpb: { ...q.mpb, resolution: Math.max(4, Math.round(v)) } }))], ["k-points between corners", p.mpb.kpoints, (v) => commit((q) => ({ ...q, mpb: { ...q.mpb, kpoints: Math.max(1, Math.round(v)) } }))]]} />
          </div>
        </section>
      )}

      {tab === "script" && (
        <section className="space-y-3 rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card" data-testid="pf-script">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={mode === "meep"} onClick={() => setMode("meep")} className={`min-h-9 rounded-lg px-3 font-semibold ${mode === "meep" ? "bg-slate text-white" : "border border-line"}`}>Meep (time-domain)</button>
            <button type="button" aria-pressed={mode === "mpb"} onClick={() => setMode("mpb")} className={`min-h-9 rounded-lg px-3 font-semibold ${mode === "mpb" ? "bg-slate text-white" : "border border-line"}`}>MPB (bands of the unit cell)</button>
            <span className="flex-1" />
            <button type="button" className={btn} onClick={() => { void navigator.clipboard?.writeText(script).then(() => setMsg("Script copied.")); }}>Copy</button>
            <button type="button" className={btn} disabled={issues.length > 0 && mode === "meep"} onClick={() => download(fileName("py"), script)}>Download .py</button>
          </div>
          {issues.length > 0 && <ul role="alert" className="list-disc rounded-lg bg-peach-tint p-3 pl-7 text-rose">{issues.map((i) => <li key={i}>{i}</li>)}</ul>}
          <p className="text-xs text-muted">Run it on a computer with Meep installed: <code>python {fileName("py")}</code>. Running simulations inside Wingfold Edu needs a compute server, which is not set up yet.</p>
          <pre className="max-h-[28rem] overflow-auto rounded-lg bg-mist p-3 text-xs dark:bg-dark-bg" tabIndex={0}>{script}</pre>
        </section>
      )}
      {tab !== "script" && issues.length > 0 && <p className="text-xs text-muted">To fix before running: {issues[0]}{issues.length > 1 ? ` (and ${issues.length - 1} more, see the Script tab)` : ""}</p>}
      <p className="text-[11px] text-muted">PhotonForge writes scripts for the open-source Meep and MPB solvers. Your drawing is kept on this device only.</p>
    </div>
  );
}

function move(o: Project, sel: NonNullable<Sel>, dx: number, dy: number): Project {
  if (sel.kind === "shape") return { ...o, shapes: o.shapes.map((s) => (s.id !== sel.id ? s : s.kind === "polygon" ? { ...s, points: s.points.map(([x, y]) => [round(x + dx), round(y + dy)] as [number, number]) } : { ...s, cx: round(s.cx + dx), cy: round(s.cy + dy) })) };
  if (sel.kind === "source") return { ...o, sources: o.sources.map((s) => (s.id === sel.id ? { ...s, cx: round(s.cx + dx), cy: round(s.cy + dy) } : s)) };
  return { ...o, monitors: o.monitors.map((s) => (s.id === sel.id ? { ...s, cx: round(s.cx + dx), cy: round(s.cy + dy) } : s)) };
}

/** A number box that lets you type "-", "1." and so on without fighting you; commits when it holds a real number. */
function NumInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText((t) => (Number(t) === value ? t : String(value))); }, [value]);
  return <input className={inp} inputMode="decimal" value={text} onChange={(e) => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(v); }} />;
}
function Nums({ fields }: { fields: [string, number, (v: number) => void][] }) {
  return <div className="grid grid-cols-2 gap-2">{fields.map(([l, v, f]) => <label key={l} className="block text-sm">{l}<NumInput value={v} onChange={f} /></label>)}</div>;
}
