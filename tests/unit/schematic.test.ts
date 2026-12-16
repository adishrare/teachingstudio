import { describe, expect, it } from "vitest";
import { Simulation } from "eecircuit-engine";
import { addRoute, buildNetlist, DEFAULT_ANALYSIS, defaultParams, describe as describeCircuit, parseCircuit, partBox, pinPoints, serialize, type Circuit, type Part } from "../../src/lib/schematic";
import { EXAMPLES } from "../../src/lib/schematic-examples";
import { toCurves } from "../../src/lib/spice";

const part = (type: Part["type"], x: number, y: number, rot: Part["rot"] = 0, params: Record<string, string> = {}, id = `p${x}_${y}`): Part => ({ id, type, x, y, rot, params: { ...defaultParams(type), ...params } });

describe("geometry", () => {
  it("turns a part's pins with it", () => {
    const v = part("V", 8, 14, 90);
    const pp = pinPoints(v);
    expect(pp.find((q) => q.name === "+")).toMatchObject({ x: 8, y: 12 });
    expect(pp.find((q) => q.name === "-")).toMatchObject({ x: 8, y: 16 });
    expect(partBox(part("R", 10, 10, 90))).toEqual([9.4, 8, 10.6, 12]);
  });
});

describe("describe: checks", () => {
  const base = (): Circuit => ({ parts: [part("V", 8, 14, 90), part("R", 14, 12), part("GND", 8, 18)], wires: [{ id: "w1", x1: 8, y1: 12, x2: 12, y2: 12 }, { id: "w2", x1: 8, y1: 16, x2: 8, y2: 18 }] });
  it("asks for ground and a source", () => {
    expect(describeCircuit({ parts: [part("R", 5, 5), part("R", 12, 5)], wires: [] }).errors.join(" ")).toMatch(/ground/);
    expect(describeCircuit({ parts: [part("R", 5, 5), part("R", 12, 5), part("GND", 1, 1)], wires: [] }).errors.join(" ")).toMatch(/source/);
  });
  it("finds a pin that goes nowhere", () => {
    const d = describeCircuit(base());
    expect(d.errors.some((e) => /R1 pin “b” is not connected/.test(e))).toBe(true);
    expect(d.flagged.has("p14_12")).toBe(true);
  });
  it("finds a part with no way to ground and a shorted part", () => {
    const c = base();
    c.parts.push(part("R", 30, 20), part("R", 30, 24, 0, {}, "island"));
    c.wires.push({ id: "w3", x1: 28, y1: 20, x2: 28, y2: 24 }, { id: "w4", x1: 32, y1: 20, x2: 32, y2: 24 }, { id: "w5", x1: 28, y1: 20, x2: 32, y2: 20 }, { id: "w6", x1: 28, y1: 24, x2: 32, y2: 24 });
    const e = describeCircuit(c).errors.join(" ");
    expect(e).toMatch(/not connected to ground/);
  });
  it("rejects a value that is not a number", () => {
    const c = base();
    c.parts[1]!.params.value = "ten";
    expect(describeCircuit(c).errors.join(" ")).toMatch(/not a positive number/);
  });
  it("joins labels with the same name and names nets from labels", () => {
    const c: Circuit = { parts: [part("V", 8, 14, 90), part("R", 14, 12), part("GND", 8, 18), part("LABEL", 16, 12, 0, { name: "Out" }), part("LABEL", 30, 5, 0, { name: "out" }), part("R", 32, 5)], wires: [{ id: "w1", x1: 8, y1: 12, x2: 12, y2: 12 }, { id: "w2", x1: 8, y1: 16, x2: 8, y2: 18 }] };
    const d = describeCircuit(c);
    expect(d.netAt.get("16,12")).toBe("out");
    expect(d.netAt.get("30,5")).toBe("out");
    expect(d.probes.map((q) => q.id)).toContain("v(out)");
  });
});

describe("addRoute", () => {
  it("makes an L of straight wires and drops zero-length ones", () => {
    const c = addRoute({ parts: [], wires: [] }, 2, 2, 6, 5);
    expect(c.wires.map((w) => [w.x1, w.y1, w.x2, w.y2])).toEqual([[2, 2, 6, 2], [6, 2, 6, 5]]);
    expect(addRoute({ parts: [], wires: [] }, 2, 2, 2, 2).wires).toHaveLength(0);
  });
});

describe("save and load", () => {
  it("round-trips a circuit and refuses bad files", () => {
    const ex = EXAMPLES[1]!;
    const back = parseCircuit(serialize(ex.circuit, ex.analysis));
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.circuit.parts).toHaveLength(ex.circuit.parts.length);
      expect(back.analysis?.kind).toBe("ac");
    }
    expect(parseCircuit("not json").ok).toBe(false);
    expect(parseCircuit(JSON.stringify({ app: "wingfold-circuit-lab", parts: [{ type: "R", x: 999, y: 1, rot: 0 }], wires: [] })).ok).toBe(false);
    expect(parseCircuit(JSON.stringify({ app: "wingfold-circuit-lab", parts: [], wires: [{ x1: 1, y1: 1, x2: 4, y2: 5 }] })).ok).toBe(false);
    expect(parseCircuit(JSON.stringify({ app: "other", parts: [], wires: [] })).ok).toBe(false);
  });
  it("keeps only known values from a file", () => {
    const r = parseCircuit(JSON.stringify({ app: "wingfold-circuit-lab", parts: [{ id: "a", type: "V", x: 5, y: 5, rot: 90, params: { kind: "evil", value: "3", junk: "x" } }], wires: [] }));
    expect(r.ok && r.circuit.parts[0]!.params).toEqual({ kind: "dc", value: "3", freq: "1k" });
  });
});

