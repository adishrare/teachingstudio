import { describe, expect, it } from "vitest";
import { CO_MAP_PROMPT, buildCoMapPrompt, normaliseCoMap } from "../../supabase/functions/syllabus-structure/index";

describe("AI mapping of COs to topics (3.10.3)", () => {
  it("sends the COs, numbered topics and the teacher's instruction", () => {
    const p = buildCoMapPrompt({
      topics: [{ title: "PN junction diode", module: "Module 1" }, { title: "Clipping and clamping" }],
      cos: [{ code: "CO1", statement: "Explain diode behaviour" }],
      instruction: "Module 1 is CO1",
    });
    expect(p).toBe("COURSE OUTCOMES\nCO1: Explain diode behaviour\n\nTOPICS\n1. [Module 1] PN junction diode\n2. Clipping and clamping\n\nTEACHER'S INSTRUCTION\nModule 1 is CO1");
  });
  it("keeps only real topics and known CO codes", () => {
    const m = normaliseCoMap(
      { map: [{ t: 1, co: ["co1", "CO 2"] }, { t: 2, co: "CO9" }, { t: 7, co: ["CO1"] }, { t: 3, co: ["CO1", "CO2", "CO3", "CO4", "CO1"] }] },
      3,
      ["CO1", "CO2", "CO3", "CO4"]
    );
    expect(m).toEqual({ 0: ["CO1", "CO2"], 2: ["CO1", "CO2", "CO3", "CO4"] });
    expect(normaliseCoMap("nonsense", 3, ["CO1"])).toEqual({});
  });
  it("keeps every CO a topic clearly serves, strongest first, and drops slight links", () => {
    const m = normaliseCoMap(
      {
        map: [
          { t: 1, co: [{ c: "CO2", w: 2 }, { c: "CO1", w: 3 }, { c: "CO4", w: 1 }] },
          { t: 2, co: [{ c: "CO3", w: 1 }, { c: "CO2", w: 1 }] },
          { t: 3, co: [{ c: "CO1", w: 2 }, { c: "CO1", w: 3 }, { c: "CO5", w: 3 }] },
        ],
      },
      3,
      ["CO1", "CO2", "CO3", "CO4"]
    );
    expect(m).toEqual({ 0: ["CO1", "CO2"], 1: ["CO3"], 2: ["CO1"] });
  });
  it("asks the AI to check every CO and not to stop at one", () => {
    expect(CO_MAP_PROMPT).toMatch(/check EVERY CO/);
    expect(CO_MAP_PROMPT).toMatch(/two or more COs/);
  });
});
