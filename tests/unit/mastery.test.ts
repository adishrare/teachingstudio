import { describe, expect, it } from "vitest";
import { bankItems, percent, type MasteryQuestionRow } from "../../src/lib/mastery";

const row = (slot: number, variant = 0): MasteryQuestionRow => ({ id: `q${slot}.${variant}`, slot, variant, text: `Q${slot}`, options: ["a", "b", "c", "d"], correctIndex: 1, explanation: "e", bloom: 9 });
const set = { id: "S1", topicIds: ["t1"] };

describe("mastery question bank", () => {
  it("copies each question once, as approved AI questions tied to the set", () => {
    let n = 0;
    const items = bankItems([row(1), row(2)], set, "c1", "co1", [], () => `id${++n}`);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ courseId: "c1", topicId: "t1", coId: "co1", status: "approved", createdBy: "ai", sourceRef: "mastery:S1:1.0", bloomLevel: 6 });
    const again = bankItems([row(1), row(2), row(3)], set, "c1", "co1", items, () => `id${++n}`);
    expect(again.map((x) => x.sourceRef)).toEqual(["mastery:S1:3.0"]);
  });
  it("adds nothing when the course has no outcome to attach them to", () => {
    expect(bankItems([row(1)], set, "c1", undefined, [], () => "x")).toEqual([]);
  });
  it("percent", () => {
    expect(percent(16, 20)).toBe(80);
    expect(percent(0, 0)).toBe(0);
  });
});
