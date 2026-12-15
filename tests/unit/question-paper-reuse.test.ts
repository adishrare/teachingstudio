import { describe, expect, it } from "vitest";
import { avoidFromPapers, dropRepeats, newGroup, paperToTest } from "../../src/lib/question-paper";
import type { QpQuestion, QuestionPaper } from "../../src/lib/store";

const q = (id: string, groupId: string, text: string, marks = 5, bl = 2): QpQuestion => ({ id, groupId, text, marks, coId: "co1", bloomLevel: bl as 2, verb: "explain", answer: "" });
const paper = (id: string, at: string, qs: QpQuestion[], groups = [newGroup({ id: "g1", count: 2, attempt: 2, marksEach: 5 })]): QuestionPaper => ({
  id, courseId: "c", name: id, scope: "whole", topicIds: [], questions: qs, createdAt: at,
  template: { id: "t", courseId: "c", name: "t", headerLines: [], durationText: "", fullMarks: 10, instructions: [], groups, createdAt: at },
});

describe("not repeating earlier papers (QP-3)", () => {
  const old = paper("old", "2026-01-01", [q("a", "g1", "Explain the working of a PN junction diode under forward bias.")]);
  const newer = paper("newer", "2026-06-01", [q("b", "g1", "Derive the expression for the depletion width of an abrupt junction.")]);
  it("lists the opening words of the last n papers, newest first", () => {
    expect(avoidFromPapers([old, newer], 1)).toEqual(["Derive the expression for the depletion width of an abrupt junction.".slice(0, 60)]);
    expect(avoidFromPapers([old, newer], 2)).toHaveLength(2);
    expect(avoidFromPapers([old, newer], 0)).toEqual([]);
    expect(avoidFromPapers([old, newer], 2, "newer")).toHaveLength(1);
  });
  it("drops a new question that opens like an old one", () => {
    const fresh = [q("x", "g1", "Explain the working of a PN junction diode under forward bias, with a sketch."), q("y", "g1", "State Kirchhoff's current law with an example.")];
    const r = dropRepeats(fresh, [old, newer], 2);
    expect(r.questions.map((x) => x.id)).toEqual(["y"]);
    expect(r.dropped).toBe(1);
    expect(dropRepeats(fresh, [old], 0).dropped).toBe(0);
  });
});

describe("a paper as a tagged test (QP-6)", () => {
  it("one item per question, full marks add up", () => {
    const p = paper("p", "2026-01-01", [q("a", "g1", "One question text here"), q("b", "g1", "Two question text here", 5, 3)]);
    const t = paperToTest(p, "t1", "2026-12-16");
    expect(t.tagged).toBe(true);
    expect(t.items.map((i) => i.label)).toEqual(["Q1", "Q2"]);
    expect(t.fullMarks).toBe(10);
    expect(t.items[1]!.bloomLevel).toBe(3);
  });
  it("internal choice: one item for each answer a student gives", () => {
    const g = newGroup({ id: "g2", title: "Group C", count: 5, attempt: 3, marksEach: 10 });
    const p = paper("p", "2026-01-01", Array.from({ length: 5 }, (_, i) => q(`q${i}`, "g2", `Question number ${i} text`, 10)), [g]);
    const t = paperToTest(p, "t2", "2026-12-16");
    expect(t.items).toHaveLength(3);
    expect(t.fullMarks).toBe(30);
  });
});
