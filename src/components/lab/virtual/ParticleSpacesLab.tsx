"use client";

/** Virtual lab, class 6: particles of matter have spaces between them (salt dissolving in water, with a zoom into the particles). */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BEAKER_SCALE_ML,
  SALT_SCOOPS,
  SATURATED_IONS,
  WATER_CHOICES,
  buildWaterField,
  crystalVolumeMl,
  dissolvedGrams,
  gapsFilled,
  ionsShown,
  levelRiseMl,
  saltCapacityGrams,
  type WaterField,
} from "@/lib/virtual-labs";

const MAX_SALT_G = 120;
const ZOOMS = [
  { label: "Eyes only", times: "1×", text: "With our eyes, the salty water looks smooth, with nothing in it. It looks the same everywhere." },
  { label: "Magnifier", times: "1 000×", text: "A strong magnifier still shows a smooth liquid. Only a tiny speckle begins to appear." },
  { label: "Particle view", times: "100 000 000×", text: "Now we can see the particles. Water is made of tiny H₂O molecules, and there are gaps between them." },
];
const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

const chip = (on: boolean, color: string) => ({
  className: `rounded-full border-2 px-3.5 py-1.5 text-sm font-bold transition disabled:opacity-40 ${on ? "text-white shadow-md" : "bg-white text-ink dark:bg-dark-card dark:text-white"}`,
  style: on ? { background: color, borderColor: color } : { borderColor: color },
});

/** A salt particle that glides in from above into its gap. */
function Ion({ x, y, kind, delay }: { x: number; y: number; kind: "Na" | "Cl"; delay: number }) {
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(t); }, []);
  const na = kind === "Na";
  return (
    <g transform={`translate(${x} ${y})`} data-testid={`ion-${kind}`}>
      <g style={{ transform: shown ? "translate(0px,0px) scale(1)" : "translate(0px,-150px) scale(0.3)", opacity: shown ? 1 : 0, transition: `transform 1.2s cubic-bezier(.2,.8,.2,1) ${delay}s, opacity .5s ${delay}s` }}>
        <circle r={na ? 7.5 : 10} fill={na ? "#a855f7" : "#22c55e"} stroke="#fff" strokeWidth="1.5" />
        <text textAnchor="middle" y="2.6" fontSize={na ? 6.5 : 8} fontWeight="800" fill="#fff">
          {na ? "Na" : "Cl"}<tspan dy="-3" fontSize="5">{na ? "+" : "−"}</tspan>
        </text>
      </g>
    </g>
  );
}

function ParticleField({ field, ions, showGaps, z }: { field: WaterField; ions: number; showGaps: boolean; z: number }) {
  // z runs from 0 (eyes only) to 2 (particle view): the picture is shrunk into a tiled texture and faded to a smooth liquid.
  const s = z <= 1 ? 0.03 + 0.07 * z : 0.1 * Math.pow(10, z - 1);
  const smooth = z <= 1 ? 1 - 0.45 * z : 0.55 * (2 - z);
  return (
    <svg viewBox={`0 0 ${field.width} ${field.height}`} className="w-full rounded-xl" role="img" data-testid="particle-field"
      aria-label={`Zoomed picture of salty water: ${ions} salt particles sit in the gaps between the water molecules`}>
      <defs>
        <linearGradient id="vl-water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d3f0ff" /><stop offset="1" stopColor="#a5dcf8" /></linearGradient>
        <pattern id="vl-tile" width={field.width} height={field.height} patternUnits="userSpaceOnUse"
          patternTransform={`translate(${(field.width / 2) * (1 - s)} ${(field.height / 2) * (1 - s)}) scale(${s})`}>
          <rect width={field.width} height={field.height} fill="url(#vl-water)" />
          {field.water.map((m, i) => (
            <g key={i} transform={`translate(${m.x} ${m.y}) rotate(${m.rot})`}>
              <g style={{ animation: `vlab-jig 2.2s ease-in-out ${m.delay}s infinite alternate` }}>
                <circle cx="-10.2" cy="8" r="5.6" fill="#fff" stroke="#94a3b8" strokeWidth="1" />
                <circle cx="10.2" cy="8" r="5.6" fill="#fff" stroke="#94a3b8" strokeWidth="1" />
                <circle r="11" fill="#ef4444" stroke="#b91c1c" strokeWidth="1" />
              </g>
            </g>
          ))}
          {showGaps && field.sites.map((p, i) => i >= ions && (
            <circle key={`g${i}`} cx={p.x} cy={p.y} r="12" fill="rgba(251,191,36,.28)" stroke="#f59e0b" strokeWidth="2" strokeDasharray="4 3" style={{ animation: "vlab-pulse 1.6s ease-in-out infinite" }} />
          ))}
          {field.sites.slice(0, ions).map((p, i) => <Ion key={i} x={p.x} y={p.y} kind={i % 2 === 0 ? "Cl" : "Na"} delay={0.08 * (i % 4)} />)}
        </pattern>
      </defs>
      <rect width={field.width} height={field.height} fill="url(#vl-tile)" />
      <rect width={field.width} height={field.height} fill="#b8e4f9" opacity={smooth} />
    </svg>
  );
}

