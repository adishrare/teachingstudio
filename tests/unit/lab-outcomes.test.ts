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

import { marksText } from "../../src/lib/course-file";
import { defaultSettings } from "../../src/lib/rubrics";
describe("marks of a course, by part", () => {
  const base = { id: "c", internalFullMarks: 40, externalFullMarks: 60 };
  it("says which part the marks are for", () => {
    expect(marksText({ ...base, courseType: "theory" })).toBe("Theory: internal 40, external 60");
    expect(marksText({ ...base, courseType: "sessional" })).toBe("Laboratory: internal 40, external 60");
    expect(marksText({ ...base, courseType: "integrated", labInternalFullMarks: 25, labExternalFullMarks: 25 })).toBe("Theory: internal 40, external 60; laboratory: internal 25, external 25");
  });
  it("gives an integrated course's lab its own marks, or the theory ones when blank", () => {
    const own = defaultSettings({ ...base, courseType: "integrated", labInternalFullMarks: 25, labExternalFullMarks: 25 } as never);
    expect(own.sectionFullMarks).toMatchObject({ "theory:internal": 40, "theory:external": 60, "lab:internal": 25, "lab:external": 25 });
    const blank = defaultSettings({ ...base, courseType: "integrated" } as never);
    expect(blank.sectionFullMarks).toMatchObject({ "lab:internal": 40, "lab:external": 60 });
  });
});
