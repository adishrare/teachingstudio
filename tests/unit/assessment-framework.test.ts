import { describe, expect, it } from "vitest";
import {
  computeBlueprint,
  deriveBand,
  deriveYearOfStudy,
  validateAssessableItem,
} from "../../src/lib/assessment-framework";

describe("Section 3.13 Assessment Framework", () => {
  it("derives cognitive bands strictly from Bloom's level", () => {
    expect(deriveBand(1)).toBe("LOCQ");
    expect(deriveBand(2)).toBe("LOCQ");
    expect(deriveBand(3)).toBe("IOCQ");
    expect(deriveBand(4)).toBe("IOCQ");
    expect(deriveBand(5)).toBe("HOCQ");
    expect(deriveBand(6)).toBe("HOCQ");
  });

  it("derives year of study from semester number", () => {
    expect(deriveYearOfStudy(1)).toBe(1);
    expect(deriveYearOfStudy(2)).toBe(1);
    expect(deriveYearOfStudy(5)).toBe(3);
    expect(deriveYearOfStudy(8)).toBe(4);
  });

  it("blocks AF-3 when item Bloom's level exceeds mapped CO level", () => {
    const issues = validateAssessableItem({
      coId: "co-1",
      coMaxBloomLevel: 3,
      bloomLevel: 4,
      verb: "analyse",
      marks: 5,
      component: "test",
      questionType: "short",
    });
    expect(issues.some((i) => i.ruleId === "AF-3" && i.severity === "error")).toBe(true);
  });

  it("warns on AF-2 when verb is outside BL bank without a reason, and clears with reason", () => {
    const warnIssues = validateAssessableItem({
      coId: "co-1",
      coMaxBloomLevel: 4,
      bloomLevel: 3,
      verb: "define",
      marks: 5,
      component: "test",
      questionType: "short",
    });
    expect(warnIssues.some((i) => i.ruleId === "AF-2" && i.severity === "warning")).toBe(true);

    const clearedIssues = validateAssessableItem({
      coId: "co-1",
      coMaxBloomLevel: 4,
      bloomLevel: 3,
      verb: "define",
      verbReason: "Student defines a new algorithm for the given constraint",
      marks: 5,
      component: "test",
      questionType: "short",
    });
    expect(clearedIssues.some((i) => i.ruleId === "AF-2")).toBe(false);
  });

  it("enforces AF-4 (LOCQ <= 40% cap) on tests/assignments, but exempts single CA sessions", () => {
    const testBlueprint = computeBlueprint([
      { coId: "co-1", bloomLevel: 1, marks: 5, component: "test" },
      { coId: "co-2", bloomLevel: 3, marks: 5, component: "test" },
    ]);
    expect(testBlueprint.byBand.LOCQ.pct).toBe(50);
    expect(testBlueprint.locqExceedsCap).toBe(true);

    const caBlueprint = computeBlueprint([
      { coId: "co-1", bloomLevel: 1, marks: 1, component: "continuous_assessment" },
      { coId: "co-1", bloomLevel: 2, marks: 1, component: "continuous_assessment" },
    ]);
    expect(caBlueprint.byBand.LOCQ.pct).toBe(100);
    expect(caBlueprint.locqExceedsCap).toBe(false);
  });
});
