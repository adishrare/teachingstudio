"use client";

/**
 * A circuit in a class note, written as a ```spice block (a normal ngspice netlist). The note shows
 * the circuit and a "Run simulation" button; the simulation runs in the reader's browser with ngspice
 * (src/lib/spice-run.ts) and the result is drawn as curves, or as a table for an operating point.
 *
 *   ```spice
 *   RC low-pass filter
 *   V1 in 0 DC 0 AC 1
 *   R1 in out 1k
 *   C1 out 0 159n
 *   * plot: v(out)
 *   * caption: Gain and phase of an RC low-pass filter
 *   .ac dec 20 10 100k
 *   ```
 */
import { useMemo, useState } from "react";
import { checkNetlist, formatEng, type SpiceCurves, type Trace } from "@/lib/spice";
import { runSpice } from "@/lib/spice-run";

const COLORS = ["var(--color-cocoa)", "var(--color-clay)", "#B8875F", "#8A7F78"];
const DASH = ["", "6 4", "2 3", "10 4 2 4"];

function ticks(lo: number, hi: number, n = 5): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toPrecision(10));
  return out;
}

function Chart({ x, traces, xLabel, xUnit, yLabel, log, title }: { x: number[]; traces: Trace[]; xLabel: string; xUnit: string; yLabel: string; log: boolean; title: string }) {
  const W = 560;
  const H = 260;
  const L = 58;
  const R = 14;
  const T = traces.length > 1 ? 30 : 12;
  const B = 42;
  const xs = log ? x.map((v) => Math.log10(Math.max(v, 1e-30))) : x;
  const xlo = Math.min(...xs);
  const xhi = Math.max(...xs);
  const all = traces.flatMap((t) => t.y).filter(Number.isFinite);
  let ylo = Math.min(...all);
  let yhi = Math.max(...all);
  if (!(yhi > ylo)) {
    ylo -= 1;
    yhi += 1;
  } else {
    const pad = (yhi - ylo) * 0.06;
    ylo -= pad;
    yhi += pad;
  }
  const X = (v: number) => L + ((v - xlo) / (xhi - xlo || 1)) * (W - L - R);
  const Y = (v: number) => T + (1 - (v - ylo) / (yhi - ylo)) * (H - T - B);
  const xt = log ? Array.from({ length: Math.floor(xhi) - Math.ceil(xlo) + 1 }, (_, i) => Math.ceil(xlo) + i) : ticks(xlo, xhi, 6);
  const yt = ticks(ylo, yhi, 5);
  const fmtX = (v: number) => formatEng(log ? 10 ** v : v, xUnit);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${traces.map((t) => t.name).join(", ")} against ${xLabel}`} className="h-auto w-full max-w-[560px]">
      {yt.map((v) => (
        <g key={`y${v}`}>
          <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--color-line)" strokeWidth="1" />
          <text x={L - 6} y={Y(v) + 4} textAnchor="end" fontSize="10" fill="var(--color-muted)">{+v.toPrecision(3)}</text>
        </g>
      ))}
      {xt.map((v) => (
        <g key={`x${v}`}>
          <line x1={X(v)} x2={X(v)} y1={T} y2={H - B} stroke="var(--color-line)" strokeWidth="1" />
          <text x={X(v)} y={H - B + 14} textAnchor="middle" fontSize="10" fill="var(--color-muted)">{fmtX(v)}</text>
        </g>
      ))}
      <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="none" stroke="var(--color-muted)" strokeWidth="1" />
      {traces.map((t, i) => {
        const d = t.y.map((v, k) => `${k ? "L" : "M"}${X(xs[k]!).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
        return <path key={i} d={d} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="2" strokeDasharray={DASH[i % DASH.length]} />;
      })}
      <text x={(L + W - R) / 2} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--color-muted)">{xLabel}</text>
      <text x={12} y={(T + H - B) / 2} textAnchor="middle" fontSize="11" fill="var(--color-muted)" transform={`rotate(-90 12 ${(T + H - B) / 2})`}>{yLabel}</text>
      {traces.length > 1 && (
        <g fontSize="11" fill="var(--color-ink)">
          {traces.map((t, i) => (
            <g key={i} transform={`translate(${L + 8 + i * 96},${T + 12})`}>
              <line x1="0" x2="18" y1="-4" y2="-4" stroke={COLORS[i % COLORS.length]} strokeWidth="2" strokeDasharray={DASH[i % DASH.length]} />
              <text x="22" y="0">{t.name}</text>
            </g>
          ))}
        </g>
      )}
    </svg>
  );
}

