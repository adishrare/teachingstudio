/// <reference lib="webworker" />
/**
 * Runs ngspice (eecircuit-engine: ngspice compiled to WebAssembly, MIT) off the page's main thread.
 * The page checks the netlist first (src/lib/spice.ts) and kills this worker if a run takes too long.
 * The engine is bundled into this file, so nothing is fetched from another site.
 */
import { Simulation } from "eecircuit-engine";

let sim: Simulation | null = null;

self.onmessage = async (e: MessageEvent<{ id: number; netlist: string }>) => {
  const { id, netlist } = e.data;
  try {
    if (!sim) {
      sim = new Simulation();
      await sim.start();
    }
    sim.setNetList(netlist);
    const result = await sim.runSim();
    (self as unknown as Worker).postMessage({ id, ok: true, result: { dataType: result.dataType, data: result.data } });
  } catch (err) {
    const errors = sim?.getError?.() ?? [];
    (self as unknown as Worker).postMessage({ id, ok: false, error: (errors[0] || (err instanceof Error ? err.message : String(err))).slice(0, 300) });
  }
};
