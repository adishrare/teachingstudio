import { describe, expect, it } from "vitest";
import { Simulation } from "eecircuit-engine";
import { checkNetlist, toCurves } from "../../src/lib/spice";

/** The real ngspice engine (WebAssembly), run in Node: the checked netlist goes in, sensible curves come out. */
async function run(text: string) {
  const c = checkNetlist(text);
  if (!c.ok) throw new Error(c.error);
  const sim = new Simulation();
  await sim.start();
  sim.setNetList(c.netlist);
  const r = await sim.runSim();
  return toCurves(r, c.analysis, c.plot);
}

describe("ngspice through the app's netlist checker", () => {
  it("RC low-pass: gain is −3 dB and phase −45° at the corner frequency", async () => {
    const c = await run("RC\nV1 in 0 DC 0 AC 1\nR1 in out 1k\nC1 out 0 159.155n\n* plot: v(out)\n.ac dec 20 10 100k");
    const i = c.x.reduce((best, f, k) => (Math.abs(f - 1000) < Math.abs(c.x[best]! - 1000) ? k : best), 0);
    const [gain, phase] = c.traces;
    expect(gain!.y[i]).toBeCloseTo(-3.01, 1);
    expect(phase!.y[i]).toBeCloseTo(-45, 0);
  }, 30000);
  it("voltage divider operating point", async () => {
    const c = await run("Divider\nV1 in 0 9\nR1 in out 2k\nR2 out 0 1k\n.op");
    expect(c.traces.find((t) => t.name === "v(out)")!.y[0]).toBeCloseTo(3, 6);
  }, 30000);
  it("RC step response reaches 63% of the step after one time constant", async () => {
    const c = await run("Step\nV1 in 0 PULSE(0 5 0 1n 1n 5m 10m)\nR1 in out 1k\nC1 out 0 1u\n* plot: v(out)\n.tran 10u 5m");
    const i = c.x.findIndex((t) => t >= 1e-3);
    expect(c.traces[0]!.y[i]).toBeCloseTo(5 * (1 - Math.exp(-1)), 1);
  }, 30000);
});
