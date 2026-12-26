/**
 * Virtual laboratory: the list of experiments (the store app "Virtual lab") and the numbers behind the first one.
 * To add an experiment: add a row to EXPERIMENTS here and its component to EXPERIMENT_VIEWS in src/app/virtual-lab/page.tsx.
 */
export type LabLevel = "6-8" | "9-10" | "11-12" | "undergraduate" | "postgraduate";

export interface LabExperiment {
  id: string;
  /** Experiments of one topic are listed together, in `order`. */
  group: string;
  order: number;
  /** Listed but not built yet. */
  soon?: boolean;
  /** Subject of the experiment: Physics, Chemistry, Biology, Mathematics, or a department subject. */
  subject: string;
  topic: string;
  title: string;
  summary: string;
  levels: LabLevel[];
}

export const LEVEL_NAMES: Record<LabLevel, string> = {
  "6-8": "Classes 6 to 8",
  "9-10": "Classes 9 and 10",
  "11-12": "Classes 11 and 12",
  undergraduate: "Undergraduate",
  postgraduate: "Postgraduate",
};

export const PARTICLES_GROUP = "Characteristics of particles of matter";

export const EXPERIMENTS: LabExperiment[] = [
  {
    id: "particles-small",
    group: PARTICLES_GROUP,
    order: 1,
    subject: "Chemistry",
    topic: "Matter around us: characteristics of particles of matter",
    title: "Particles of matter are very small",
    summary: "Dissolve potassium permanganate and dilute it again and again. The colour fades, yet one crystal can colour a huge volume of water.",
    levels: ["6-8"],
  },
  {
    id: "particles-spaces",
    group: PARTICLES_GROUP,
    order: 2,
    subject: "Chemistry",
    topic: "Matter around us: characteristics of particles of matter",
    title: "Particles of matter have spaces between them",
    summary: "Dissolve salt in water, zoom in to the particles and see the salt fit into the gaps between the water molecules, until the water can take no more.",
    levels: ["6-8"],
  },
  {
    id: "particles-motion",
    group: PARTICLES_GROUP,
    order: 3,
    soon: true,
    subject: "Chemistry",
    topic: "Matter around us: characteristics of particles of matter",
    title: "Particles of matter are continuously moving",
    summary: "Coming soon.",
    levels: ["6-8"],
  },
  {
    id: "particles-attract",
    group: PARTICLES_GROUP,
    order: 4,
    soon: true,
    subject: "Chemistry",
    topic: "Matter around us: characteristics of particles of matter",
    title: "Particles of matter attract each other",
    summary: "Coming soon.",
    levels: ["6-8"],
  },
];

// ---------------------------------------------------------------------------------------------
// Experiment 1: dilution of potassium permanganate
// ---------------------------------------------------------------------------------------------

export const MAX_BEAKERS = 15;
export const BEAKER_ML = 100;
export const TRANSFER_ML = 10;
export const WATER_ML = 90;
/** One small crystal, about 25 mg. */
export const CRYSTAL_MG = 25;
const MOLAR_MASS = 158.03; // KMnO4, g/mol
const AVOGADRO = 6.022e23;

/** Number of KMnO4 particles in the first beaker for 2 or 3 crystals (a rounded, teaching-level estimate). */
export function particlesInFirstBeaker(crystals: number): number {
  return ((crystals * CRYSTAL_MG) / 1000 / MOLAR_MASS) * AVOGADRO;
}

/** Beaker 0 is A. Each later beaker holds one tenth of the particles of the one before (10 ml in 100 ml). */
export function dilutionFactor(index: number): number {
  return 10 ** index;
}
export const particlesInBeaker = (crystals: number, index: number) => particlesInFirstBeaker(crystals) / dilutionFactor(index);

export const beakerLetter = (index: number) => String.fromCharCode(65 + index);

// The colour the eye sees. Anchors are approximate colours of permanganate solutions at that dilution; between them it blends on a log scale.
const ANCHORS: [number, [number, number, number]][] = [
  [0, [74, 10, 107]], // undiluted: deep purple
  [1, [123, 31, 162]],
  [2, [190, 80, 178]],
  [3, [232, 160, 222]],
  [4, [246, 220, 242]],
  [5, [248, 236, 248]],
  [6, [236, 246, 253]], // as colourless as water
];
export const WATER_RGB: [number, number, number] = [236, 246, 253];

/** Colour of the solution in a beaker with this many tenfold dilutions (0 for the first beaker). `strength` is 1 for 2 crystals, 1.5 for 3. */
export function solutionColour(index: number, strength = 1): string {
  const x = Math.min(6, Math.max(0, index - Math.log10(strength)));
  let lo = ANCHORS[0]!;
  let hi = ANCHORS[ANCHORS.length - 1]!;
  for (let i = 0; i < ANCHORS.length - 1; i++) {
    if (x >= ANCHORS[i]![0] && x <= ANCHORS[i + 1]![0]) {
      lo = ANCHORS[i]!;
      hi = ANCHORS[i + 1]!;
      break;
    }
  }
  const t = hi[0] === lo[0] ? 0 : (x - lo[0]) / (hi[0] - lo[0]);
  // Past the last anchor the solution is as colourless as water.
  const out = lo[1].map((c, k) => c + (hi[1][k]! - c) * t);
  const fade = Math.min(1, Math.max(0, 6.8 - index) / 0.8);
  const mixed = out.map((c, k) => WATER_RGB[k]! + (c - WATER_RGB[k]!) * fade);
  return `rgb(${mixed.map((c) => Math.round(c)).join(",")})`;
}

