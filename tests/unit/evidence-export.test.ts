import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";

vi.mock("../../src/lib/admin", () => ({
  adminDashboard: async () => [{ courseId: "c", code: "EC501", name: "EM", type: "theory", semester: "05", section: "A", teacher: "Dr One", programme: "BTECE", students: 60, cos: 5, cosMapped: 5, published: 3, publishedAt: null, topics: 10, taught: 8, tests: 2, assignments: 1, live: 3, rubricsInternal: 2, rubricsExternal: 1, linked: true }],
  adminStructure: async () => ({ institute: {}, programmes: [] }),
  adminOfferings: async () => ({ offerings: [], unlinked: [] }),
  adminList: async () => ({ canAppoint: true, list: [] }),
  adminAudit: async () => [{ action: "x" }],
  adminMatrix: async () => ({}),
}));
vi.mock("../../src/lib/gaps", () => ({ attainmentOf: async () => null, gapsOf: async () => [], sarFacts: async () => ({}), sarTemplate: async () => null, universityLog: async () => [] }));

import { buildEvidencePack, buildInstituteExport, courseSheet, prevYear } from "../../src/lib/evidence-export";

describe("evidence export", () => {
  it("steps a year back", () => { expect(prevYear("2026-2027")).toBe("2025-2026"); expect(prevYear("bad")).toBe("bad"); });
  it("makes one row per course", () => {
    const s = courseSheet([{ courseId: "c", code: "EC501", name: "EM", type: "theory", semester: "05", section: null, teacher: "T", programme: null, students: 1, cos: 1, cosMapped: 1, published: 0, publishedAt: null, topics: 0, taught: 0, tests: 0, assignments: 0, live: 0, rubricsInternal: 0, rubricsExternal: 0, linked: false }]);
    expect(s[0]!.rows).toHaveLength(2);
    expect(s[0]!.rows[1]![0]).toBe("EC501");
  });
  it("zips a course workbook per department with a contents list", async () => {
    const z = await JSZip.loadAsync(await buildEvidencePack(["ECE"], "2026-2027"));
    expect(Object.keys(z.files)).toEqual(expect.arrayContaining(["ECE/Courses.xlsx", "Contents.txt"]));
    expect(await z.file("Contents.txt")!.async("string")).toContain("ECE/Courses.xlsx");
  });
  it("the institute export holds JSON files and says what it leaves out", async () => {
    const z = await JSZip.loadAsync(await buildInstituteExport(["ECE"]));
    expect(Object.keys(z.files)).toEqual(expect.arrayContaining(["ECE/programmes.json", "ECE/offerings.json", "ECE/administrators.json", "ECE/audit-log.json", "README.txt"]));
    expect(await z.file("README.txt")!.async("string")).toMatch(/does not contain student or teacher personal data/i);
  });
});
