import { describe, expect, it } from "vitest";
import { splitOutcomes } from "../../src/lib/co-clear";
import { buildPdfPrompt, isPdfBase64, MAX_PDF_BASE64 } from "../../supabase/functions/syllabus-structure/index";

const co = (id: string, code: string, kind?: "lab") => ({ id, courseId: "c", code, statement: "x", bloomLevel: 2, targetLevel: 2, ...(kind ? { kind } : {}) });
const state = (over: Record<string, unknown>) => ({ courseOutcomes: [co("t1", "CO1"), co("l1", "LCO1", "lab"), co("l2", "LCO2", "lab")], questions: [], tests: [], assignments: [], rubrics: [], questionPapers: [], topics: [], ...over }) as never;

describe("clearing the Course Outcomes of one syllabus", () => {
  it("clears only that syllabus's outcomes", () => {
    const r = splitOutcomes(state({}), "c", true);
    expect(r.clear.map((c) => c.code)).toEqual(["LCO1", "LCO2"]);
    expect(splitOutcomes(state({}), "c", false).clear.map((c) => c.code)).toEqual(["CO1"]);
  });
  it("keeps an outcome that a question, test or rubric uses", () => {
    const r = splitOutcomes(state({ questions: [{ courseId: "c", coId: "l1" }], tests: [{ courseId: "c", items: [{ coId: "l2" }] }] }), "c", true);
    expect(r.clear).toEqual([]);
    expect(r.kept.map((c) => c.code)).toEqual(["LCO1", "LCO2"]);
  });
  it("keeps a theory outcome that a laboratory experiment still points at", () => {
    const r = splitOutcomes(state({ topics: [{ courseId: "c", kind: "lab", coIds: ["t1"] }] }), "c", false);
    expect(r.kept.map((c) => c.code)).toEqual(["CO1"]);
  });
});

describe("PDF sent to the syllabus AI", () => {
  it("accepts only a real, small PDF in base64", () => {
    const ok = "JVBERi0xLjQK" + "A".repeat(200);
    expect(isPdfBase64(ok)).toBe(true);
    expect(isPdfBase64("hello" + "A".repeat(200))).toBe(false);
    expect(isPdfBase64("JVBER" + "A".repeat(MAX_PDF_BASE64))).toBe(false);
    expect(isPdfBase64("JVBER" + "!".repeat(200))).toBe(false);
    expect(isPdfBase64(undefined)).toBe(false);
  });
  it("asks for the course in the PDF, with the code as a hint", () => {
    expect(buildPdfPrompt("ECE2101", "Analog Circuit")).toContain("ECE2101");
    expect(buildPdfPrompt()).toContain("attached PDF");
  });
});
