/**
 * Ready-made circuits for the Circuit lab: each one is a real drawing a student can change, and each
 * is run by the unit tests so the numbers they see are right.
 */
import { defaultParams, type AnalysisSetup, type Circuit, type PartType, type Rot } from "./schematic";
import { DEFAULT_ANALYSIS } from "./schematic";

export interface Example {
  id: string;
  title: string;
  about: string;
  circuit: Circuit;
  analysis: AnalysisSetup;
  plot: string[];
}

function build(spec: { parts: [PartType, number, number, Rot, Record<string, string>?][]; wires: number[][] }): Circuit {
  const parts = spec.parts.map(([type, x, y, rot, params], i) => ({ id: `p${i + 1}`, type, x, y, rot, params: { ...defaultParams(type), ...(params ?? {}) } }));
  const wires: Circuit["wires"] = [];
  for (const path of spec.wires) {
    for (let i = 2; i < path.length; i += 2) wires.push({ id: `w${wires.length + 1}`, x1: path[i - 2]!, y1: path[i - 1]!, x2: path[i]!, y2: path[i + 1]! });
  }
  return { parts, wires };
}
const A = (o: Partial<AnalysisSetup>): AnalysisSetup => ({ ...DEFAULT_ANALYSIS, ...o });

export const EXAMPLES: Example[] = [
  {
    id: "divider",
    title: "Voltage divider",
    about: "Two resistors share 9 V. The output is 9 × R2 ÷ (R1 + R2): 3 V here.",
    analysis: A({ kind: "op" }),
    plot: [],
    circuit: build({
      parts: [["V", 8, 14, 90, { value: "9" }], ["R", 14, 12, 0, { value: "2k" }], ["R", 16, 14, 90, { value: "1k" }], ["GND", 12, 18, 0], ["LABEL", 16, 12, 0, { name: "out" }]],
      wires: [[8, 12, 12, 12], [16, 16, 16, 18, 8, 18, 8, 16]],
    }),
  },
  {
    id: "rc",
    title: "RC low-pass filter",
    about: "Gain falls 3 dB at the corner frequency 1 ÷ (2πRC), about 1 kHz here.",
    analysis: A({ kind: "ac", acStart: "10", acStop: "100k" }),
    plot: ["v(out)"],
    circuit: build({
      parts: [["V", 8, 14, 90, { kind: "ac", value: "1" }], ["R", 14, 12, 0, { value: "1k" }], ["C", 20, 14, 90, { value: "159n" }], ["GND", 14, 18, 0], ["LABEL", 20, 12, 0, { name: "out" }], ["LABEL", 10, 12, 0, { name: "in" }]],
      wires: [[8, 12, 12, 12], [16, 12, 20, 12], [8, 16, 8, 18, 20, 18, 20, 16]],
    }),
  },
  {
    id: "rlc",
    title: "Series RLC resonance",
    about: "The output across R peaks at f₀ = 1 ÷ (2π√LC), about 5 kHz here.",
    analysis: A({ kind: "ac", acStart: "100", acStop: "100k" }),
    plot: ["v(out)"],
    circuit: build({
      parts: [["V", 8, 14, 90, { kind: "ac", value: "1" }], ["L", 14, 12, 0, { value: "10m" }], ["C", 20, 12, 0, { value: "100n" }], ["R", 24, 14, 90, { value: "100" }], ["GND", 16, 18, 0], ["LABEL", 24, 12, 0, { name: "out" }]],
      wires: [[8, 12, 12, 12], [16, 12, 18, 12], [22, 12, 24, 12], [8, 16, 8, 18, 24, 18, 24, 16]],
    }),
  },
  {
    id: "rectifier",
    title: "Half-wave rectifier",
    about: "A diode lets only the positive half of a 5 V, 50 Hz sine through to the load.",
    analysis: A({ kind: "tran", tranStep: "100u", tranStop: "60m" }),
    plot: ["v(in)", "v(out)"],
    circuit: build({
      parts: [["V", 8, 14, 90, { kind: "sine", value: "5", freq: "50" }], ["D", 14, 12, 0], ["R", 18, 14, 90, { value: "1k" }], ["GND", 13, 18, 0], ["LABEL", 18, 12, 0, { name: "out" }], ["LABEL", 10, 12, 0, { name: "in" }]],
      wires: [[8, 12, 12, 12], [16, 12, 18, 12], [8, 16, 8, 18, 18, 18, 18, 16]],
    }),
  },
  {
    id: "invamp",
    title: "Inverting op-amp amplifier",
    about: "Gain is −Rf ÷ R1 = −10, so a 0.2 V sine comes out as a 2 V sine, upside down.",
    analysis: A({ kind: "tran", tranStep: "20u", tranStop: "4m" }),
    plot: ["v(in)", "v(out)"],
    circuit: build({
      parts: [["V", 6, 17, 90, { kind: "sine", value: "0.2", freq: "1k" }], ["R", 10, 15, 0, { value: "1k" }], ["OPAMP", 18, 14, 0, { gain: "100k" }], ["R", 18, 9, 0, { value: "10k" }], ["GND", 15, 11, 180], ["GND", 6, 19, 0], ["LABEL", 7, 15, 0, { name: "in" }], ["LABEL", 21, 14, 0, { name: "out" }]],
      wires: [[6, 15, 8, 15], [12, 15, 15, 15], [15, 13, 15, 11], [21, 14, 21, 9, 20, 9], [16, 9, 14, 9, 14, 15]],
    }),
  },
];
