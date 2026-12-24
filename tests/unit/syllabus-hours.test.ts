import { describe, expect, it } from "vitest";
import { fitModuleHours as client } from "../../src/lib/syllabus-hours";
import { fitModuleHours as server, normaliseStructure, SYSTEM_PROMPT } from "../../supabase/functions/syllabus-structure/index";

const t = (n: number, hours: number | null = null) => Array.from({ length: n }, (_, i) => ({ title: `Topic ${i + 1}`, hours }));
const sum = (x: { hours: number | null }[]) => x.reduce((a, b) => a + (b.hours ?? 0), 0);

describe("module hours are a budget", () => {
  it("combines 8 topics into 6 one-hour lectures (the Module I case)", () => {
    const out = server(6, t(8));
    expect(out).toHaveLength(6);
    expect(sum(out)).toBe(6);
    expect(out.every((x) => x.hours === 1)).toBe(true);
    expect(out.map((x) => x.title).join("; ").split("; ")).toHaveLength(8); // nothing dropped
    expect(out[0]!.title).toBe("Topic 1; Topic 2");
  });
  it("shares out hours when topics are fewer than hours", () => {
    const out = server(10, t(4));
    expect(out).toHaveLength(4);
    expect(sum(out)).toBe(10);
  });
  it("keeps topic hours that already add up, and re-fits ones that do not", () => {
    expect(server(4, t(2, 2))).toEqual(t(2, 2));
    const fixed = server(6, t(3, 3)); // 9 hours stated against 6
    expect(sum(fixed)).toBe(6);
  });
  it("leaves a module without hours alone", () => {
    expect(server(null, t(5))).toEqual(t(5));
  });
  it("client and server give the same answer", () => {
    for (const [h, n] of [[6, 8], [10, 4], [7, 7], [3, 11], [9, 2]] as const) expect(client(h, t(n))).toEqual(server(h, t(n)));
  });
  it("normaliseStructure fits each module and keeps references", () => {
    const s = normaliseStructure({
      modules: [{ label: "Module I", title: "", hours: 6, topics: Array.from({ length: 8 }, (_, i) => ({ title: `Concept ${i + 1}`, hours: 1 })) }],
      references: [
        { kind: "text", citation: "D. J. Griffiths, Introduction to Electrodynamics, 4th ed., Pearson, 2013" },
        { kind: "link", citation: "https://nptel.ac.in/courses/108106073" },
        { kind: "bogus", citation: "W. Hayt, Engineering Electromagnetics, McGraw Hill" },
        { kind: "text", citation: "x" },
      ],
    });
    expect(sum(s.modules[0]!.topics)).toBe(6);
    expect(s.references.map((r) => r.kind)).toEqual(["text", "link", "reference"]);
  });
  it("the prompt states the budget rule and the references rule", () => {
    expect(SYSTEM_PROMPT).toContain("LECTURE HOURS ARE A BUDGET");
    expect(SYSTEM_PROMPT).toContain("References:");
  });
});
