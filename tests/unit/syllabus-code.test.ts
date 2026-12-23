import { describe, expect, it } from "vitest";
import { codeToSend, codesInText } from "../../src/lib/ai-syllabus";

const LAB = "Course Outcomes:\nECE2151.1. Study and compare frequency responses of amplifiers.\nECE2151.2. Design different timer circuits with 555 IC.";
describe("course code sent to the syllabus AI", () => {
  it("finds codes however they are spaced", () => {
    expect(codesInText("ECE 2151 and ECE-2101L and HU301")).toEqual(["ECE2151", "ECE2101L", "HU301"]);
  });
  it("sends the course code when the text contains it", () => {
    expect(codeToSend("Paper ECE 2101 Analog", "ECE2101")).toEqual({ code: "ECE2101", other: [] });
  });
  it("sends no code when the text belongs to another paper, and says which", () => {
    expect(codeToSend(LAB, "ECE2101")).toEqual({ code: undefined, other: ["ECE2151"] });
  });
  it("sends nothing when the course has no code", () => {
    expect(codeToSend(LAB, undefined)).toEqual({ code: undefined, other: [] });
  });
});

import { normaliseStructure } from "../../supabase/functions/syllabus-structure/index";
describe("syllabus without modules", () => {
  it("keeps a single unnamed group when the paper has no modules, and still names several unlabelled ones", () => {
    const one = normaliseStructure({ modules: [{ label: "", title: "", hours: null, topics: [{ title: "Study of a Schmitt trigger circuit", hours: null }] }], courseOutcomes: [] });
    expect(one.modules).toHaveLength(1);
    expect(one.modules[0]!.label).toBe("");
    const two = normaliseStructure({ modules: [{ label: "", title: "", topics: [{ title: "Topic one here" }] }, { label: "", title: "", topics: [{ title: "Topic two here" }] }], courseOutcomes: [] });
    expect(two.modules.map((m) => m.label)).toEqual(["Module 1", "Module 2"]);
  });
});
