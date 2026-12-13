import { describe, expect, it } from "vitest";
import { pickReusedQuestions, reusablePool } from "../../src/lib/continuous-assessment";
import type { CASession, QuestionItem } from "../../src/lib/store";

const q = (id: string, text: string, status: QuestionItem["status"] = "approved"): QuestionItem => ({
  id, courseId: "c", coId: "co", text, options: ["a", "b", "c", "d"], correctIndex: 1, explanation: "", bloomLevel: 3,
  verb: "apply", marks: 1, timeSec: 30, status, createdBy: "teacher",
});
const sess = (id: string, ids: string[]) => ({ id, questionIds: ids }) as CASession;

describe("reusing earlier assessment questions", () => {
  const qs = [q("1", "What is KVL?"), q("2", "what is  kvl?"), q("3", "State KCL"), q("4", "Old one", "retired"), q("5", "Define Q")];
  it("pools distinct, non-retired questions across assessments", () => {
    const pool = reusablePool([sess("a", ["1", "3", "4"]), sess("b", ["2", "5"])], qs);
    expect(pool.map((x) => x.id)).toEqual(["1", "3", "5"]);
  });
  it("picks the requested number as fresh copies, leaving the originals alone", () => {
    let n = 0;
    const pool = reusablePool([sess("a", ["1", "3", "5"])], qs);
    const got = pickReusedQuestions(pool, 2, () => `new${++n}`, () => 0.3);
    expect(got).toHaveLength(2);
    expect(got.every((x) => x.id.startsWith("new"))).toBe(true);
    got[0]!.options[0] = "changed";
    expect(qs[0]!.options[0]).toBe("a");
    expect(new Set(got.map((x) => x.text)).size).toBe(2);
  });
  it("never returns more than the pool holds and shuffles the order", () => {
    const pool = reusablePool([sess("a", ["1", "3", "5"])], qs);
    expect(pickReusedQuestions(pool, 10, () => "x")).toHaveLength(3);
    const orders = new Set<string>();
    for (let i = 0; i < 40; i++) orders.add(pickReusedQuestions(pool, 3, () => "x").map((z) => z.text).join("|"));
    expect(orders.size).toBeGreaterThan(1);
  });
});
