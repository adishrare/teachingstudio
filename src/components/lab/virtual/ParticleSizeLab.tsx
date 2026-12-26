"use client";

/** Virtual lab, class 6: particles of matter are very small (dilution of potassium permanganate, up to 15 beakers). */
import { useEffect, useRef, useState } from "react";
import {
  BEAKER_ML,
  MAX_BEAKERS,
  TRANSFER_ML,
  WATER_ML,
  WATER_RGB,
  beakerLetter,
  colourName,
  dilutionFactor,
  particlesInBeaker,
  plainNumber,
  scientific,
  solutionColour,
} from "@/lib/virtual-labs";

const water = `rgb(${WATER_RGB.join(",")})`;
const btn = "inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-black disabled:opacity-40";
const GRADIENT = "linear-gradient(120deg,#8b5cf6,#ec4899 60%,#f97316)";
const chipCls = (on: boolean) => `cursor-pointer rounded-full border-2 px-4 py-1.5 text-sm font-black transition ${on ? "text-white shadow-md" : "bg-white text-ink dark:bg-dark-card dark:text-white"}`;
const chipStyle = (on: boolean) => (on ? { background: "#8b5cf6", borderColor: "#8b5cf6" } : { borderColor: "#c4b5fd" });
const CARD_TINTS = ["#fdf2f8", "#f5f3ff", "#ecfeff", "#fffbeb", "#f0fdf4"];

/** A crystal that drops from the top, rests on the bottom, then dissolves. */
function Crystal({ i, dissolving }: { i: number; dissolving: boolean }) {
  const [dropped, setDropped] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setDropped(true)); return () => cancelAnimationFrame(t); }, []);
  return (
    <rect x={36 + i * 10} y={dropped ? 100 : 6} width="6" height="6" fill="#3b0764" transform={`rotate(${i * 25} ${39 + i * 10} 103)`}
      style={{ opacity: dissolving ? 0 : 1, transition: "y 0.9s ease-in, opacity 1.8s ease" }} />
  );
}

function Beaker({ letter, index, fill, level, selected, label, onSelect, crystals, dissolving, sourceFill, fresh }: {
  letter: string; index: number; fill: string; level: number; selected: boolean; label: string; onSelect: () => void; crystals: number; dissolving: boolean;
  /** Colour of the solution poured in from the beaker before; drops of it fall once when this beaker is new. */
  sourceFill: string | null; fresh: boolean;
}) {
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(t); }, []);
  const h = 84 * (shown ? level : 0);
  const gid = `bk-${letter}`;
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} aria-label={label} data-testid={`beaker-${letter}`}
      className={`flex w-28 shrink-0 flex-col items-center rounded-2xl border-2 p-2 text-center transition hover:-translate-y-0.5 ${selected ? "shadow-lg" : ""}`}
      style={{ background: CARD_TINTS[index % CARD_TINTS.length], borderColor: selected ? "#8b5cf6" : "transparent", animation: fresh ? "vlab-pop .5s ease" : undefined }}>
      <svg viewBox="0 0 90 120" className="h-32 w-24" aria-hidden>
        <defs>
          <clipPath id={`clip-${letter}`}><path d="M18 14 L72 14 L68 108 Q68 112 64 112 L26 112 Q22 112 22 108 Z" /></clipPath>
          <linearGradient id={`${gid}-shine`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#fff" stopOpacity="0.55" /><stop offset="0.35" stopColor="#fff" stopOpacity="0" /></linearGradient>
        </defs>
        <g clipPath={`url(#clip-${letter})`}>
          <rect x="10" y={112 - h} width="70" height={h + 2} fill={fill} style={{ transition: "y 0.9s ease, height 0.9s ease, fill 1.6s ease" }} />
          <rect x="10" y={112 - h} width="70" height="4" fill="#fff" opacity="0.35" style={{ transition: "y 0.9s ease" }} />
          {[30, 42, 52, 60].map((x, i) => <circle key={x} cx={x} cy={106} r={1.6 + (i % 2)} fill="#fff" opacity="0" style={{ animation: `vlab-rise ${2.6 + i * 0.5}s ease-in ${i * 0.6}s infinite` }} />)}
          {crystals > 0 && [0, 1, 2].slice(0, crystals).map((i) => <Crystal key={i} i={i} dissolving={dissolving} />)}
          {fresh && sourceFill && [0, 1, 2].map((i) => <circle key={i} cx={38 + i * 7} cy={14} r="3.2" fill={sourceFill} stroke="#fff" strokeWidth="0.6" style={{ animation: `vlab-fall 0.9s ease-in ${i * 0.18}s 1 both` }} />)}
        </g>
        <path d="M24 22 L27 100" stroke={`url(#${gid}-shine)`} strokeWidth="5" strokeLinecap="round" />
        <path d="M18 14 L22 108 Q22 112 26 112 L64 112 Q68 112 68 108 L72 14" fill="none" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M14 14 L76 14" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" />
        {[40, 62, 84].map((y) => <path key={y} d={`M24 ${y + 20} h8`} stroke="#64748b" strokeWidth="1" />)}
      </svg>
      <span className="mt-1 rounded-full px-3 py-0.5 text-sm font-black text-white" style={{ background: selected ? "#8b5cf6" : "#94a3b8" }}>Beaker {letter}</span>
    </button>
  );
}

