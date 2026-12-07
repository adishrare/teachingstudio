import { describe, expect, it } from "vitest";
import { isGarbledText, parseSyllabusText } from "../../src/lib/syllabus-parser";

describe("syllabus text checks (3.10)", () => {
  it("accepts ordinary syllabus text", () => {
    expect(isGarbledText("Module 1: Discrete-Time Signals (8 hours)\nSampling theorem; Z-transform & ROC")).toBe(false);
  });
  it("flags text made of missing-glyph boxes or private-use characters", () => {
    expect(isGarbledText("▯▯▯▯ ▯▯▯ ▯▯▯▯▯▯ ▯▯ &amp; ▯▯▯▯")).toBe(true);
    expect(isGarbledText("  Module")).toBe(true);
    expect(isGarbledText("   ")).toBe(true);
  });
  it("parses modules, hours, topics and COs", () => {
    const r = parseSyllabusText(
      "Module 1: Discrete-Time Signals (8 hours)\nSampling theorem; Z-transform and ROC\nCO1: Apply the Z-transform to analyse systems."
    );
    expect(r.topics.map((t) => t.title)).toEqual(["Sampling theorem", "Z-transform and ROC"]);
    expect(r.topics[0]!.lectureHours).toBe(8);
    expect(r.courseOutcomes[0]).toMatchObject({ code: "CO1", proposedBloomLevel: 3 });
  });
});
