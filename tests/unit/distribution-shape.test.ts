import { describe, expect, it } from "vitest";
import { describeShape, distribution, kde, normalPdf } from "../../src/lib/performance";

// Deterministic normal-looking marks: evenly spaced normal quantiles (inverse CDF by bisection).
function normalMarks(n: number, mean: number, sd: number): number[] {
  const cdf = (z: number) => 0.5 * (1 + Math.tanh(Math.sqrt(Math.PI) * Math.log(2) * z)); // close enough here
  const inv = (p: number) => {
    let lo = -6, hi = 6;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (cdf(mid) < p) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  };
  return Array.from({ length: n }, (_, i) => mean + sd * inv((i + 0.5) / n));
}

describe("is it a bell curve?", () => {
  it("normal marks are called a bell curve, centred on the class mean", () => {
    const s = describeShape(normalMarks(60, 62, 12));
    expect(s.kind).toBe("bell curve");
    expect(s.sentence).toMatch(/class mean of 62%/);
    expect(s.p!).toBeGreaterThanOrEqual(0.05);
  });

  it("two clusters are reported as two groups with their centres", () => {
    const marks = [...normalMarks(30, 30, 5), ...normalMarks(30, 80, 5)];
    const s = describeShape(marks);
    expect(s.kind).toBe("two groups");
    expect(s.peaks[0]!).toBeGreaterThan(24);
    expect(s.peaks[0]!).toBeLessThan(36);
    expect(s.peaks[s.peaks.length - 1]!).toBeGreaterThan(74);
  });

  it("marks crowded at the top with a long low tail are 'bunched high'", () => {
    const marks = [...Array(30).fill(0).map((_, i) => 85 + (i % 10)), 60, 50, 40, 30, 20, 15, 10];
    expect(describeShape(marks).kind).toBe("bunched high");
  });

  it("too few students: no verdict", () => {
    expect(describeShape([40, 50, 60]).kind).toBe("too few");
  });

  it("everyone equal", () => {
    expect(describeShape(Array(10).fill(70)).kind).toBe("all equal");
  });

  it("the smoothed shape integrates to about 1 over 0–100 for central marks", () => {
    const xs = Array.from({ length: 1001 }, (_, i) => i / 10);
    const ys = kde(normalMarks(40, 50, 10), xs);
    const area = ys.reduce((a, y) => a + y * 0.1, 0);
    expect(area).toBeGreaterThan(0.97);
    expect(area).toBeLessThan(1.01);
    expect(normalPdf(50, 50, 10)).toBeCloseTo(0.0399, 3);
  });

  it("distribution() carries the values and the shape", () => {
    const d = distribution(normalMarks(20, 55, 10))!;
    expect(d.values).toHaveLength(20);
    expect(d.shape.kind).toBe("bell curve");
  });
});
