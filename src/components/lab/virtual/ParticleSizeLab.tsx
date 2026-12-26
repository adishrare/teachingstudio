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
const btn = "inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-40";

/** A crystal that drops from the top, rests on the bottom, then dissolves. */
function Crystal({ i, dissolving }: { i: number; dissolving: boolean }) {
  const [dropped, setDropped] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setDropped(true)); return () => cancelAnimationFrame(t); }, []);
  return (
    <rect x={36 + i * 10} y={dropped ? 100 : 6} width="6" height="6" fill="#3b0764" transform={`rotate(${i * 25} ${39 + i * 10} 103)`}
      style={{ opacity: dissolving ? 0 : 1, transition: "y 0.9s ease-in, opacity 1.8s ease" }} />
  );
}

function Beaker({ letter, fill, level, selected, label, onSelect, crystals, dissolving }: {
  letter: string; fill: string; level: number; selected: boolean; label: string; onSelect: () => void; crystals: number; dissolving: boolean;
}) {
  // Glass 70 wide, 110 tall; the liquid rises with level (0 to 1).
  const [shown, setShown] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(t); }, []);
  const h = 84 * (shown ? level : 0);
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} aria-label={label} data-testid={`beaker-${letter}`}
      className={`flex w-24 shrink-0 flex-col items-center rounded-xl border p-2 text-center transition ${selected ? "border-slate bg-mist dark:bg-dark-bg" : "border-line bg-white dark:bg-dark-card"}`}>
      <svg viewBox="0 0 90 120" className="h-28 w-20" aria-hidden>
        <defs><clipPath id={`clip-${letter}`}><path d="M18 14 L72 14 L68 108 Q68 112 64 112 L26 112 Q22 112 22 108 Z" /></clipPath></defs>
        <g clipPath={`url(#clip-${letter})`}>
          <rect x="10" y={112 - h} width="70" height={h + 2} fill={fill} style={{ transition: "y 0.9s ease, height 0.9s ease, fill 1.6s ease" }} />
          {crystals > 0 && [0, 1, 2].slice(0, crystals).map((i) => <Crystal key={i} i={i} dissolving={dissolving} />)}
        </g>
        <path d="M18 14 L22 108 Q22 112 26 112 L64 112 Q68 112 68 108 L72 14" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="text-slate" />
        <path d="M14 14 L76 14" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="text-slate" />
        {[40, 62, 84].map((y) => <path key={y} d={`M24 ${y + 20} h8`} stroke="currentColor" strokeWidth="1" className="text-muted" />)}
      </svg>
      <span className="mt-1 text-sm font-black">Beaker {letter}</span>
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

  return (
    <div className="space-y-4" data-testid="particle-lab">
      <section className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">
        <h2 className="text-base font-bold">What to do</h2>
        <ol className="ml-5 mt-2 list-decimal space-y-1 text-muted">
          <li>Put 2 or 3 crystals of potassium permanganate in beaker A (100 ml of water).</li>
          <li>Take 10 ml of that solution and mix it with 90 ml of water in a new beaker.</li>
          <li>Repeat step 2 again and again, up to {MAX_BEAKERS} beakers, and watch the colour.</li>
        </ol>
      </section>

      <section className="rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
        <div className="flex flex-wrap items-center gap-3">
          <fieldset className="flex items-center gap-2 text-sm" disabled={stage !== "empty"}>
            <legend className="sr-only">Number of crystals</legend>
            <span className="font-semibold">Crystals:</span>
            {[2, 3].map((n) => (
              <label key={n} className={`cursor-pointer rounded-lg border px-3 py-1.5 font-semibold ${crystals === n ? "border-slate bg-slate text-white" : "border-line"} ${stage !== "empty" ? "opacity-50" : ""}`}>
                <input type="radio" name="crystals" className="sr-only" checked={crystals === n} onChange={() => setCrystals(n)} /> {n}
              </label>
            ))}
          </fieldset>
          <button type="button" onClick={addCrystals} disabled={stage !== "empty"} className={`${btn} bg-slate text-white`}>
            Add crystals to beaker A
          </button>
          <button type="button" onClick={dilute} disabled={stage !== "dissolved" || count >= MAX_BEAKERS} className={`${btn} bg-slate text-white`}>
            {count >= MAX_BEAKERS ? `All ${MAX_BEAKERS} beakers used` : stage === "dissolved" ? `Take ${TRANSFER_ML} ml from ${beakerLetter(count - 1)}, add ${WATER_ML} ml water in ${beakerLetter(count)}` : "Dilute"}
          </button>
          <button type="button" onClick={undo} disabled={count <= 1} className={`${btn} border border-line`}>Remove last beaker</button>
          <button type="button" onClick={reset} className={`${btn} border border-line`}>Start again</button>
        </div>
        <p role="status" aria-live="polite" className="mt-3 rounded-lg bg-mist px-3 py-2 text-sm dark:bg-dark-bg" data-testid="lab-note">{note}</p>

        <div className="mt-4 overflow-x-auto pb-2">
          <div className="flex min-w-max items-end gap-2" data-testid="bench">
            {beakers.map((b) => (
              <Beaker key={b.letter} letter={b.letter} fill={b.fill} level={1}
                selected={sel.i === b.i} onSelect={() => setSelected(b.i)} crystals={b.i === 0 && stage !== "empty" ? crystals : 0} dissolving={stage === "dissolved"}
                label={`Beaker ${b.letter}: ${b.name}, ${b.volume} ml`} />
            ))}
          </div>
        </div>
        <p className="text-xs text-muted">Tap a beaker to look closer. The colours are close to what you would see, not exact.</p>
      </section>

      <section aria-labelledby="look-closer" className="rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card" data-testid="look-closer">
        <h2 id="look-closer" className="text-base font-bold">Look closer: beaker {sel.letter}</h2>
        <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
          <div className="flex justify-between gap-3"><dt className="text-muted">Colour</dt><dd className="font-semibold" data-testid="sel-colour">{sel.name}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Liquid in it now</dt><dd className="font-semibold">{sel.volume} ml</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Diluted</dt><dd className="font-semibold">{dil === 1 ? "not diluted" : `${plainNumber(dil)} times`}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Particles of permanganate in {BEAKER_ML} ml</dt>
            <dd className="font-semibold" data-testid="sel-particles">{stage === "dissolved" || sel.i > 0 ? <>about {sci.mantissa} × 10<sup>{sci.exponent}</sup></> : "none yet"}</dd></div>
        </dl>
        {(stage === "dissolved" || sel.i > 0) && (
          <p className="mt-2 text-muted">
            That is about <span className="break-all font-semibold text-ink dark:text-white">{plainNumber(particles)}</span> particles. Each beaker has ten times fewer than the one before, so the colour fades.
            {sel.i >= 5 && " The colour is now too faint to see, but the particles are still there."}
          </p>
        )}
      </section>

      {done && (
        <section className="rounded-xl border border-line bg-peach-tint p-4 text-sm dark:bg-dark-card" data-testid="conclusion">
          <h2 className="text-base font-bold">What this shows</h2>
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
