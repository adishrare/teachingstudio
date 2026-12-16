import { describe, expect, it } from "vitest";
import { buildPrompt, levelBlock, normaliseQuestions, parseModelJson } from "../../supabase/functions/practice-gen/index";

const q = (over: Record<string, unknown> = {}) => ({ text: "What is flux?", options: ["a", "b", "c", "d"], correct: 1, explanation: "because", co: "CO1", bloom: 3, ...over });
describe("practice-gen function helpers", () => {
  it("builds a prompt from outcomes, topics and notes only", () => {
    const p = buildPrompt({ n: 5, cos: [{ code: "CO1", statement: "Apply Gauss law", bloom: 3 }], topics: ["Gauss law"], notes: ["Flux equals charge."] });
    expect(p).toContain("NUMBER OF QUESTIONS: 5");
    expect(p).toContain("CO1 (Bloom 3): Apply Gauss law");
    expect(p).toContain("TOPICS TAUGHT");
    expect(p).not.toMatch(/roll|email|name/i);
  });
  it("keeps only well-formed, distinct questions up to the number asked", () => {
    const out = normaliseQuestions({ questions: [q(), q(), q({ text: "Two", options: ["a", "a", "c", "d"] }), q({ text: "Three", correct: 4 }), q({ text: "Four", options: ["a", "b", "c"] }), q({ text: "Five", co: "ZZ", bloom: 9 }), q({ text: "Six" })] }, ["CO1"], 2);
    expect(out.map((x) => x.text)).toEqual(["What is flux?", "Five"]);
    expect(out[1]).toMatchObject({ co: "CO1", bloom: 6 });
  });
  it("returns nothing for rubbish", () => {
    expect(normaliseQuestions(null, ["CO1"], 3)).toEqual([]);
    expect(normaliseQuestions({ questions: "x" }, ["CO1"], 3)).toEqual([]);
  });
  it("reads JSON in fences", () => { expect(parseModelJson('```json\n{"questions":[]}\n```')).toEqual({ questions: [] }); });
  it("aims the questions at the student's level with the teacher's own examples, and sends nothing about the student", () => {
    const base = { n: 5, cos: [{ code: "CO1", statement: "Apply Gauss law", bloom: 3 }], topics: [], notes: [] };
    const p = buildPrompt({ ...base, level: { band: "easier", examples: ["Define electric flux.", "State Gauss law."] } });
    expect(p).toMatch(/DIFFICULTY/);
    expect(p).toMatch(/little easier/);
    expect(p).toMatch(/Define electric flux/);
    expect(buildPrompt(base)).not.toMatch(/DIFFICULTY/);
    expect(levelBlock({ band: "bogus" as never, examples: [] })).toBe("");
    expect(levelBlock({ band: "harder", examples: Array.from({ length: 9 }, (_, k) => `Q${k}`) }).match(/^- /gm)?.length).toBe(3);
  });
});
