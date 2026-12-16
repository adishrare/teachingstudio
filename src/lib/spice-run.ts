/**
 * Runs a checked netlist in the ngspice worker. The engine (about 20 MB) is downloaded only when
 * someone presses "Run simulation", then kept for later runs. A run that takes longer than
 * RUN_LIMIT_MS is stopped by ending the worker.
 */
import { checkNetlist, RUN_LIMIT_MS, toCurves, type EngineResult, type SpiceCurves } from "./spice";

export type SpiceRun = { ok: true; curves: SpiceCurves } | { ok: false; error: string };

let worker: Worker | null = null;
let seq = 0;

function stop() {
  worker?.terminate();
  worker = null;
}

export function runSpice(text: string): Promise<SpiceRun> {
  const c = checkNetlist(text);
  if (!c.ok) return Promise.resolve({ ok: false, error: c.error });
  if (typeof Worker === "undefined") return Promise.resolve({ ok: false, error: "This browser cannot run the simulator." });
  worker ??= new Worker(new URL("../workers/spice.worker.ts", import.meta.url), { type: "module" });
  const w = worker;
  const id = ++seq;
  return new Promise<SpiceRun>((resolve) => {
    const done = (r: SpiceRun) => {
      clearTimeout(timer);
      w.removeEventListener("message", onMsg);
      w.removeEventListener("error", onErr);
      resolve(r);
    };
    const timer = setTimeout(() => {
      stop();
      done({ ok: false, error: "The simulation took too long and was stopped. Use fewer points or a simpler circuit." });
    }, RUN_LIMIT_MS);
    const onMsg = (e: MessageEvent<{ id: number; ok: boolean; result?: EngineResult; error?: string }>) => {
      if (e.data.id !== id) return;
      if (!e.data.ok || !e.data.result) return done({ ok: false, error: e.data.error || "The simulation failed." });
      try {
        done({ ok: true, curves: toCurves(e.data.result, c.analysis, c.plot) });
      } catch {
        done({ ok: false, error: "The result could not be read." });
      }
    };
    const onErr = () => {
      stop();
      done({ ok: false, error: "The simulator could not start in this browser." });
    };
    w.addEventListener("message", onMsg);
    w.addEventListener("error", onErr);
    w.postMessage({ id, netlist: c.netlist });
  });
}