export function Results({ c }: { c: SpiceCurves }) {
  if (c.analysis === "op") {
    return (
      <table className="mt-2 w-full max-w-sm text-sm">
        <thead>
          <tr className="text-left text-muted"><th className="py-1 pr-4 font-medium">Node</th><th className="py-1 font-medium">Value</th></tr>
        </thead>
        <tbody>
          {c.traces.map((t) => (
            <tr key={t.name} className="border-t border-line"><td className="py-1 pr-4">{t.name}</td><td className="py-1">{formatEng(t.y[0] ?? NaN, t.unit)}</td></tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (c.analysis === "ac") {
    const gain = c.traces.filter((t) => t.unit === "dB");
    const phase = c.traces.filter((t) => t.unit === "deg");
    return (
      <div className="mt-2 space-y-2">
        <Chart x={c.x} traces={gain} xLabel="Frequency" xUnit="Hz" yLabel="Gain (dB)" log title="Gain" />
        <Chart x={c.x} traces={phase} xLabel="Frequency" xUnit="Hz" yLabel="Phase (degrees)" log title="Phase" />
      </div>
    );
  }
  const isTime = c.analysis === "tran";
  const unit = c.traces[0]?.unit ?? "V";
  return <div className="mt-2"><Chart x={c.x} traces={c.traces} xLabel={isTime ? "Time" : c.xName} xUnit={c.xUnit} yLabel={unit === "A" ? "Current (A)" : "Voltage (V)"} log={false} title="Result" /></div>;
}

export function SpiceFigure({ body, label }: { body: string; label: string }) {
  const check = useMemo(() => checkNetlist(body), [body]);
  const caption = useMemo(() => /^\*\s*caption\s*:\s*(.+)$/im.exec(body)?.[1]?.trim().slice(0, 200), [body]);
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "error"; message: string } | { kind: "done"; curves: SpiceCurves }>({ kind: "idle" });
  const run = async () => {
    setState({ kind: "busy" });
    const r = await runSpice(body);
    setState(r.ok ? { kind: "done", curves: r.curves } : { kind: "error", message: r.error });
  };
  const shown = body.replace(/^\*\s*(plot|caption)\s*:.*\n?/gim, "").trim();
  return (
    <figure className="note-figure">
      <details>
        <summary className="cursor-pointer text-sm text-muted">Circuit (netlist)</summary>
        <pre className="mt-1 overflow-auto rounded-lg bg-mist p-2 text-xs leading-5">{shown.slice(0, 4000)}</pre>
      </details>
      {!check.ok ? (
        <p className="mt-2 text-sm" role="alert">This circuit cannot be simulated: {check.error}</p>
      ) : (
        <div className="mt-2 print:hidden">
          <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-sm hover:bg-mist disabled:opacity-60" onClick={run} disabled={state.kind === "busy"}>
            {state.kind === "busy" ? "Simulating…" : state.kind === "done" ? "Run again" : "Run simulation"}
          </button>
          {state.kind === "idle" && <span className="ml-2 text-xs text-muted">Runs on your device with ngspice. The first run downloads the simulator (about 6 MB).</span>}
        </div>
      )}
      {state.kind === "error" && <p className="mt-2 text-sm" role="alert">{state.message}</p>}
      {state.kind === "done" && <Results c={state.curves} />}
      <figcaption className="note-caption">
        {label && <span className="note-figlabel">Figure {label}</span>}
        {caption ? <span>{caption}</span> : null}
      </figcaption>
    </figure>
  );
}
