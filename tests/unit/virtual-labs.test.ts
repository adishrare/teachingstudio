import { describe, expect, it } from "vitest";
import { EXPERIMENTS, MAX_BEAKERS, beakerLetter, colourName, dilutionFactor, particlesInBeaker, particlesInFirstBeaker, plainNumber, scientific, solutionColour } from "../../src/lib/virtual-labs";

describe("virtual lab: particles are very small", () => {
  it("allows up to 15 beakers, lettered A to O", () => {
    expect(MAX_BEAKERS).toBe(15);
    expect(beakerLetter(0)).toBe("A");
    expect(beakerLetter(14)).toBe("O");
  });
  it("each beaker holds one tenth of the particles of the one before", () => {
    for (let i = 1; i < MAX_BEAKERS; i++) expect(particlesInBeaker(2, i) / particlesInBeaker(2, i - 1)).toBeCloseTo(0.1, 10);
    expect(dilutionFactor(14)).toBe(1e14);
  });
  it("two crystals hold about 2e20 particles, and the last beaker still holds millions", () => {
    const first = particlesInFirstBeaker(2);
    expect(first).toBeGreaterThan(1e20);
    expect(first).toBeLessThan(3e20);
    expect(particlesInBeaker(2, 14)).toBeGreaterThan(1e6);
    expect(particlesInFirstBeaker(3) / particlesInFirstBeaker(2)).toBeCloseTo(1.5, 10);
  });
  it("the colour fades one beaker after another and ends as water", () => {
    const g = (i: number) => Number(solutionColour(i).match(/\d+/g)![1]); // green channel rises as the colour fades
    for (let i = 1; i < 8; i++) expect(g(i)).toBeGreaterThanOrEqual(g(i - 1));
    expect(colourName(0)).toBe("Deep purple");
    expect(colourName(14)).toBe("Too faint to see");
    expect(solutionColour(14)).toBe("rgb(236,246,253)");
    expect(g(0)).toBeLessThan(40);
  });
  it("3 crystals are a little darker than 2 at the same beaker", () => {
    const g = (c: string) => Number(c.match(/\d+/g)![1]);
    expect(g(solutionColour(2, 1.5))).toBeLessThan(g(solutionColour(2, 1)));
  });
  it("writes big numbers in short and plain form", () => {
    expect(scientific(1.9e20)).toEqual({ mantissa: "1.9", exponent: 20 });
    expect(scientific(9.96e5)).toEqual({ mantissa: "1.0", exponent: 6 });
    expect(plainNumber(1.9e6)).toBe("1 900 000");
    expect(plainNumber(1e9)).toBe("1 000 000 000");
    expect(plainNumber(2.3e20)).toBe("230 000 000 000 000 000 000");
  });
  it("is listed for classes 6 to 8", () => {
    expect(EXPERIMENTS[0]).toMatchObject({ id: "particles-small", levels: ["6-8"] });
    expect(EXPERIMENTS.map((e) => e.id)).toEqual(["particles-small", "particles-spaces", "particles-motion", "particles-attract"]);
  });
});

import { SALT_SCOOPS, WATER_CHOICES, SATURATED_IONS, buildWaterField, crystalVolumeMl, dissolvedGrams, gapsFilled, ionsShown, levelRiseMl, saltCapacityGrams } from "../../src/lib/virtual-labs";

describe("virtual lab: spaces between particles (salt in water)", () => {
  it("offers 10, 50 and 100 ml of water and scoops of 1, 2, 5 and 10 g", () => {
    expect([...WATER_CHOICES]).toEqual([10, 50, 100]);
    expect([...SALT_SCOOPS]).toEqual([1, 2, 5, 10]);
  });
  it("water takes about 36 g of salt per 100 ml, in proportion to its volume", () => {
    expect(saltCapacityGrams(100)).toBeCloseTo(36, 6);
    expect(saltCapacityGrams(50)).toBeCloseTo(18, 6);
    expect(saltCapacityGrams(10)).toBeCloseTo(3.6, 6);
  });
  it("salt up to the capacity dissolves, the rest stays undissolved", () => {
    expect(dissolvedGrams(20, 100)).toBe(20);
    expect(dissolvedGrams(45, 100)).toBeCloseTo(36, 6);
    expect(dissolvedGrams(5, 10)).toBeCloseTo(3.6, 6);
  });
  it("the level rises much less than the salt's own volume", () => {
    expect(levelRiseMl(36)).toBeGreaterThan(9);
    expect(levelRiseMl(36)).toBeLessThan(12);
    expect(crystalVolumeMl(36)).toBeGreaterThan(16);
    expect(levelRiseMl(36)).toBeLessThan(crystalVolumeMl(36));
  });
  it("the gaps fill up in step with the salt, and stop at full", () => {
    expect(gapsFilled(0, 100)).toBe(0);
    expect(gapsFilled(18, 100)).toBeCloseTo(0.5, 6);
    expect(gapsFilled(100, 100)).toBe(1);
    expect(ionsShown(0)).toBe(0);
    expect(ionsShown(0.5)).toBe(6);
    expect(ionsShown(1)).toBe(SATURATED_IONS);
    expect(ionsShown(7)).toBe(SATURATED_IONS);
  });
  it("the water picture is always the same, with 54 molecules and 12 well-spread gaps for salt", () => {
    const a = buildWaterField();
    expect(a).toEqual(buildWaterField());
    expect(a.water).toHaveLength(54);
    expect(a.sites).toHaveLength(SATURATED_IONS);
    expect(new Set(a.sites.map((s) => `${s.x},${s.y}`)).size).toBe(SATURATED_IONS);
    // each gap is clear of every water molecule centre by more than a water radius
    for (const s of a.sites) for (const m of a.water) expect(Math.hypot(s.x - m.x, s.y - m.y)).toBeGreaterThan(14);
    // and no two chosen gaps sit on top of each other
    for (let i = 0; i < a.sites.length; i++) for (let j = i + 1; j < a.sites.length; j++) expect(Math.hypot(a.sites[i]!.x - a.sites[j]!.x, a.sites[i]!.y - a.sites[j]!.y)).toBeGreaterThan(20);
  });
});
