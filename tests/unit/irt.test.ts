import { describe, expect, it } from "vitest";
import { estimateAbility, fitRasch, itemAdvice, pickAdaptive, practiceTargetDifficulty, successChance, type Obs } from "../../src/lib/irt";

/** A small seeded random generator so the simulated class is the same every run. */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function normal(r: () => number) { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }

function simulate(persons: number, trueB: number[], seed = 7): Obs[] {
  const r = rng(seed);
  const out: Obs[] = [];
  for (let p = 0; p < persons; p++) {
    const th = normal(r) * 1.0;
    trueB.forEach((b, i) => out.push([i, p, r() < successChance(th, b) ? 1 : 0]));
  }
  return out;
}

describe("Rasch calibration", () => {
  const trueB = [-1.6, -1, -0.5, 0, 0.3, 0.8, 1.2, 1.7];
  it("recovers known difficulties from 300 simulated students", () => {
    const res = fitRasch(trueB.length, simulate(300, trueB));
    expect(res.enough).toBe(true);
    const centre = trueB.reduce((a, b) => a + b, 0) / trueB.length;
    const err = res.items.map((f, i) => Math.abs((f.difficulty ?? 99) - (trueB[i]! - centre)));
    expect(Math.max(...err)).toBeLessThan(0.35);
    expect(res.items.every((f) => f.status === "ok")).toBe(true);
    // The order of difficulty must be right.
    const order = [...res.items].sort((a, b) => a.difficulty! - b.difficulty!).map((f) => f.item);
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  it("centres difficulties on zero and gives a standard error", () => {
    const res = fitRasch(trueB.length, simulate(200, trueB, 3));
    const mean = res.items.reduce((a, f) => a + f.difficulty!, 0) / res.items.length;
    expect(Math.abs(mean)).toBeLessThan(0.1);
    expect(res.items[0]!.se).toBeGreaterThan(0);
  });
  it("refuses to report anything for a small class", () => {
    const res = fitRasch(trueB.length, simulate(12, trueB));
    expect(res.enough).toBe(false);
    expect(res.items.every((f) => f.difficulty === null)).toBe(true);
  });
  it("marks a question everyone got right as extreme, and says what to check", () => {
    const obs = simulate(120, trueB).filter((o) => o[0] !== 3);
    for (let p = 0; p < 120; p++) obs.push([3, p, 1]);
    const res = fitRasch(trueB.length, obs);
    expect(res.items[3]!.status).toBe("extreme");
    expect(itemAdvice(res.items[3]!)).toMatch(/Everyone answered/);
    expect(res.items[4]!.difficulty).not.toBeNull();
  });
  it("flags a mis-keyed question as unpredictable", () => {
    const r = rng(11);
    const obs = simulate(250, trueB).filter((o) => o[0] !== 4);
    for (let p = 0; p < 250; p++) obs.push([4, p, r() < 0.5 ? 1 : 0]); // random: not related to ability
    const res = fitRasch(trueB.length, obs);
    expect(res.items[4]!.infit!).toBeGreaterThan(1.2);
  });
  it("calls an item with under 30 answers rough", () => {
    const obs = simulate(60, trueB).filter((o) => o[0] !== 7 || o[1] < 20);
    const res = fitRasch(trueB.length, obs);
    expect(res.items[7]!.status).toBe("rough");
  });
});

describe("student ability and the adaptive pick", () => {
  it("puts a student who gets the hard ones right above one who misses easy ones", () => {
    const strong = estimateAbility([{ difficulty: 1, correct: true }, { difficulty: 0, correct: true }, { difficulty: 1.5, correct: true }, { difficulty: -1, correct: true }]);
    const weak = estimateAbility([{ difficulty: -1, correct: false }, { difficulty: 0, correct: false }, { difficulty: -1.5, correct: true }, { difficulty: 1, correct: false }]);
    expect(strong.theta).toBeGreaterThan(0.5);
    expect(weak.theta).toBeLessThan(-0.3);
    expect(Number.isFinite(estimateAbility([{ difficulty: 0, correct: true }]).theta)).toBe(true);
    expect(estimateAbility([]).theta).toBe(0);
  });
  it("aims for questions a little easier than the student's level", () => {
    expect(practiceTargetDifficulty(0)).toBeLessThan(0);
    expect(practiceTargetDifficulty(1)).toBeCloseTo(1 - Math.log(0.7 / 0.3), 6);
  });
  it("picks nearest to target, skips seen, mixes outcomes, and fills with uncalibrated last", () => {
    const pool = [
      { id: "a", co: "CO1", difficulty: -2 }, { id: "b", co: "CO1", difficulty: -0.9 }, { id: "c", co: "CO1", difficulty: -0.8 },
      { id: "d", co: "CO2", difficulty: 0.1 }, { id: "e", co: "CO2", difficulty: 2 }, { id: "f", co: "CO3", difficulty: null },
    ];
    const still = () => 0;
    const got = pickAdaptive(pool, 0, 3, new Set(["c"]), 3, still);
    expect(got[0]).toBe("b");                       // target about -0.85, nearest unseen
    expect(got).not.toContain("c");
    expect(got).not.toContain("f");
    const all = pickAdaptive(pool, 0, 6, new Set(), 3, still);
    expect(all[all.length - 1]).toBe("f");
    expect(new Set(all).size).toBe(all.length);
    const mixed = pickAdaptive([...pool, { id: "g", co: "CO1", difficulty: -0.85 }, { id: "h", co: "CO1", difficulty: -0.86 }], 0, 4, new Set(), 2, still);
    expect(mixed.filter((id) => ["a", "b", "c", "g", "h"].includes(id)).length).toBeLessThanOrEqual(3); // cap of 2 per outcome, then fill
  });
});