/** The colour in words, for everyone who cannot tell the shades apart. */
export function colourName(index: number, strength = 1): string {
  const x = index - Math.log10(strength);
  if (x < 0.4) return "Deep purple";
  if (x < 1.4) return "Purple";
  if (x < 2.4) return "Pink";
  if (x < 3.4) return "Light pink";
  if (x < 4.6) return "Very light pink";
  if (x < 5.6) return "Faint pink";
  return "Too faint to see";
}

/** A big count in short form, for example "1.9 × 10^20". */
export function scientific(n: number): { mantissa: string; exponent: number } {
  if (n <= 0) return { mantissa: "0", exponent: 0 };
  let e = Math.floor(Math.log10(n));
  let m = n / 10 ** e;
  if (Math.round(m * 10) / 10 >= 10) { m /= 10; e += 1; }
  return { mantissa: m.toFixed(1), exponent: e };
}

/** The same count in plain digits grouped in threes, rounded to 2 significant figures. */
export function plainNumber(n: number): string {
  const { mantissa, exponent } = scientific(n);
  const digits = Math.round(Number(mantissa) * 10);
  const s = String(digits) + "0".repeat(Math.max(0, exponent - 1));
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

// ---------------------------------------------------------------------------------------------
// Experiment 2: salt dissolving in water (spaces between particles)
// ---------------------------------------------------------------------------------------------

export const WATER_CHOICES = [10, 50, 100] as const;
export const SALT_SCOOPS = [1, 2, 5, 10] as const;
/** NaCl dissolves up to about 36 g in 100 ml of water at room temperature. */
export const SALT_SOLUBILITY_G_PER_ML = 0.36;
const NACL_MOLAR_MASS = 58.44;
/** How much volume a mole of dissolved NaCl adds to the solution (about 17 ml/mol). */
const NACL_ADDED_ML_PER_MOLE = 17;
const NACL_CRYSTAL_G_PER_ML = 2.165;
/** The beaker is drawn for up to this many ml. */
export const BEAKER_SCALE_ML = 150;

export const saltCapacityGrams = (waterMl: number) => SALT_SOLUBILITY_G_PER_ML * waterMl;
export const dissolvedGrams = (addedGrams: number, waterMl: number) => Math.min(addedGrams, saltCapacityGrams(waterMl));
/** How much the water level rises when this much salt has dissolved: far less than the salt's own volume. */
export const levelRiseMl = (dissolved: number) => (dissolved / NACL_MOLAR_MASS) * NACL_ADDED_ML_PER_MOLE;
/** The volume the same salt takes as crystals. */
export const crystalVolumeMl = (grams: number) => grams / NACL_CRYSTAL_G_PER_ML;
/** Share of the gaps that salt can use which are filled (0 to 1). */
export const gapsFilled = (addedGrams: number, waterMl: number) => Math.min(1, addedGrams / saltCapacityGrams(waterMl));

/** Ions shown in the molecular picture when the gaps are completely filled (6 NaCl, 12 ions). */
export const SATURATED_IONS = 12;
export const ionsShown = (filled: number) => Math.round(Math.min(1, Math.max(0, filled)) * SATURATED_IONS);

export interface FieldPoint { x: number; y: number }
export interface WaterMolecule extends FieldPoint { rot: number; delay: number }
export interface WaterField { width: number; height: number; water: WaterMolecule[]; /** The gaps that salt ions use, in the order they get filled. */ sites: FieldPoint[] }

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A picture of pure water: 9 by 6 molecules a little apart, and the gaps between them. Always the same picture. */
export function buildWaterField(): WaterField {
  const rand = rng(2026);
  const COLS = 9, ROWS = 6, DX = 40, DY = 42;
  const pos = (r: number, c: number): FieldPoint => ({ x: 34 + c * DX + (r % 2) * (DX / 2), y: 34 + r * DY });
  const water: WaterMolecule[] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      const p = pos(r, c);
      water.push({ x: p.x + (rand() - 0.5) * 5, y: p.y + (rand() - 0.5) * 5, rot: Math.round(rand() * 360), delay: Math.round(rand() * 20) / 10 });
    }
  const centroid = (a: FieldPoint, b: FieldPoint, c: FieldPoint): FieldPoint => ({ x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 });
  const holes: FieldPoint[] = [];
  for (let r = 0; r < ROWS - 1; r++)
    for (let c = 0; c < COLS; c++) {
      const even = r % 2 === 0;
      const below = (k: number) => (k >= 0 && k < COLS ? pos(r + 1, k) : null);
      const A = pos(r, c);
      const B = c + 1 < COLS ? pos(r, c + 1) : null;
      const mid = below(even ? c : c + 1);
      const left = below(even ? c - 1 : c);
      if (B && mid) holes.push(centroid(A, B, mid));
      if (left && mid) holes.push(centroid(A, left, mid));
    }
  // Choose the gaps that salt uses so that they are spread out: always the one farthest from those already chosen.
  const inside = holes.filter((h) => h.x > 50 && h.x < 350 && h.y > 50 && h.y < 215);
  const sites: FieldPoint[] = [];
  let best = inside.reduce((b, h) => (Math.hypot(h.x - 200, h.y - 134) < Math.hypot(b.x - 200, b.y - 134) ? h : b), inside[0]!);
  while (sites.length < SATURATED_IONS) {
    sites.push(best);
    let far = -1;
    for (const h of inside) {
      if (sites.includes(h)) continue;
      const d = Math.min(...sites.map((s) => Math.hypot(h.x - s.x, h.y - s.y)));
      if (d > far) { far = d; best = h; }
    }
  }
  return { width: 400, height: 280, water, sites };
}
