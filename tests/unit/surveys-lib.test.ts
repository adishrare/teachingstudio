import { describe, expect, it } from "vitest";
import { DEFAULT_QUESTIONS, KIND_LABEL } from "../../src/lib/surveys";

describe("survey templates", () => {
  it("every survey kind has a label and starting questions the department can edit", () => {
    for (const k of ["exit", "alumni", "employer"] as const) {
      expect(KIND_LABEL[k]).toBeTruthy();
      expect(DEFAULT_QUESTIONS[k].length).toBeGreaterThan(0);
      expect(DEFAULT_QUESTIONS[k].length).toBeLessThanOrEqual(8);
    }
  });
});
