/** PhotonForge project model (2D, Meep units: lengths in a, frequency in c/a). Everything the editor draws lives here. */
export type Component = "Ex" | "Ey" | "Ez" | "Hx" | "Hy" | "Hz";
export type Edge = "pml" | "metal" | "periodic" | "bloch";

export interface Material { id: string; name: string; eps: number; mu: number; sigma: number }
export interface BlockShape { id: string; kind: "block"; name: string; material: string; cx: number; cy: number; w: number; h: number }
export interface CylinderShape { id: string; kind: "cylinder"; name: string; material: string; cx: number; cy: number; r: number }
export interface PolygonShape { id: string; kind: "polygon"; name: string; material: string; points: [number, number][] }
export type Shape = BlockShape | CylinderShape | PolygonShape;
export interface Source { id: string; name: string; kind: "continuous" | "gaussian"; component: Component; cx: number; cy: number; sx: number; sy: number; fcen: number; df: number }
export interface Monitor { id: string; name: string; cx: number; cy: number; sx: number; sy: number }
export interface Project {
  name: string;
  cell: { sx: number; sy: number };
  resolution: number;
  edgeX: Edge; edgeY: Edge;
  pml: number;
  kx: number; ky: number;
  mirrorX: boolean; mirrorY: boolean;
  materials: Material[];
  shapes: Shape[];
  sources: Source[];
  monitors: Monitor[];
  flux: { fmin: number; fmax: number; nfreq: number };
  runTime: number;
  mpb: { numBands: number; resolution: number; kpoints: number };
}

export const LIBRARY: Material[] = [
  { id: "air", name: "Air", eps: 1, mu: 1, sigma: 0 },
  { id: "si", name: "Silicon (n=3.48)", eps: 12.11, mu: 1, sigma: 0 },
  { id: "sio2", name: "Silica (n=1.45)", eps: 2.1, mu: 1, sigma: 0 },
  { id: "gaas", name: "GaAs (n=3.6)", eps: 12.96, mu: 1, sigma: 0 },
  { id: "si3n4", name: "Silicon nitride (n=2.0)", eps: 4, mu: 1, sigma: 0 },
];
export const COMPONENTS: Component[] = ["Ex", "Ey", "Ez", "Hx", "Hy", "Hz"];
export const EDGES: [Edge, string][] = [["pml", "PML (absorbs)"], ["metal", "Electric wall (perfect metal)"], ["periodic", "Periodic"], ["bloch", "Bloch (wave vector)"]];

let n = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(n++).toString(36)}`;

export function emptyProject(): Project {
  return {
    name: "My simulation",
    cell: { sx: 16, sy: 8 }, resolution: 20,
    edgeX: "pml", edgeY: "pml", pml: 1, kx: 0, ky: 0, mirrorX: false, mirrorY: false,
    materials: LIBRARY.map((m) => ({ ...m })),
    shapes: [{ id: "wg", kind: "block", name: "Waveguide", material: "si", cx: 0, cy: 0, w: 16, h: 1 }],
    sources: [{ id: "src", name: "Pulse", kind: "gaussian", component: "Ez", cx: -6, cy: 0, sx: 0, sy: 1, fcen: 0.15, df: 0.1 }],
    monitors: [{ id: "mon", name: "Transmission", cx: 6, cy: 0, sx: 0, sy: 3 }],
    flux: { fmin: 0.1, fmax: 0.2, nfreq: 50 },
    runTime: 100,
    mpb: { numBands: 6, resolution: 32, kpoints: 20 },
  };
}

/** Plain-language problems that would make the solver refuse or give nonsense. Empty list = ready. */
export function problems(p: Project): string[] {
  const out: string[] = [];
  const fin = (v: number) => Number.isFinite(v);
  if (!(p.cell.sx > 0 && p.cell.sy > 0) || !fin(p.cell.sx) || !fin(p.cell.sy)) out.push("The cell size must be positive.");
  if (!(p.resolution >= 4)) out.push("Resolution should be at least 4 pixels per unit length.");
  if (p.pml < 0 || (p.edgeX === "pml" && 2 * p.pml >= p.cell.sx) || (p.edgeY === "pml" && 2 * p.pml >= p.cell.sy)) out.push("The PML is thicker than the cell allows.");
  const ids = new Set(p.materials.map((m) => m.id));
  for (const m of p.materials) if (!(m.eps > 0) || !(m.mu > 0) || m.sigma < 0) out.push(`Material "${m.name}": permittivity and permeability must be positive and conductivity cannot be negative.`);
  for (const s of p.shapes) {
    if (!ids.has(s.material)) out.push(`"${s.name}" uses a material that no longer exists.`);
    if (s.kind === "block" && !(s.w > 0 && s.h > 0)) out.push(`"${s.name}": width and height must be positive.`);
    if (s.kind === "cylinder" && !(s.r > 0)) out.push(`"${s.name}": the radius must be positive.`);
    if (s.kind === "polygon" && s.points.length < 3) out.push(`"${s.name}": a polygon needs at least 3 corners.`);
  }
  if (p.sources.length === 0) out.push("Place at least one source.");
  for (const s of p.sources) if (!(s.fcen > 0) || (s.kind === "gaussian" && !(s.df > 0))) out.push(`Source "${s.name}": frequency (and width for a pulse) must be positive.`);
  if (!(p.flux.fmin > 0 && p.flux.fmax > p.flux.fmin && p.flux.nfreq >= 1)) out.push("Monitor frequencies: the highest must be above the lowest, and both positive.");
  if (!(p.runTime > 0)) out.push("The run time must be positive.");
  return out;
}
