import { describe, expect, it } from "vitest";
import { buildPrompt, normaliseDraft, parseModelJson } from "../../supabase/functions/gap-draft/index";

describe("gap-draft function helpers", () => {
  it("builds a prompt from programme-level evidence only", () => {
    const p = buildPrompt({ source: "attainment", outcomes: [{ code: "PO2", statement: "Problem analysis" }], attainment: { combined: 1.51, direct: 1.3, courses: 2 }, target: 2, surveys: { exit: { mean: 3, n: 12 } }, feedback: { forum: "Board of Studies", points: "Add embedded systems" }, gapType: "delivery" });
    expect(p).toContain("PO2: Problem analysis");
    expect(p).toContain("combined 1.51");
    expect(p).toContain("target 2");
    expect(p).toContain("exit 3 from 12 ratings");
    expect(p).toContain("Board of Studies");
    expect(p).toContain("CLASSED IT AS: delivery");
  });
  it("keeps a bounded, safe draft whatever the model returns", () => {
    const d = normaliseDraft({ statement: "  PO2 is below   target. ", type: "nonsense", actions: [{ kind: "workshop", description: "Hold a workshop" }, { kind: "teleport", description: "Other idea" }, { kind: "mooc", description: "" }, ...Array(10).fill({ kind: "lab", description: "Lab" })] }, "curricular");
    expect(d.statement).toBe("PO2 is below target.");
    expect(d.type).toBe("curricular");
    expect(d.actions.map((a) => a.kind)).toEqual(["workshop", "other", "lab", "lab", "lab"]);
    expect(normaliseDraft(null).actions).toEqual([]);
  });
  it("reads JSON the model wrapped in a code fence", () => {
    expect(parseModelJson('```json\n{"statement":"x"}\n```')).toEqual({ statement: "x" });
    expect(() => parseModelJson("no json here")).toThrow();
  });
});
