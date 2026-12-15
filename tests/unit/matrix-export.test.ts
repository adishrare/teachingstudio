import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { colName, matrixSheets, writeXlsx } from "../../src/lib/matrix-export";
import type { Matrix } from "../../src/lib/admin";

const m: Matrix = {
  ok: true, programme: { id: "p", code: "BTECE", name: "B.Tech ECE", department: "ECE", regulation: "R22" }, year: null,
  settings: { minCourses: 3, minMean: 1.5, lowBloomMax: 2, decimals: 1, lowResponse: 10 },
  outcomes: [{ code: "PO1", kind: "PO", statement: "Engineering knowledge" }, { code: "PSO1", kind: "PSO", statement: "Design" }],
  rows: [{ id: "c1", code: "EC501", name: "=cmd|calc", section: "A", semester: 5, year: "2026-2027", teacher: "T", cos: 3, cells: { PO1: 2.5 } }],
  coverage: [{ code: "PO1", kind: "PO", courses: 1, mean: 2.5, strong: 0, blooms: [3], weak: true, reasons: ["few_courses"] }, { code: "PSO1", kind: "PSO", courses: 0, mean: null, strong: 0, blooms: [], weak: true, reasons: ["none"] }],
  doubtful: [{ courseId: "c1", code: "EC501", name: "x", reason: "co_unmapped", count: 2 }],
};

describe("matrix export", () => {
  it("names columns like a spreadsheet", () => {
    expect([colName(0), colName(25), colName(26), colName(701)]).toEqual(["A", "Z", "AA", "ZZ"]);
  });
  it("lays out the matrix, coverage, to-check and outcomes sheets", () => {
    const s = matrixSheets(m);
    expect(s.map((x) => x.name)).toEqual(["Matrix", "Coverage", "To check", "Outcomes"]);
    expect(s[0]!.rows[0]).toEqual(["Course code", "Course", "Sem", "PO1", "PSO1"]);
    expect(s[0]!.rows[1]).toEqual(["EC501", "=cmd|calc", 5, 2.5, null]);
    expect(s[1]!.rows[2]).toEqual(["PSO1", 0, null, 0, "", "Weak", "no course maps it"]);
    expect(s[2]!.rows[1]![2]).toBe("has COs mapped to no PO (2)");
  });
  it("writes a valid xlsx; text that looks like a formula stays text", async () => {
    const blob = await writeXlsx(matrixSheets(m));
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(["xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet4.xml"]));
    const sheet = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheet).toContain('t="inlineStr"');
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain("<v>2.5</v>");
    expect(sheet).toContain("=cmd|calc");
  });
});