function Beaker({ volume, levelMl, extraG, pouring, meterColor }: { volume: number; levelMl: number; extraG: number; pouring: boolean; meterColor: string }) {
  const px = (ml: number) => (140 * ml) / BEAKER_SCALE_ML;
  const top = 180 - px(levelMl);
  const startY = 180 - px(volume);
  const pile = extraG > 0 ? Math.min(40, 7 + extraG * 1.4) : 0;
  return (
    <svg viewBox="0 0 220 230" className="mx-auto h-72 w-full max-w-[17rem]" role="img" aria-label={`Beaker with ${volume} ml of water, level ${fmt(levelMl)} ml${extraG > 0 ? `, and ${fmt(extraG)} g of salt that did not dissolve at the bottom` : ""}`} data-testid="beaker">
      <defs>
        <linearGradient id="vl-liquid" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7dd3fc" /><stop offset="1" stopColor="#0ea5e9" /></linearGradient>
        <clipPath id="vl-glass"><path d="M50 36 L150 36 L145 176 Q145 182 139 182 L61 182 Q55 182 55 176 Z" /></clipPath>
      </defs>
      <rect x="0" y="0" width="220" height="230" rx="18" fill="#fef9c3" opacity="0.55" />
      <g clipPath="url(#vl-glass)">
        <rect x="40" y={top} width="120" height={182 - top} fill="url(#vl-liquid)" style={{ transition: "y 1s ease, height 1s ease" }} />
        {[70, 95, 120, 138].map((x, i) => <circle key={x} cx={x} cy={170} r={2 + (i % 2)} fill="#fff" opacity="0" style={{ animation: `vlab-rise ${3 + i * 0.6}s ease-in ${i * 0.7}s infinite` }} />)}
        {pile > 0 && <path d={`M52 182 Q70 ${182 - pile} 100 ${182 - pile - 2} Q130 ${182 - pile} 148 182 Z`} fill="#fff" stroke="#cbd5e1" strokeWidth="1.5" data-testid="salt-pile" style={{ transition: "d .8s ease" }} />}
        {pouring && [0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={86 + i * 8} y={30} width="5" height="5" fill="#fff" stroke="#94a3b8" strokeWidth="1" style={{ animation: `vlab-fall 1.1s ease-in ${i * 0.12}s infinite` }} />)}
      </g>
      <path d="M50 36 L55 176 Q55 182 61 182 L139 182 Q145 182 145 176 L150 36" fill="none" stroke="#334155" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M44 36 L156 36" stroke="#334155" strokeWidth="3.5" strokeLinecap="round" />
      {[50, 100, 150].map((ml) => (
        <g key={ml}><path d={`M${ml === 100 ? 55 : 57} ${180 - px(ml)} h12`} stroke="#334155" strokeWidth="1.5" /><text x="170" y={184 - px(ml)} fontSize="10" fontWeight="700" fill="#475569">{ml} ml</text></g>
      ))}
      <path d={`M40 ${startY} h120`} stroke="#f97316" strokeWidth="1.5" strokeDasharray="4 3" />
      {levelMl - volume > 0.05 && <text x="60" y={startY - 3} fontSize="9" fontWeight="800" fill="#ea580c" data-testid="start-mark">start level</text>}
      {/* the salt shaker */}
      <g style={{ transformOrigin: "176px 20px", transform: pouring ? "rotate(-125deg)" : "rotate(0deg)", transition: "transform .5s ease" }}>
        <rect x="160" y="2" width="32" height="30" rx="6" fill="#f472b6" stroke="#be185d" strokeWidth="2" />
        <rect x="164" y="-3" width="24" height="8" rx="3" fill="#e5e7eb" stroke="#64748b" strokeWidth="1.5" />
        <text x="176" y="23" textAnchor="middle" fontSize="9" fontWeight="900" fill="#fff">SALT</text>
      </g>
      <rect x="20" y="206" width="180" height="10" rx="5" fill="#e5e7eb" />
      <rect x="20" y="206" width="180" height="10" rx="5" fill={meterColor} opacity="0.0" />
    </svg>
  );
}

