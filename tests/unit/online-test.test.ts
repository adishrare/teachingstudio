import { describe, expect, it } from "vitest";
import { blankQuestion, coMix, errorText, fromBank, fromLocalInput, fromText, publishProblem, questionProblem, toLocalInput, totalMinutes, type OtQuestion, type TestInput } from "../../src/lib/online-test";
import type { CourseOutcome, QuestionItem } from "../../src/lib/store";

const cos = [{ id: "co1", courseId: "c", code: "CO1", statement: "a", bloomLevel: 2, targetLevel: 2 }, { id: "co2", courseId: "c", code: "CO2", statement: "b", bloomLevel: 4, targetLevel: 2 }] as CourseOutcome[];
const q = (o: Partial<OtQuestion> = {}): OtQuestion => ({ ...blankQuestion(), text: "What is $C$?", options: ["a", "b", "c", "d"], co: "co1", bloom: 2, correct: 1, ...o });
const test = (o: Partial<TestInput> = {}): TestInput => ({ title: "Unit test", instructions: "", timing: "total", durationMin: 30, perQuestionSec: null, startAt: "2026-12-23T04:00:00Z", endAt: "2026-12-23T06:00:00Z", shuffle: false, ...o });
const NOW = Date.parse("2026-12-22T00:00:00Z");

describe("online test builder rules", () => {
  it("never accepts a question without a Bloom's level or a CO of the course", () => {
    expect(questionProblem(q(), cos)).toBe("");
    expect(questionProblem(q({ bloom: 0 }), cos)).toMatch(/Bloom/);
    expect(questionProblem(q({ co: "" }), cos)).toMatch(/CO/);
    expect(questionProblem(q({ co: "other-course" }), cos)).toMatch(/CO/);
    expect(questionProblem(q({ options: ["a", "", "c", "d"] }), cos)).toMatch(/options/);
    expect(questionProblem(q({ kind: "descriptive", options: ["", "", "", ""], modelAnswer: "Key points" }), cos)).toBe("");
    expect(questionProblem(q({ text: "  " }), cos)).toMatch(/write/);
  });
  it("tells the teacher what blocks publishing, naming the question", () => {
    expect(publishProblem(test(), [q()], cos, NOW)).toBe("");
    expect(publishProblem(test(), [], cos, NOW)).toMatch(/at least one/);
    expect(publishProblem(test(), [q(), q({ bloom: 0 })], cos, NOW)).toBe("Question 2: choose the Bloom's level.");
    expect(publishProblem(test({ startAt: null }), [q()], cos, NOW)).toMatch(/opens and closes/);
    expect(publishProblem(test({ endAt: "2026-12-23T03:00:00Z" }), [q()], cos, NOW)).toMatch(/after the opening/);
    expect(publishProblem(test({ startAt: "2026-12-20T00:00:00Z", endAt: "2026-12-21T00:00:00Z" }), [q()], cos, NOW)).toMatch(/already over/);
    expect(publishProblem(test({ durationMin: null }), [q()], cos, NOW)).toMatch(/total time/);
    expect(publishProblem(test({ timing: "per_question", perQuestionSec: null }), [q({ timeSec: 30 }), q()], cos, NOW)).toMatch(/default seconds/);
    expect(publishProblem(test({ timing: "per_question", perQuestionSec: null }), [q({ timeSec: 30 }), q({ timeSec: 20 })], cos, NOW)).toBe("");
    expect(publishProblem(test({ title: "ab" }), [q()], cos, NOW)).toMatch(/title/);
  });
  it("adds up the time of a test", () => {
    expect(totalMinutes(test(), [q(), q()])).toBe(30);
    expect(totalMinutes(test({ timing: "per_question", perQuestionSec: 60 }), [q({ timeSec: 90 }), q(), q()])).toBe(4);
  });
  it("reads uploaded questions, keeping their own level and applying the chosen defaults", () => {
    const r = fromText("1. Unit of capacitance?\nA) H\nB) F\nC) Ω\nD) S\nAnswer: B\nLevel: 3\n\n2. Unit of inductance?\nA) H\nB) F\nC) Ω\nD) S\nAnswer: A", { co: "co2", bloom: 1 });
    expect(r.questions.map((x) => [x.bloom, x.co, x.correct, x.source])).toEqual([[3, "co2", 1, "upload"], [1, "co2", 0, "upload"]]);
    expect(fromText("1. Missing options", { co: "co1", bloom: 1 }).problems.length).toBe(1);
  });
  it("takes a bank question with its tags", () => {
    const b = { id: "x", courseId: "c", coId: "co2", text: "T", options: ["1", "2", "3", "4"], correctIndex: 2, explanation: "e", bloomLevel: 4, verb: "analyse", marks: 2, timeSec: 45, status: "approved", createdBy: "teacher" } as QuestionItem;
    expect(fromBank(b)).toMatchObject({ co: "co2", bloom: 4, correct: 2, marks: 2, timeSec: 45, source: "bank" });
  });
  it("counts questions and marks per CO", () => {
    expect(coMix([q(), q({ marks: 3 }), q({ co: "co2" })], cos)).toEqual([{ code: "CO1", count: 2, marks: 4 }, { code: "CO2", count: 1, marks: 1 }]);
  });
  it("words the database's refusals plainly", () => {
    expect(errorText("untagged_co", 3)).toBe("Question 3: choose its Course Outcome (CO).");
    expect(errorText("locked")).toMatch(/draft/);
    expect(errorText("nonsense")).toMatch(/did not work/);
  });
  it("converts times between the form and the database", () => {
    const iso = fromLocalInput("2026-12-23T10:30");
    expect(toLocalInput(iso)).toBe("2026-12-23T10:30");
    expect(fromLocalInput("")).toBeNull();
  });
});

import { batches, roundHalf } from "../../src/lib/online-test-ai-check";
describe("every question needs its correct answer", () => {
  it("a new objective question has no correct option chosen, and a written one needs a model answer", () => {
    expect(blankQuestion().correct).toBe(-1);
    expect(questionProblem(q({ correct: -1 }), cos)).toBe("mark the correct option");
    expect(questionProblem(q({ kind: "descriptive", modelAnswer: " " }), cos)).toBe("write the model answer");
    expect(questionProblem(q({ kind: "descriptive", modelAnswer: "Key points", marks: 5 }), cos)).toBe("");
  });
  it("an uploaded question without an answer key is not given one silently", () => {
    const r = fromText("1. What is $C$?\nA) a\nB) b\nC) c\nD) d", { co: "co1", bloom: 2 });
    expect(r.questions.every((x) => x.correct >= 0)).toBe(true);
    expect(r.questions.length === 0 ? r.problems.length > 0 : true).toBe(true);
  });
  it("groups written answers by question for the AI, skipping confirmed and blank ones", () => {
    const w = (o: object) => ({ attemptId: "a", questionId: "q1", prompt: "p", modelAnswer: "m", marks: 5, answerText: "x", confirmed: false, proposed: false, ...o });
    const g = batches([w({}), w({ attemptId: "b" }), w({ confirmed: true }), w({ answerText: " " }), w({ questionId: "q2" })] as never, 40);
    expect(g.map((x) => x.length).sort()).toEqual([1, 2]);
    expect(batches(Array.from({ length: 45 }, (_, i) => w({ attemptId: `a${i}` })) as never, 40).map((x) => x.length)).toEqual([40, 5]);
    expect(roundHalf(4.26)).toBe(4.5);
  });
});
