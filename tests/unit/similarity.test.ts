import { describe, expect, it } from "vitest";
import { checkCopying, groupFlags, highlightAnswer, sharedPassages, tokens } from "../../src/lib/similarity";

const base = "The transfer function of a first order low pass filter is obtained by applying Kirchhoff voltage law to the series resistor and capacitor loop then taking the Laplace transform of every term and dividing the output by the input to get one over one plus s R C";
const reworded = "To find the response of an RC network one writes the node equations, uses the Laplace domain, and solves for the ratio which gives a pole at minus one over R C with a gain of unity at DC for the circuit shown";

describe("copying check", () => {
  it("reads words only, ignoring case, punctuation and LaTeX commands", () => {
    expect(tokens("The \\frac{1}{RC}, Filter!")).toEqual(["the", "1", "rc", "filter"]);
  });
  it("flags identical and lightly edited answers, not independent ones", () => {
    const edited = base.replace("first order", "1st order").replace("every term", "each term");
    const flags = checkCopying([
      { studentId: "a", text: base },
      { studentId: "b", text: edited },
      { studentId: "c", text: reworded },
    ]);
    expect(flags).toHaveLength(1);
    expect([flags[0]!.a, flags[0]!.b].sort()).toEqual(["a", "b"]);
    expect(flags[0]!.score).toBeGreaterThanOrEqual(60);
    expect(flags[0]!.passages[0]!.words).toBeGreaterThanOrEqual(6);
  });
  it("does not compare short answers, and ignores wording taken from the question or model answer", () => {
    expect(checkCopying([{ studentId: "a", text: "Ohm's law" }, { studentId: "b", text: "Ohm's law" }])).toEqual([]);
    const quoted = [{ studentId: "a", text: base }, { studentId: "b", text: base }];
    expect(checkCopying(quoted, { ignore: [base] })).toEqual([]);
  });
  it("respects the threshold and sorts the most similar first", () => {
    const half = base.split(" ").slice(0, 28).join(" ") + " " + reworded;
    const rows = [{ studentId: "a", text: base }, { studentId: "b", text: base }, { studentId: "c", text: half }];
    const all = checkCopying(rows, { threshold: 10 });
    expect(all[0]!.score).toBe(100);
    expect(all.length).toBeGreaterThan(1);
    expect(checkCopying(rows, { threshold: 95 })).toHaveLength(1);
  });
  it("groups chains of matches", () => {
    expect(groupFlags([{ a: "1", b: "2", score: 90, passages: [] }, { a: "2", b: "3", score: 80, passages: [] }, { a: "8", b: "9", score: 70, passages: [] }]).map((g) => g.sort())).toEqual([["1", "2", "3"], ["8", "9"]]);
  });
  it("finds shared runs and marks them in the original text", () => {
    const a = tokens("one two three four five six seven eight nine");
    const b = tokens("zero one two three four five six seven nine");
    expect(sharedPassages(a, b, 6)).toEqual([{ start: 0, len: 7 }]);
    const parts = highlightAnswer("One two three, four five six seven! Eight nine.", [{ text: "one two three four five six seven", words: 7 }]);
    expect(parts.filter((p) => p.hit).map((p) => p.text).join("")).toBe("One two three, four five six seven!");
    expect(parts.map((p) => p.text).join("")).toBe("One two three, four five six seven! Eight nine.");
  });
});
