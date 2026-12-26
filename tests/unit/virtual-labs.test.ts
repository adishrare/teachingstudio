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
  });
});
