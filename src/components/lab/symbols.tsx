/**
 * Drawing of each part, in grid units (the part's own frame, before it is moved and turned).
 * Strokes keep the same width on screen at every zoom.
 */
import type { PartType } from "@/lib/schematic";

const D: Record<PartType, string> = {
  R: "M-2 0H-1L-0.75 -0.4L-0.25 0.4L0.25 -0.4L0.75 0.4L1 0H2",
  C: "M-2 0H-0.25M-0.25 -0.7V0.7M0.25 -0.7V0.7M0.25 0H2",
  L: "M-2 0H-1.2a0.3 0.3 0 0 1 0.6 0a0.3 0.3 0 0 1 0.6 0a0.3 0.3 0 0 1 0.6 0a0.3 0.3 0 0 1 0.6 0H2",
  V: "M-2 0H-1M1 0H2M-1.65 -0.55h0.4M-1.45 -0.75v0.4",
  I: "M-2 0H-1M1 0H2M-0.6 0H0.6M0.6 0L0.25 -0.25M0.6 0L0.25 0.25",
  GND: "M0 0V0.6M-0.7 0.6H0.7M-0.45 0.95H0.45M-0.2 1.3H0.2",
  LABEL: "M0 0L0.5 -0.45H2.3V0.45H0.5Z",
  D: "M-2 0H-0.6M0.6 0H2M-0.6 -0.7V0.7L0.6 0ZM0.6 -0.7V0.7",
  LED: "M-2 0H-0.6M0.6 0H2M-0.6 -0.7V0.7L0.6 0ZM0.6 -0.7V0.7M0 -0.9L0.6 -1.3M0.35 -0.7L0.95 -1.1",
  ZENER: "M-2 0H-0.6M0.6 0H2M-0.6 -0.7V0.7L0.6 0ZM0.3 0.7H0.6V-0.7H0.9",
  NPN: "M-2 0H-0.5M-0.5 -1V1M-0.5 -0.35L1 -1.1V-2H2M-0.5 0.35L1 1.1V2H2M1 1.1L0.62 1.08M1 1.1L0.75 0.81",
  PNP: "M-2 0H-0.5M-0.5 -1V1M-0.5 -0.35L1 -1.1V-2H2M-0.5 0.35L1 1.1V2H2M-0.125 -0.54L0.255 -0.56M-0.125 -0.54L0.121 -0.83",
  NMOS: "M-2 0H-0.8M-0.8 -0.8V0.8M-0.5 -1V-0.6M-0.5 -0.25V0.25M-0.5 0.6V1M-0.5 -0.8H1V-2H2M-0.5 0.8H1V2H2M-0.5 0H1V0.8M-0.5 0L-0.2 -0.2M-0.5 0L-0.2 0.2",
  PMOS: "M-2 0H-0.8M-0.8 -0.8V0.8M-0.5 -1V-0.6M-0.5 -0.25V0.25M-0.5 0.6V1M-0.5 0.8H1V2H2M-0.5 -0.8H1V-2H2M-0.5 0H1V-0.8M-0.2 0L-0.5 -0.2M-0.2 0L-0.5 0.2",
  OPAMP: "M-2 -2V2L2 0ZM-3 -1H-2M-3 1H-2M2 0H3M-1.8 -1H-1.4M-1.6 -1.2V-0.8M-1.8 1H-1.4",
};

export function PartShape({ type, kind, color }: { type: PartType; kind?: string; color: string }) {
  return (
    <g fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke">
      <path d={D[type]} vectorEffect="non-scaling-stroke" />
      {(type === "V" || type === "I") && <circle r={1} vectorEffect="non-scaling-stroke" />}
      {type === "V" && kind !== "dc" && kind !== undefined && <path d="M-0.55 0q0.275 -0.65 0.55 0t0.55 0" vectorEffect="non-scaling-stroke" />}
      {type === "V" && (kind === "dc" || kind === undefined) && <path d="M-0.35 0h0.7" vectorEffect="non-scaling-stroke" />}
    </g>
  );
}

/** A small picture of a part for the parts list. */
export function PartIcon({ type, color = "currentColor" }: { type: PartType; color?: string }) {
  const wide = type === "OPAMP";
  const tall = ["NPN", "PNP", "NMOS", "PMOS"].includes(type);
  return (
    <svg viewBox={wide ? "-3.2 -2.2 6.4 4.4" : tall ? "-2.2 -2.2 4.4 4.4" : type === "GND" ? "-1 -0.2 2 1.8" : type === "LABEL" ? "-0.1 -0.6 2.5 1.2" : "-2.2 -1.4 4.4 2.8"} className="h-7 w-10" aria-hidden>
      <PartShape type={type} kind={type === "V" ? "dc" : undefined} color={color} />
    </svg>
  );
}