export function ParticleSpacesLab() {
  const field = useMemo(() => buildWaterField(), []);
  const [volume, setVolume] = useState<number>(100);
  const [scoop, setScoop] = useState<number>(5);
  const [scoops, setScoops] = useState<number[]>([]);
  const [pouring, setPouring] = useState(false);
  const [zoomStep, setZoomStep] = useState(0);
  const [z, setZ] = useState(0);
  const [showGaps, setShowGaps] = useState(false);
  const [note, setNote] = useState("Choose how much water and how much salt per scoop, then add salt. Use the zoom to look at the particles.");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zRef = useRef(0);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => {
    const from = zRef.current;
    const to = zoomStep;
    if (from === to) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { zRef.current = to; setZ(to); return; }
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / 1100);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      zRef.current = from + (to - from) * e;
      setZ(zRef.current);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [zoomStep]);

  const added = scoops.reduce((a, b) => a + b, 0);
  const capacity = saltCapacityGrams(volume);
  const dissolved = dissolvedGrams(added, volume);
  const extra = Math.max(0, added - dissolved);
  const filled = gapsFilled(added, volume);
  const ions = ionsShown(filled);
  const saturated = added >= capacity - 1e-9 && added > 0;
  const levelMl = volume + levelRiseMl(dissolved);
  const meterColor = filled < 0.5 ? "#22c55e" : filled < 0.85 ? "#f59e0b" : "#ef4444";

  function addSalt() {
    if (pouring || added + scoop > MAX_SALT_G) return;
    setPouring(true);
    setNote(`Pouring ${scoop} g of salt into the water…`);
    timer.current = setTimeout(() => {
      const next = added + scoop;
      const d = dissolvedGrams(next, volume);
      const wasFull = added >= capacity - 1e-9 && added > 0;
      setScoops((s) => [...s, scoop]);
      setPouring(false);
      if (d >= next - 1e-9) setNote(`All ${fmt(scoop)} g dissolved and the salt disappeared. It went into the gaps between the water molecules, so the water level hardly rose. Zoom in to see.`);
      else if (wasFull) setNote(`The water is saturated: it cannot take any more salt. The extra ${fmt(scoop)} g stays at the bottom as crystals.`);
      else setNote(`Saturated! Only part of the salt could dissolve (${fmt(d - added)} g). Every gap salt can fit in is now full, so ${fmt(next - d)} g stays at the bottom.`);
    }, 1300);
  }
  function undo() {
    if (pouring || scoops.length === 0) return;
    setScoops((s) => s.slice(0, -1));
    setNote("The last scoop was taken out.");
  }
  function reset() {
    if (timer.current) clearTimeout(timer.current);
    setPouring(false);
    setScoops([]);
    setNote("Choose how much water and how much salt per scoop, then add salt. Use the zoom to look at the particles.");
  }
  function chooseVolume(v: number) {
    if (added > 0 || pouring) return;
    setVolume(v);
  }

  return (
    <div className="space-y-4" data-testid="spaces-lab">
      <section className="rounded-2xl p-4 text-white shadow-md" style={{ background: "linear-gradient(120deg,#0ea5e9,#8b5cf6 55%,#ec4899)" }}>
        <h2 className="text-lg font-black">Can salt disappear into water?</h2>
        <p className="mt-1 text-sm text-white/90">
          Add salt to water and watch it vanish. Where does it go? Zoom in to the tiny particles to find out, and keep adding salt to see how much the water can take.
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="space-y-3 rounded-2xl border-2 border-line bg-white p-4 dark:bg-dark-card" aria-label="Beaker and controls">
          <div>
            <p className="text-sm font-bold">1. Water in the beaker</p>
            <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Amount of water">
              {WATER_CHOICES.map((v) => (
                <button key={v} type="button" disabled={(added > 0 || pouring) && volume !== v} aria-pressed={volume === v} onClick={() => chooseVolume(v)} {...chip(volume === v, "#0ea5e9")}>{v} ml</button>
              ))}
            </div>
            {added > 0 && <p className="mt-1 text-xs text-muted">To change the water, press Start again.</p>}
          </div>
          <div>
            <p className="text-sm font-bold">2. Salt in one scoop</p>
            <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Grams of salt per scoop">
              {SALT_SCOOPS.map((g) => (
                <button key={g} type="button" aria-pressed={scoop === g} onClick={() => setScoop(g)} {...chip(scoop === g, "#ec4899")}>{g} g</button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={addSalt} disabled={pouring || added + scoop > MAX_SALT_G}
              className="rounded-xl px-5 py-2.5 text-sm font-black text-white shadow-md hover:opacity-90 disabled:opacity-40" style={{ background: "linear-gradient(120deg,#f97316,#ec4899)" }}>
              Add {scoop} g of salt
            </button>
            <button type="button" onClick={undo} disabled={pouring || scoops.length === 0} className="rounded-xl border-2 border-line px-4 py-2.5 text-sm font-bold disabled:opacity-40">Take out last scoop</button>
            <button type="button" onClick={reset} className="rounded-xl border-2 border-line px-4 py-2.5 text-sm font-bold">Start again</button>
          </div>
          <p role="status" aria-live="polite" className="rounded-xl bg-sky-50 px-3 py-2 text-sm font-medium text-slate-800 dark:bg-dark-bg dark:text-white" data-testid="lab-note">{note}</p>
          <Beaker volume={volume} levelMl={levelMl} extraG={extra} pouring={pouring} meterColor={meterColor} />
          <dl className="grid grid-cols-3 gap-2 text-center text-sm">
            <div className="rounded-xl bg-pink-50 p-2 dark:bg-dark-bg"><dt className="text-xs font-semibold text-muted">Salt added</dt><dd className="text-lg font-black" data-testid="added-g">{fmt(added)} g</dd></div>
            <div className="rounded-xl bg-emerald-50 p-2 dark:bg-dark-bg"><dt className="text-xs font-semibold text-muted">Dissolved</dt><dd className="text-lg font-black" data-testid="dissolved-g">{fmt(dissolved)} g</dd></div>
            <div className="rounded-xl bg-amber-50 p-2 dark:bg-dark-bg"><dt className="text-xs font-semibold text-muted">At the bottom</dt><dd className="text-lg font-black" data-testid="extra-g">{fmt(extra)} g</dd></div>
          </dl>
        </section>

        <section className="space-y-3 rounded-2xl border-2 border-line bg-white p-4 dark:bg-dark-card" aria-label="Zoom into the particles">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-bold">3. Zoom in to the water</p>
            <p className="rounded-full bg-violet-100 px-3 py-1 text-xs font-black text-violet-800" data-testid="zoom-times">{ZOOMS[zoomStep]!.times}</p>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Zoom">
            {ZOOMS.map((zm, i) => (
              <button key={zm.label} type="button" aria-pressed={zoomStep === i} onClick={() => setZoomStep(i)} {...chip(zoomStep === i, "#8b5cf6")}>{zm.label}</button>
            ))}
          </div>
          <input type="range" min={0} max={2} step={1} value={zoomStep} onChange={(e) => setZoomStep(Number(e.target.value))} aria-label="Zoom level" className="w-full accent-violet-500" />
          <ParticleField field={field} ions={ions} showGaps={showGaps} z={z} />
          <p className="text-sm text-muted" data-testid="zoom-text">{ZOOMS[zoomStep]!.text}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold" aria-label="Key">
            <span className="inline-flex items-center gap-1"><i className="inline-block h-3.5 w-3.5 rounded-full bg-red-500" /> Oxygen of water</span>
            <span className="inline-flex items-center gap-1"><i className="inline-block h-3 w-3 rounded-full border border-slate-400 bg-white" /> Hydrogen of water</span>
            <span className="inline-flex items-center gap-1"><i className="inline-block h-3.5 w-3.5 rounded-full bg-purple-500" /> Salt: Na⁺</span>
            <span className="inline-flex items-center gap-1"><i className="inline-block h-3.5 w-3.5 rounded-full bg-green-500" /> Salt: Cl⁻</span>
          </div>
          <button type="button" onClick={() => { setShowGaps((v) => !v); if (zoomStep < 2) setZoomStep(2); }} aria-pressed={showGaps}
            className={`rounded-xl border-2 px-4 py-2 text-sm font-bold ${showGaps ? "border-amber-500 bg-amber-100 text-amber-900" : "border-line"}`}>
            {showGaps ? "Hide the empty spaces" : "Show the empty spaces"}
          </button>
          <p className="text-xs text-muted">This is a model picture to help us imagine the particles. It is not a real photograph, and the sizes are not to scale.</p>
        </section>
      </div>

      <section className="rounded-2xl border-2 border-line bg-white p-4 dark:bg-dark-card" aria-label="How full the gaps are">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-bold">How full are the gaps for salt?</p>
          {saturated && <span className="rounded-full bg-red-500 px-3 py-1 text-xs font-black text-white" style={{ animation: "vlab-pop .5s ease" }} data-testid="saturated">Saturated: the water can take no more salt</span>}
        </div>
        <div className="mt-2 h-5 overflow-hidden rounded-full bg-slate-200 dark:bg-dark-bg" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(filled * 100)} aria-label="Gaps filled">
          <div className="h-full rounded-full" style={{ width: `${Math.round(filled * 100)}%`, background: meterColor, transition: "width 1s ease, background 1s ease" }} data-testid="meter" />
        </div>
        <p className="mt-1 text-sm text-muted">
          <b data-testid="percent">{Math.round(filled * 100)}%</b> full. {volume} ml of water takes about {fmt(capacity)} g of salt, not more ({ions} of {SATURATED_IONS} salt particles are in the picture above).
        </p>
      </section>

      {dissolved > 0 && (
        <section className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 text-sm dark:bg-dark-card" data-testid="evidence">
          <h3 className="text-base font-black">Where did the salt go?</h3>
          <p className="mt-1">
            You dissolved {fmt(dissolved)} g of salt. As crystals it would fill about <b>{fmt(crystalVolumeMl(dissolved))} ml</b>, but the water level rose only about{" "}
            <b data-testid="rise">{fmt(levelRiseMl(dissolved))} ml</b> (from {volume} ml to {fmt(levelMl)} ml). The salt did not make the water much bigger because its particles went into the
            spaces between the water particles.
          </p>
        </section>
      )}

      <details className="rounded-2xl border-2 border-line bg-white p-4 text-sm dark:bg-dark-card">
        <summary className="cursor-pointer text-base font-black">Talking points for the teacher</summary>
        <ul className="ml-5 mt-2 list-disc space-y-1 text-muted">
          <li>Water looks smooth, but it is made of many tiny particles with gaps between them.</li>
          <li>When salt dissolves, its particles (Na⁺ and Cl⁻) spread out and fit into these gaps. That is why the salt seems to disappear and the level hardly changes.</li>
          <li>Try 10 ml, 50 ml and 100 ml of water. More water has more gaps, so it takes more salt: about 36 g in 100 ml.</li>
          <li>When the gaps for salt are all used, the water is saturated. The extra salt cannot go in and stays at the bottom.</li>
          <li>In the picture, salt particles are drawn bigger than the real gaps for clarity.</li>
        </ul>
      </details>
    </div>
  );
}
