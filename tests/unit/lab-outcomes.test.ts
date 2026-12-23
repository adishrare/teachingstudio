import { describe, expect, it } from "vitest";
import { outcomesOfKind, type CourseOutcome } from "../../src/lib/store";
import { courseOutcomes } from "../../src/lib/sync/mappers";

const co = (id: string, courseId: string, code: string, kind?: "lab"): CourseOutcome => ({ id, courseId, code, statement: "x", bloomLevel: 2, targetLevel: 2, ...(kind ? { kind } : {}) });
describe("theory and laboratory Course Outcomes", () => {
  const all = [co("1", "a", "CO1"), co("2", "a", "CO2"), co("3", "a", "LCO1", "lab"), co("4", "b", "CO1")];
  it("lists each syllabus's own outcomes", () => {
    expect(outcomesOfKind(all, "a", false).map((c) => c.code)).toEqual(["CO1", "CO2"]);
    expect(outcomesOfKind(all, "a", true).map((c) => c.code)).toEqual(["LCO1"]);
    expect(outcomesOfKind(all, "b", true)).toEqual([]); // a lab with no syllabus yet shows none
  });
  it("saves the kind only for lab outcomes, and reads it back", () => {
    expect(courseOutcomes.toRow(co("1", "a", "CO1"), { userId: "u" } as never)).not.toHaveProperty("kind");
    expect(courseOutcomes.toRow(co("3", "a", "LCO1", "lab"), { userId: "u" } as never)).toMatchObject({ kind: "lab" });
    expect(courseOutcomes.fromRow({ id: "3", course_id: "a", code: "LCO1", statement: "x", bloom_level: 2, target_level: 2, kind: "lab" }).kind).toBe("lab");
    expect(courseOutcomes.fromRow({ id: "1", course_id: "a", code: "CO1", statement: "x", bloom_level: 2, target_level: 2, kind: "theory" }).kind).toBeUndefined();
  });
});
