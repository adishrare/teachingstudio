/**
 * Virtual laboratory: the list of experiments (the store app "Virtual lab") and the numbers behind the first one.
 * To add an experiment: add a row to EXPERIMENTS here and its component to EXPERIMENT_VIEWS in src/app/virtual-lab/page.tsx.
 */
export type LabLevel = "6-8" | "9-10" | "11-12" | "undergraduate" | "postgraduate";

export interface LabExperiment {
  id: string;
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

export const EXPERIMENTS: LabExperiment[] = [
  {
    id: "particles-small",
    subject: "Chemistry",
    topic: "Matter around us: characteristics of particles of matter",
    title: "Particles of matter are very small",
    summary: "Dissolve potassium permanganate and dilute it again and again. The colour fades, yet one crystal can colour a huge volume of water.",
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
