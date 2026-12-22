import { describe, expect, it } from "vitest";
import { keyLetter, paperTemplate, splitMcq, toTestQuestions } from "../../src/lib/online-test-ai";
import type { QpQuestion } from "../../src/lib/store";

describe("AI paper for an online test", () => {
  it("splits a stem and four options, on lines or in one line", () => {
    expect(splitMcq("What is $C$?\n(A) Henry\n(B) Farad\n(C) Ohm\n(D) Siemens")).toEqual({ stem: "What is $C$?", options: ["Henry", "Farad", "Ohm", "Siemens"] });
    expect(splitMcq("Unit of L? (A) H (B) F (C) Ω (D) S")?.options).toEqual(["H", "F", "Ω", "S"]);
    expect(splitMcq("No options here")).toBeNull();
    expect(splitMcq("Q (A) a (B) b (C) c")).toBeNull();
    expect(splitMcq("Q (B) a (A) b (C) c (D) d")).toBeNull();
  });
  it("reads the right option from the answer key", () => {
    expect(keyLetter("(B) Farad, because C=Q/V")).toBe(1);
    expect(keyLetter("D")).toBe(3);
    expect(keyLetter("The correct option is (C) Ohm")).toBe(2);
    expect(keyLetter("Because it is a unit")).toBe(-1);
  });
  it("makes one group per kind, with the marks the teacher chose", () => {
    const t = paperTemplate("c", { objective: 10, objectiveMarks: 1, descriptive: 4, descriptiveMarks: 5 });
    expect(t.groups.map((g) => [g.kind, g.count, g.marksEach])).toEqual([["mcq", 10, 1], ["long", 4, 5]]);
    expect(t.fullMarks).toBe(30);
    expect(paperTemplate("c", { objective: 0, objectiveMarks: 1, descriptive: 3, descriptiveMarks: 2 }).groups.map((g) => g.kind)).toEqual(["short"]);
  });
  it("keeps tags, leaves out objective questions it cannot read, and counts them", () => {
    const qs = [
      { id: "1", groupId: "o", text: "Unit? (A) H (B) F (C) Ω (D) S", marks: 1, coId: "co1", bloomLevel: 2, verb: "state", answer: "(B) F" },
      { id: "2", groupId: "o", text: "Broken question", marks: 1, coId: "co1", bloomLevel: 2, verb: "state", answer: "(B)" },
      { id: "3", groupId: "d", text: "Derive $E=-\\nabla V$.", marks: 5, coId: "co2", bloomLevel: 4, verb: "derive", answer: "Steps" },
    ] as QpQuestion[];
    const r = toTestQuestions(qs, "o");
    expect(r.dropped).toBe(1);
    expect(r.questions.map((q) => [q.kind, q.co, q.bloom, q.marks, q.source])).toEqual([["objective", "co1", 2, 1, "ai"], ["descriptive", "co2", 4, 5, "ai"]]);
    expect(r.questions[0]).toMatchObject({ correct: 1, options: ["H", "F", "Ω", "S"] });
  });
});