export function ParticleSizeLab() {
  const [crystals, setCrystals] = useState(2);
  const [stage, setStage] = useState<"empty" | "dropped" | "dissolved">("empty");
  const [count, setCount] = useState(1); // beakers on the bench
  const [selected, setSelected] = useState(0);
  const [note, setNote] = useState("Beaker A holds 100 ml of water. Choose how many crystals to add, then add them.");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const strength = crystals === 3 ? 1.5 : 1;

  function addCrystals() {
    setStage("dropped");
    setNote(`${crystals} crystals of potassium permanganate drop into beaker A and start to dissolve…`);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setStage("dissolved");
      setNote("The crystals dissolved and the water turned deep purple. Now make beaker B: take 10 ml from A and mix it with 90 ml of water.");
    }, 1400);
  }
  function dilute() {
    if (stage !== "dissolved" || count >= MAX_BEAKERS) return;
    const from = beakerLetter(count - 1);
    const to = beakerLetter(count);
    setCount(count + 1);
    setSelected(count);
    const name = colourName(count, strength).toLowerCase();
    setNote(`${TRANSFER_ML} ml from beaker ${from} was mixed with ${WATER_ML} ml of water in beaker ${to}. The colour is now: ${name}.`);
  }
  function undo() {
    if (count <= 1) return;
    setCount(count - 1);
    setSelected(Math.min(selected, count - 2));
    setNote(`Beaker ${beakerLetter(count - 1)} was removed.`);
  }
  function reset() {
    if (timer.current) clearTimeout(timer.current);
    setStage("empty");
    setCount(1);
    setSelected(0);
    setNote("Beaker A holds 100 ml of water. Choose how many crystals to add, then add them.");
  }

  const beakers = Array.from({ length: count }, (_, i) => {
    const coloured = stage === "dissolved" || i > 0;
    const idx = i;
    return {
      i,
      letter: beakerLetter(i),
      fill: coloured ? solutionColour(idx, strength) : water,
      name: coloured ? colourName(idx, strength) : "Colourless",
      volume: i < count - 1 ? BEAKER_ML - TRANSFER_ML : BEAKER_ML,
    };
  });
  const sel = beakers[Math.min(selected, count - 1)]!;
  const particles = particlesInBeaker(crystals, sel.i);
  const sci = scientific(particles);
  const dil = dilutionFactor(sel.i);
  const done = count >= 4 && stage === "dissolved";

  // Bars: each beaker has ten times fewer particles, so each bar steps down by the same amount (the height follows the number of zeros). The last one is still there.
  const barH = (idx: number) => 100 - idx * 6;

  return (
    <div className="space-y-4" data-testid="particle-lab">
      <section className="rounded-2xl p-4 text-white shadow-md" style={{ background: GRADIENT }}>
        <h2 className="text-lg font-black">Can one tiny crystal colour a whole beaker of water?</h2>
        <p className="mt-1 text-sm text-white/90">
          Drop purple crystals into water, then keep making the colour weaker by mixing a little of it with fresh water again and again. Watch the colour fade, and count the particles.
        </p>
      </section>

      <section className="rounded-2xl border-2 bg-white p-4 text-sm dark:bg-dark-card" style={{ borderColor: "#ddd6fe" }}>
        <h2 className="text-base font-black">What to do</h2>
        <ol className="mt-2 space-y-1.5">
          {[
            `Put 2 or 3 crystals of potassium permanganate in beaker A (100 ml of water).`,
            `Take 10 ml of that solution and mix it with 90 ml of water in a new beaker.`,
            `Repeat step 2 again and again, up to ${MAX_BEAKERS} beakers, and watch the colour.`,
          ].map((t, k) => (
            <li key={k} className="flex items-start gap-2.5">
              <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-black text-white" style={{ background: ["#8b5cf6", "#ec4899", "#f97316"][k] }}>{k + 1}</span>
              <span className="text-muted">{t}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-2xl border-2 bg-white p-4 dark:bg-dark-card" style={{ borderColor: "#fbcfe8" }}>
        <div className="flex flex-wrap items-center gap-3">
          <fieldset className="flex items-center gap-2 text-sm" disabled={stage !== "empty"}>
            <legend className="sr-only">Number of crystals</legend>
            <span className="font-black">Crystals:</span>
            {[2, 3].map((n) => (
              <label key={n} className={`${chipCls(crystals === n)} ${stage !== "empty" ? "opacity-50" : ""}`} style={chipStyle(crystals === n)}>
                <input type="radio" name="crystals" className="sr-only" checked={crystals === n} onChange={() => setCrystals(n)} /> {n}
              </label>
            ))}
          </fieldset>
          <button type="button" onClick={addCrystals} disabled={stage !== "empty"} className={`${btn} text-white shadow-md hover:opacity-90`} style={{ background: "linear-gradient(120deg,#7c3aed,#c026d3)" }}>
            Add crystals to beaker A
          </button>
          <button type="button" onClick={dilute} disabled={stage !== "dissolved" || count >= MAX_BEAKERS} className={`${btn} text-white shadow-md hover:opacity-90`} style={{ background: "linear-gradient(120deg,#f97316,#ec4899)" }}>
            {count >= MAX_BEAKERS ? `All ${MAX_BEAKERS} beakers used` : stage === "dissolved" ? `Take ${TRANSFER_ML} ml from ${beakerLetter(count - 1)}, add ${WATER_ML} ml water in ${beakerLetter(count)}` : "Dilute"}
          </button>
          <button type="button" onClick={undo} disabled={count <= 1} className={`${btn} border-2 border-line`}>Remove last beaker</button>
          <button type="button" onClick={reset} className={`${btn} border-2 border-line`}>Start again</button>
        </div>
        <p role="status" aria-live="polite" className="mt-3 rounded-xl bg-sky-50 px-3 py-2 text-sm font-medium text-slate-800 dark:bg-dark-bg dark:text-white" data-testid="lab-note">{note}</p>

        <div className="mt-4 overflow-x-auto pb-2">
          <div className="flex min-w-max items-end gap-2" data-testid="bench">
            {beakers.map((b) => (
              <Beaker key={b.letter} letter={b.letter} index={b.i} fill={b.fill} level={1} sourceFill={b.i > 0 ? beakers[b.i - 1]!.fill : null} fresh={b.i === count - 1 && b.i > 0}
                selected={sel.i === b.i} onSelect={() => setSelected(b.i)} crystals={b.i === 0 && stage !== "empty" ? crystals : 0} dissolving={stage === "dissolved"}
                label={`Beaker ${b.letter}: ${b.name}, ${b.volume} ml`} />
            ))}
          </div>
        </div>
        <p className="text-xs text-muted">Tap a beaker to look closer. The colours are close to what you would see, not exact.</p>
      </section>

      {stage === "dissolved" && (
        <section className="rounded-2xl border-2 bg-white p-4 text-sm dark:bg-dark-card" style={{ borderColor: "#bae6fd" }} aria-label="Particles in each beaker" data-testid="bars">
          <p className="font-black">Particles in each beaker</p>
          <p className="text-xs text-muted">Each bar is shorter than the one before, because each beaker has ten times fewer particles. The bars never reach zero.</p>
          <div className="mt-3 flex items-end gap-1.5 overflow-x-auto pb-1" style={{ height: "7.5rem" }}>
            {beakers.map((b) => (
              <button key={b.letter} type="button" onClick={() => setSelected(b.i)} aria-label={`Beaker ${b.letter} particles`} className="flex shrink-0 flex-col items-center justify-end gap-1" style={{ width: "2.1rem", height: "100%" }}>
                <span className="w-full rounded-t-lg" style={{ height: `${barH(b.i)}%`, background: b.i === 0 ? "#6d28d9" : `linear-gradient(180deg,#8b5cf6,${b.fill})`, border: sel.i === b.i ? "2px solid #ec4899" : "2px solid transparent", transition: "height .9s ease" }} />
                <span className="text-[11px] font-black text-slate-600 dark:text-white">{b.letter}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="look-closer" className="rounded-2xl border-2 bg-white p-4 text-sm dark:bg-dark-card" style={{ borderColor: "#bbf7d0" }} data-testid="look-closer">
        <h2 id="look-closer" className="flex items-center gap-2 text-base font-black">
          <span className="inline-block h-4 w-4 rounded-full border-2 border-white shadow" style={{ background: sel.fill, outline: "1px solid #cbd5e1" }} aria-hidden /> Look closer: beaker {sel.letter}
        </h2>
        <dl className="mt-2 grid gap-2 sm:grid-cols-2">
          <div className="flex justify-between gap-3 rounded-xl bg-violet-50 px-3 py-2 dark:bg-dark-bg"><dt className="text-muted">Colour</dt><dd className="font-black" data-testid="sel-colour">{sel.name}</dd></div>
          <div className="flex justify-between gap-3 rounded-xl bg-sky-50 px-3 py-2 dark:bg-dark-bg"><dt className="text-muted">Liquid in it now</dt><dd className="font-black">{sel.volume} ml</dd></div>
          <div className="flex justify-between gap-3 rounded-xl bg-amber-50 px-3 py-2 dark:bg-dark-bg"><dt className="text-muted">Diluted</dt><dd className="font-black">{dil === 1 ? "not diluted" : `${plainNumber(dil)} times`}</dd></div>
          <div className="flex justify-between gap-3 rounded-xl bg-pink-50 px-3 py-2 dark:bg-dark-bg"><dt className="text-muted">Particles of permanganate in {BEAKER_ML} ml</dt>
            <dd className="font-black" data-testid="sel-particles">{stage === "dissolved" || sel.i > 0 ? <>about {sci.mantissa} × 10<sup>{sci.exponent}</sup></> : "none yet"}</dd></div>
        </dl>
        {(stage === "dissolved" || sel.i > 0) && (
          <p className="mt-2 text-muted">
            That is about <span className="break-all font-black text-ink dark:text-white">{plainNumber(particles)}</span> particles. Each beaker has ten times fewer than the one before, so the colour fades.
            {sel.i >= 5 && " The colour is now too faint to see, but the particles are still there."}
          </p>
        )}
      </section>

      {done && (
        <section className="rounded-2xl p-4 text-sm text-white shadow-md" style={{ background: "linear-gradient(120deg,#10b981,#0ea5e9)", animation: "vlab-pop .5s ease" }} data-testid="conclusion">
          <h2 className="text-base font-black">What this shows</h2>
          <p className="mt-1">
            You made the solution {plainNumber(dilutionFactor(count - 1))} times weaker, and the water was still coloured at first. So a few crystals of
            potassium permanganate hold a very large number of tiny particles, enough to colour a huge amount of water.
            {" "}<b>The particles of matter are very small.</b> They are so small that we cannot see them with our eyes.
          </p>
        </section>
      )}
    </div>
  );
}
