import { describe, expect, it } from "vitest";
import {
  checkItem,
  checkMarks,
  generateTask,
  markingAnswersBlock,
  markingQuestionBlock,
  parseList,
  stemHash,
  ANSWER_CAP,
} from "../../supabase/functions/assignment-ai/index";
import { mergeProposals, toAssignmentQuestions } from "../../src/lib/assignment-ai";

const ctx = () => ({ cos: new Map([["CO1", 3], ["CO2", 6]]), allowedCos: null, maxLevel: 6, seen: new Set<string>() });
const good = { q: "Derive the transfer function of a first-order RC low-pass filter.", co: "co2", bl: 4, v: "derive", m: 8, a: "Apply KVL, take the Laplace transform and divide: H(s)=1/(1+sRC)." };

describe("assignment-ai: checks on generated questions", () => {
  it("accepts a good question and cleans it", () => {
    const r = checkItem(good, ctx());
    expect("item" in r && r.item).toMatchObject({ co: "CO2", bl: 4, m: 8, v: "derive" });
  });
  it("refuses a level above the CO's maximum (AF-3)", () => {
    expect(checkItem({ ...good, co: "CO1" }, ctx())).toMatchObject({ reason: expect.stringMatching(/allows level 3/) });
  });
  it("needs a model answer at level 4 to 6 (AS-8) but not below", () => {
    expect(checkItem({ ...good, a: "" }, ctx())).toMatchObject({ reason: expect.stringMatching(/model answer/) });
    expect("item" in checkItem({ ...good, bl: 2, v: "explain", a: "" }, ctx())).toBe(true);
  });
  it("refuses unknown COs, bad marks, short stems, and a level above the asked maximum", () => {
    expect("reason" in checkItem({ ...good, co: "CO9" }, ctx())).toBe(true);
    expect("reason" in checkItem({ ...good, m: 0 }, ctx())).toBe(true);
    expect("reason" in checkItem({ ...good, m: 99 }, ctx())).toBe(true);
    expect("reason" in checkItem({ ...good, q: "Short" }, ctx())).toBe(true);
    expect("reason" in checkItem(good, { ...ctx(), maxLevel: 3 })).toBe(true);
  });
  it("flags duplicates as not repairable, and a verb outside the level's bank as a warning", () => {
    const c = ctx();
    c.seen.add(stemHash(good.q));
    expect(checkItem(good, c)).toMatchObject({ repairable: false });
    const r = checkItem({ ...good, v: "ponder" }, ctx());
    expect("item" in r && r.item.vw).toBe(true);
  });
  it("reads a JSON list from fenced or wrapped replies", () => {
    expect(parseList('```json\n[{"q":"x"}]\n```')).toHaveLength(1);
    expect(parseList('{"items":[{"q":"a"},{"q":"b"}]}')).toHaveLength(2);
    expect(() => parseList("sorry")).toThrow();
  });
  it("states the task with the CO, level, marks and what to avoid", () => {
    const t = generateTask({ count: 3, coCodes: ["CO2"], maxLevel: 4, marksEach: 6, avoid: ["Derive the transfer"] });
    expect(t).toMatch(/3 questions, levels 1 to 4/);
    expect(t).toMatch(/CO2/);
    expect(t).toMatch(/about 6 each/);
    expect(t).toMatch(/Derive the transfer/);
  });
});

describe("assignment-ai: marking", () => {
  it("keeps the fixed question block apart from the answers and never sends names", () => {
    const q = markingQuestionBlock({ prompt: "Define SNR.", modelAnswer: "Ratio of signal power to noise power.", marks: 4 });
    expect(q).toMatch(/4 marks/);
    const a = markingAnswersBlock([{ i: 0, text: "x".repeat(ANSWER_CAP + 500) }, { i: 1, text: "" }]);
    expect(a).toMatch(/#1: \(empty\)/);
    expect(a.length).toBeLessThan(ANSWER_CAP + 100);
  });
  it("clamps marks to 0..total in half marks, ignores strangers and repeats, and reports the missing", () => {
    const r = checkMarks(
      [{ i: 0, m: 7.3, c: "Good" }, { i: 1, m: -2, c: "" }, { i: 1, m: 3, c: "dup" }, { i: 9, m: 2, c: "x" }, { i: 2, m: "bad" }],
      [0, 1, 2, 3],
      5
    );
    expect(r.ok).toEqual([{ i: 0, marks: 5, comment: "Good" }, { i: 1, marks: 0, comment: "" }]);
    expect(r.missing).toEqual([2, 3]);
  });
});

describe("assignment-ai: using the results in the app", () => {
  const cos = [{ id: "c1", courseId: "k", code: "CO1", statement: "s", bloomLevel: 3, targetLevel: 2 }, { id: "c2", courseId: "k", code: "CO2", statement: "s", bloomLevel: 6, targetLevel: 2 }] as never[];
  it("turns items into assignment questions and skips unknown COs", () => {
    let n = 0;
    const qs = toAssignmentQuestions([{ q: "Q one text", co: "co2", bl: 4, v: "derive", m: 8, a: "ans" }, { q: "Q two", co: "CO7", bl: 2, v: "explain", m: 3, a: "" }], cos, () => `id${++n}`);
    expect(qs).toEqual([{ id: "id1", prompt: "Q one text", coId: "c2", bloomLevel: 4, verb: "derive", marks: 8, modelAnswer: "ans" }]);
  });
  it("proposes marks without accepting them, and never replaces a mark the teacher accepted", () => {
    const subs = [{ id: "s0" }, { id: "s1" }, { id: "s2" }] as never[];
    const existing = [{ submissionId: "s1", marks: 2, comment: "mine", proposedBy: "teacher" as const, acceptedAt: "t" }];
    const { next, applied } = mergeProposals(existing, subs, [{ i: 0, marks: 4, comment: "ok" }, { i: 1, marks: 5, comment: "ai" }, { i: 2, marks: 1, comment: "weak" }, { i: 7, marks: 1, comment: "" }]);
    expect(applied).toBe(2);
    expect(next.find((e) => e.submissionId === "s1")).toMatchObject({ marks: 2, comment: "mine" });
    expect(next.filter((e) => e.proposedBy === "ai").every((e) => !e.acceptedAt)).toBe(true);
    expect(next).toHaveLength(3);
  });
});
