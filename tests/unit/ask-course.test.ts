import { describe, expect, it } from "vitest";
import { buildPrompt, normaliseAnswer, parseModelJson } from "../../supabase/functions/ask-course/index";

const chunks = [{ type: "note", title: "Gauss law", text: "Flux equals charge over epsilon." }, { type: "forum", title: "Teacher answer: skin depth", text: "Distance of 1/e." }];
describe("ask-course function helpers", () => {
  it("numbers the sources and lists open work, with no student data", () => {
    const p = buildPrompt("What is Gauss law?", chunks, ["Assignment 2"]);
    expect(p).toContain("[1] (note: Gauss law)");
    expect(p).toContain("[2] (forum: Teacher answer: skin depth)");
    expect(p).toContain("OPEN WORK (do not help with these): Assignment 2");
    expect(buildPrompt("q", [], [])).toContain("(none)");
  });
  it("keeps an answer only when it names real sources", () => {
    const a = normaliseAnswer({ covered: true, answer: "Flux over epsilon.", used: [1, 1, 9, "x"] }, chunks);
    expect(a).toEqual({ covered: true, answer: "Flux over epsilon.", sources: [{ n: 1, title: "Gauss law", type: "note" }] });
  });
  it("treats an answer without a valid source, or marked not covered, as not covered", () => {
    expect(normaliseAnswer({ covered: true, answer: "x", used: [7] }, chunks).covered).toBe(false);
    expect(normaliseAnswer({ covered: false, answer: "x", used: [1] }, chunks).covered).toBe(false);
    expect(normaliseAnswer(null, chunks).sources).toEqual([]);
  });
  it("reads JSON wrapped in fences or prose", () => {
    expect(parseModelJson('```json\n{"covered":true}\n```')).toEqual({ covered: true });
    expect(parseModelJson('ok {"a":1} done')).toEqual({ a: 1 });
    expect(() => parseModelJson("none")).toThrow();
  });
});
