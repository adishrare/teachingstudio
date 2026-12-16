import { describe, expect, it } from "vitest";
import { cronbachAlpha, distractorRows, gainWords, kr20, normalisedGain, practiceProgress, reliabilityNote } from "../../src/lib/assessment-quality";

describe("reliability (KR-20 and alpha)", () => {
  it("is high when the same students keep doing well", () => {
    const m = [[1, 1, 1, 1], [1, 1, 1, 0], [1, 1, 0, 0], [1, 0, 0, 0], [0, 0, 0, 0], [1, 1, 1, 1]];
    expect(kr20(m)).toBeGreaterThan(0.8);
  });
  it("is low or negative when items are unrelated", () => {
    const m = [[1, 0, 0, 1], [0, 1, 1, 0], [1, 0, 1, 0], [0, 1, 0, 1], [1, 1, 1, 0], [0, 0, 0, 1]];
    expect(kr20(m)!).toBeLessThan(0.3);
  });
  it("gives nothing for too little data or no variation", () => {
    expect(kr20([[1, 0], [0, 1]])).toBeNull();
    expect(kr20([[1, 1], [1, 1], [1, 1], [1, 1], [1, 1]])).toBeNull();
    expect(cronbachAlpha([[1], [0], [1], [0], [1]])).toBeNull();
  });
  it("works with marks, not just right or wrong, and matches a hand-worked case", () => {
    // identical items give perfect agreement
    const m = [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]];
    expect(cronbachAlpha(m)).toBe(1);
  });
  it("describes the figure in plain words and warns about short tests", () => {
    expect(reliabilityNote(0.85, 20).label).toBe("Good");
    expect(reliabilityNote(0.72, 12).label).toBe("Acceptable");
    expect(reliabilityNote(0.55, 5).advice).toMatch(/fewer than 10/);
    expect(reliabilityNote(0.2, 20).label).toBe("Poor");
    expect(reliabilityNote(null, 3).label).toBe("Not enough data");
  });
});

describe("distractor analysis", () => {
  it("marks the key, working wrong options, unused ones and ones more attractive than the key", () => {
    const r = distractorRows([2, 30, 1, 17], 1);
    expect(r.map((x) => x.status)).toEqual(["unused", "key", "unused", "working"]);
    expect(distractorRows([30, 10, 5, 5], 1)[0]!.status).toBe("too-attractive");
    expect(distractorRows([30, 10, 5, 5], 1).find((x) => x.correct)!.pct).toBe(20);
  });
  it("does not judge a question with fewer than 10 answers", () => {
    expect(distractorRows([0, 3, 1, 0], 1).map((x) => x.status)).toEqual(["working", "key", "working", "working"]);
  });
});

describe("normalised learning gain", () => {
  it("is the share of the possible improvement achieved", () => {
    expect(normalisedGain(40, 70)).toBe(0.5);
    expect(normalisedGain(80, 90)).toBe(0.5);
    expect(normalisedGain(50, 40)).toBe(-0.2);
    expect(normalisedGain(100, 100)).toBeNull();
    expect(gainWords(0.8)).toBe("high gain");
    expect(gainWords(0.1)).toBe("low gain");
    expect(gainWords(-0.2)).toBe("went down");
  });
  it("needs two finished practice sets, first against latest", () => {
    const s = (score: number | null, at: string, submitted = true) => ({ score, total: 10, submitted, at });
    expect(practiceProgress([s(4, "2026-01-01")])).toBeNull();
    expect(practiceProgress([s(8, "2026-03-01"), s(4, "2026-01-01"), s(null, "2026-02-01", false)])).toEqual({ first: 40, latest: 80, gain: 0.67, sets: 2 });
  });
});