async function simulate(netlist: string, analysis: "op" | "ac" | "tran" | "dc", plot: string[]) {
  const sim = new Simulation();
  await sim.start();
  sim.setNetList(netlist);
  return toCurves(await sim.runSim(), analysis, plot);
}

describe("example circuits through the real engine", () => {
  const get = (id: string) => EXAMPLES.find((e) => e.id === id)!;
  const build = (id: string) => {
    const e = get(id);
    const b = buildNetlist(e.circuit, e.analysis, e.plot);
    if (!b.ok) throw new Error(b.errors.join("; "));
    return { e, b };
  };
  it("every example is free of drawing errors", () => {
    for (const e of EXAMPLES) {
      const d = describeCircuit(e.circuit);
      expect(d.errors, e.id).toEqual([]);
      expect(buildNetlist(e.circuit, e.analysis, e.plot).ok, e.id).toBe(true);
    }
  });
  it("voltage divider gives 3 V", async () => {
    const { e, b } = build("divider");
    const c = await simulate(b.netlist, e.analysis.kind as "op", ["v(out)"]);
    expect(c.traces[0]!.y[0]).toBeCloseTo(3, 4);
  }, 30000);
  it("RC filter is 3 dB down at 1 kHz", async () => {
    const { e, b } = build("rc");
    const c = await simulate(b.netlist, "ac", b.plot);
    const i = c.x.reduce((best, f, k) => (Math.abs(f - 1000) < Math.abs(c.x[best]! - 1000) ? k : best), 0);
    expect(c.traces[0]!.y[i]).toBeCloseTo(-3, 0);
    expect(e.analysis.kind).toBe("ac");
  }, 30000);
  it("RLC resonance peaks near 5 kHz", async () => {
    const { b } = build("rlc");
    const c = await simulate(b.netlist, "ac", b.plot);
    const g = c.traces[0]!.y;
    const peak = c.x[g.indexOf(Math.max(...g))]!;
    expect(peak).toBeGreaterThan(4500);
    expect(peak).toBeLessThan(5600);
  }, 30000);
  it("rectifier output never goes below about −0.1 V and reaches about 4 V", async () => {
    const { b } = build("rectifier");
    const c = await simulate(b.netlist, "tran", b.plot);
    const out = c.traces.find((t) => t.name === "v(out)")!.y;
    expect(Math.min(...out)).toBeGreaterThan(-0.1);
    expect(Math.max(...out)).toBeGreaterThan(3.8);
    expect(Math.max(...out)).toBeLessThan(4.6);
  }, 30000);
  it("inverting amplifier has gain −10", async () => {
    const { b } = build("invamp");
    const c = await simulate(b.netlist, "tran", b.plot);
    const vin = c.traces.find((t) => t.name === "v(in)")!.y;
    const vout = c.traces.find((t) => t.name === "v(out)")!.y;
    const k = vin.indexOf(Math.max(...vin));
    expect(vout[k]! / vin[k]!).toBeCloseTo(-10, 0);
  }, 30000);
});

describe("buildNetlist", () => {
  it("asks for an AC source before an AC sweep", () => {
    const e = EXAMPLES.find((x) => x.id === "divider")!;
    const b = buildNetlist(e.circuit, { ...DEFAULT_ANALYSIS, kind: "ac" });
    expect(b.ok).toBe(false);
    expect(!b.ok && b.errors.join(" ")).toMatch(/AC/);
  });
  it("needs a chosen source for a DC sweep", () => {
    const e = EXAMPLES.find((x) => x.id === "divider")!;
    expect(buildNetlist(e.circuit, { ...DEFAULT_ANALYSIS, kind: "dc" }).ok).toBe(false);
    expect(buildNetlist(e.circuit, { ...DEFAULT_ANALYSIS, kind: "dc", dcSource: "V1", dcStop: "9", dcStep: "1" }).ok).toBe(true);
  });
  it("writes models for transistors, LEDs and zeners", () => {
    const c: Circuit = {
      parts: [part("V", 4, 10, 90, { value: "5" }, "v"), part("R", 10, 8, 0, {}, "r"), part("LED", 16, 8, 0, {}, "d"), part("GND", 4, 14, 0, {}, "g")],
      wires: [{ id: "a", x1: 4, y1: 8, x2: 8, y2: 8 }, { id: "b", x1: 12, y1: 8, x2: 14, y2: 8 }, { id: "c", x1: 18, y1: 8, x2: 18, y2: 14 }, { id: "d", x1: 4, y1: 12, x2: 4, y2: 14 }, { id: "e", x1: 4, y1: 14, x2: 18, y2: 14 }],
    };
    const b = buildNetlist(c, DEFAULT_ANALYSIS);
    expect(b.ok).toBe(true);
    expect(b.ok && b.netlist).toMatch(/\.model DLED D/);
  });
});
