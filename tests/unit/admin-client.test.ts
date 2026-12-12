import { describe, expect, it } from "vitest";
import { allocationCsv, isNativeShell } from "../../src/lib/admin";

describe("administration console client", () => {
  it("writes the allocation as a CSV that Excel cannot turn into a formula", () => {
    const csv = allocationCsv({
      courses: [{ courseId: "c1", code: "EC501", name: "Signals", type: "theory", section: "A", semester: "05", teacher: "=Dr \"X\"", students: 2 }],
      students: [{ roll: "r1", name: "+Asha", courses: ["c1"] }, { roll: "r2", name: "Ben", courses: [] }],
      emptyCourses: [], teachersWithoutCourses: [], duplicates: [],
    });
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("EC501 (A)");
    expect(lines[0]).toContain('=Dr ""X""');
    expect(lines[1]).toBe(`"R1","'+Asha","Yes"`);
    expect(lines[2]).toBe(`"R2","Ben",""`);
  });

  it("is a normal browser here, not an app shell", () => {
    expect(isNativeShell()).toBe(false);
  });
});
