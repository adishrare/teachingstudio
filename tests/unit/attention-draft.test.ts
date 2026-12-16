import { describe, expect, it } from "vitest";
import { buildPrompt, normaliseDraft, parseModelJson } from "../../supabase/functions/attention-draft/index";

describe("attention-draft function helpers", () => {
  const input = { category: "special" as const, combinedPercentile: 12.4, attendance: 58, subjects: [{ code: "EC501", name: "Electromagnetics", type: "theory", percentile: 8, attendance: 60, tests: 31, assignments: 50, weak: true }, { code: "EC502", name: "Signals", percentile: 40, weak: false }] };
  it("builds a prompt from numbers and course codes only", () => {
    const p = buildPrompt(input);
    expect(p).toContain("CASE TYPE: special");
    expect(p).toContain("EC501 Electromagnetics (theory): percentile 8");
    expect(p).toContain("WEAK");
    expect(p).not.toMatch(/roll|email|teacher/i);
  });
  it("keeps notes only for subjects of the case and bounds the text", () => {
    const d = normaliseDraft({ plan: "x".repeat(5000), notes: [{ code: "ec501", note: "Revise Maxwell" }, { code: "ZZ999", note: "invented" }, { code: "EC502", note: "" }], mentor: true, counselling: "yes" }, ["EC501", "EC502"]);
    expect(d.plan).toHaveLength(1500);
    expect(d.notes).toEqual([{ code: "ec501", note: "Revise Maxwell" }]);
    expect(d.mentor).toBe(true);
    expect(d.counselling).toBe(false);
  });
  it("reads JSON wrapped in prose or fences", () => {
    expect(parseModelJson('```json\n{"plan":"a"}\n```')).toEqual({ plan: "a" });
    expect(parseModelJson('Here you go: {"plan":"b"} ok')).toEqual({ plan: "b" });
    expect(() => parseModelJson("no json")).toThrow();
  });
});
