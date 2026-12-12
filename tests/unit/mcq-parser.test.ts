import { describe, expect, it } from "vitest";
import { parseQuestions, questionsToText } from "../../src/lib/mcq-parser";
import { mathHtml } from "../../src/lib/math-html";

describe("question parser", () => {
  it("reads the typed format with LaTeX, options on separate lines", () => {
    const r = parseQuestions(`1. What is the unit of capacitance $C$?
A) Henry
B) Farad
C) Ohm
D) Siemens
Answer: B
Explanation: $C = Q/V$ is in farads.
Level: 3

2) Find $\\int_0^1 x\\,dx$.
(A) 1
(B) 1/2
(C) 2
(D) 0
Ans: (b)`);
    expect(r.problems).toEqual([]);
    expect(r.questions).toHaveLength(2);
    expect(r.questions[0]).toMatchObject({ number: 1, correct: 1, bloom: 3, explanation: "$C = Q/V$ is in farads." });
    expect(r.questions[0]!.options).toEqual(["Henry", "Farad", "Ohm", "Siemens"]);
    expect(r.questions[1]).toMatchObject({ correct: 1, bloom: 2, text: "Find $\\int_0^1 x\\,dx$." });
  });

  it("reads options written on one line, and questions and options that run over several lines", () => {
    const r = parseQuestions(`Q1. A long question that
continues on the next line?
A. one  B. two  C. three  D. four
Correct answer: D

Q2. Short one here
a) first option that is
long and wraps
b) second
c) third
d) fourth
Key: A`);
    expect(r.problems).toEqual([]);
    expect(r.questions[0]).toMatchObject({ text: "A long question that continues on the next line?", correct: 3 });
    expect(r.questions[0]!.options).toEqual(["one", "two", "three", "four"]);
    expect(r.questions[1]!.options[0]).toBe("first option that is long and wraps");
  });

  it("does not take a numbered option text or a number inside a question for a new question", () => {
    const r = parseQuestions(`1. How many poles does $H(s)=1/(s+1)$ have?
A) 0
B) 1
C) 2
D) 3
Answer: B
2. Which value is largest?
A) 1.5
B) 2.5
C) 3.5
D) 4.5
Answer: D`);
    expect(r.problems).toEqual([]);
    expect(r.questions.map((q) => q.number)).toEqual([1, 2]);
    expect(r.questions[1]!.options).toEqual(["1.5", "2.5", "3.5", "4.5"]);
  });

  it("names every question it cannot use", () => {
    const r = parseQuestions(`1. Missing the answer line here
A) a
B) b
C) c
D) d

2. Only three options in this one
A) a
B) b
C) c
Answer: A

3. This one is fine
A) a
B) b
C) c
D) d
Answer: C`);
    expect(r.questions.map((q) => q.number)).toEqual([3]);
    expect(r.problems).toHaveLength(2);
    expect(r.problems[0]).toMatch(/Question 1.*no answer/);
    expect(r.problems[1]).toMatch(/Question 2.*four options/);
    expect(parseQuestions("just some words").problems[0]).toMatch(/No numbered questions/);
  });

  it("round-trips through the typed format", () => {
    const first = parseQuestions("1. What is $2+2$?\nA) 3\nB) 4\nC) 5\nD) 6\nAnswer: B\nExplanation: Add.\nLevel: 1").questions;
    const again = parseQuestions(questionsToText(first)).questions;
    expect(again).toEqual(first.map((q, i) => ({ ...q, number: i + 1 })));
  });
});

describe("math text", () => {
  it("typesets math, escapes everything else", () => {
    const html = mathHtml("Is $x<y$ true? <b>no</b>");
    expect(html).toContain("katex");
    expect(html).toContain("&lt;b&gt;no&lt;/b&gt;");
    expect(html).not.toContain("<b>");
  });
});
