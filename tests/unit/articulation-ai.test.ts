import { beforeEach, describe, expect, it, vi } from "vitest";
import { ARTICULATION_PROMPT, buildArticulationPrompt, normaliseArticulation } from "../../supabase/functions/syllabus-structure/index";

const invoke = vi.fn();
vi.mock("../../src/lib/supabase", () => ({ getSupabaseClient: () => ({ functions: { invoke } }) }));

describe("articulation matrix AI", () => {
  it("builds one prompt with every CO (and its topics) and every PO and PSO", () => {
    const p = buildArticulationPrompt({
      cos: [{ code: "CO1", statement: "Explain sampling", topics: ["Nyquist", "Aliasing"] }, { code: "CO2", statement: "Design a filter" }],
      pos: [{ code: "PO1", statement: "Engineering knowledge" }, { code: "PSO1", statement: "Analog design" }],
    });
    expect(p).toMatch(/CO1: Explain sampling \(topics: Nyquist; Aliasing\)/);
    expect(p).toMatch(/CO2: Design a filter$/m);
    expect(p).toMatch(/PSO1: Analog design/);
    expect(ARTICULATION_PROMPT).toMatch(/PSO/);
  });

  it("keeps only known codes and strengths 1 to 3, at most 8 per CO, strongest first", () => {
    const pos = ["PO1", "PO2", "PO3", "PO4", "PO5", "PO6", "PO7", "PO8", "PO9", "PSO1"];
    const m = normaliseArticulation(
      {
        map: [
          { co: "co1", po: [{ p: "po1", w: 3 }, { p: "PO2", w: 9 }, { p: "PO3", w: 0 }, { p: "PO99", w: 2 }, { p: "PSO 1", w: 2 }, { p: "PO4", w: 1 }, { p: "PO5", w: 1 }, { p: "PO6", w: 2 }, { p: "PO7", w: 1 }, { p: "PO8", w: 1 }, { p: "PO9", w: 1 }] },
          { co: "CO9", po: [{ p: "PO1", w: 3 }] },
          { co: "CO2", po: "nonsense" },
        ],
      },
      ["CO1", "CO2"],
      pos,
    );
    expect(Object.keys(m)).toEqual(["CO1"]);
    expect(Object.keys(m.CO1!)).toHaveLength(8);
    expect(m.CO1!.PO1).toBe(3);
    expect(m.CO1!.PO2).toBe(3); // 9 is capped at 3
    expect(m.CO1!.PO3).toBeUndefined(); // 0 is not a link
    expect(m.CO1!.PO99).toBeUndefined();
    expect(m.CO1!["PSO1"]).toBe(2);
    expect(m.CO1!.PO9).toBeUndefined(); // the ninth link, a weak one, is the one dropped
    expect(normaliseArticulation("junk", ["CO1"], pos)).toEqual({});
  });

  describe("client", () => {
    beforeEach(() => invoke.mockReset());
    it("maps the returned codes back to ids in one call", async () => {
      invoke.mockResolvedValue({ data: { ok: true, map: { CO1: { PO1: 3, PSO1: 2 }, CO2: { PO2: 1 } } }, error: null });
      const { mapArticulationWithAI } = await import("../../src/lib/ai-syllabus");
      const r = await mapArticulationWithAI(
        [{ id: "c1", code: "CO1", statement: "a" }, { id: "c2", code: "CO2", statement: "b" }],
        [{ id: "p1", code: "PO1", statement: "x" }, { id: "p2", code: "PO2", statement: "y" }, { id: "s1", code: "PSO1", statement: "z" }]
      );
      expect(invoke).toHaveBeenCalledTimes(1);
      expect(invoke.mock.calls[0]![1].body.task).toBe("map-articulation");
      expect([...r.get("c1")!]).toEqual([["p1", 3], ["s1", 2]]);
      expect([...r.get("c2")!]).toEqual([["p2", 1]]);
    });
    it("says what to do when the function is an older version", async () => {
      invoke.mockResolvedValue({ data: { ok: false }, error: null });
      const { mapArticulationWithAI } = await import("../../src/lib/ai-syllabus");
      await expect(mapArticulationWithAI([{ id: "c1", code: "CO1", statement: "a" }], [{ id: "p1", code: "PO1", statement: "x" }])).rejects.toThrow(/deploy the latest/);
    });
  });
});
