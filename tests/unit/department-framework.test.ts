import { beforeEach, describe, expect, it } from "vitest";
import { BAND_NORMS, DEFAULT_BAND_NORMS, DEFAULT_VERB_BANK, VERB_BANK, applyDepartmentFramework } from "../../src/lib/assessment-framework";
import { setDepartmentSettings } from "../../src/lib/department-settings";

describe("department verb bank and band norms (IA-5)", () => {
  beforeEach(() => applyDepartmentFramework(null));

  it("start as the defaults", () => {
    expect(VERB_BANK[3]).toEqual(DEFAULT_VERB_BANK[3]);
    expect(BAND_NORMS[3]).toEqual(DEFAULT_BAND_NORMS[3]);
  });
  it("take the department's values, level by level, and fall back for anything malformed", () => {
    applyDepartmentFramework({
      verbBank: { 1: ["define", "state", "list"], 2: ["x"], 3: ["calculate", "solve", "work out"] },
      bandNorms: { 1: { locq: [10, 20], iocq: [40, 50], hocq: [30, 40] }, 2: { locq: [50, 20], iocq: [1, 2], hocq: [1, 2] } },
    });
    expect(VERB_BANK[1]).toEqual(["define", "state", "list"]);
    expect(VERB_BANK[2]).toEqual(DEFAULT_VERB_BANK[2]);
    expect(VERB_BANK[3]).toContain("work out");
    expect(BAND_NORMS[1]!.locq).toEqual([10, 20]);
    expect(BAND_NORMS[2]).toEqual(DEFAULT_BAND_NORMS[2]);
  });
  it("go back to the defaults when the department clears them", () => {
    applyDepartmentFramework({ verbBank: { 1: ["aaa", "bbb", "ccc"] } });
    applyDepartmentFramework(null);
    expect(VERB_BANK[1]).toEqual(DEFAULT_VERB_BANK[1]);
  });
  it("the settings object applies the framework too", () => {
    setDepartmentSettings({ speedProfilesVisible: false, verbBank: { 6: ["design", "build", "create"] }, bandNorms: null });
    expect(VERB_BANK[6]).toEqual(["design", "build", "create"]);
    setDepartmentSettings(null);
    expect(VERB_BANK[6]).toEqual(DEFAULT_VERB_BANK[6]);
  });
});
