import { describe, expect, it } from "vitest";
import { noteFromRow, noteTitle, noteToRow, rectsToFractions } from "../../src/lib/library-notes";

describe("highlight boxes", () => {
  const page = { left: 100, top: 50, width: 500, height: 700 };
  it("turns screen boxes into fractions of the page", () => {
    expect(rectsToFractions([{ left: 150, top: 120, width: 100, height: 14 }], page)).toEqual([[0.1, 0.1, 0.2, 0.02]]);
  });
  it("joins touching boxes on one line, keeps separate lines apart, drops empty ones", () => {
    const r = rectsToFractions([
      { left: 100, top: 120, width: 100, height: 14 }, { left: 200, top: 120, width: 50, height: 14 },
      { left: 100, top: 150, width: 60, height: 14 }, { left: 300, top: 150, width: 0, height: 14 },
    ], page);
    expect(r).toHaveLength(2);
    expect(r[0]![2]).toBeCloseTo(0.3);
  });
  it("keeps boxes inside the page and survives a page of no size", () => {
    expect(rectsToFractions([{ left: 80, top: 40, width: 40, height: 10 }], page)[0]![0]).toBe(0);
    expect(rectsToFractions([{ left: 1, top: 1, width: 1, height: 1 }], { left: 0, top: 0, width: 0, height: 0 })).toEqual([]);
  });
});

describe("notes", () => {
  it("round-trips a highlight through the database row", () => {
    const n = noteFromRow({ id: "i", item_id: "b", kind: "highlight", location: "3", page: 3, quote: "wave", comment: "c", color: "pink", rects: [[0.1, 0.2, 0.3, 0.04], "bad"] });
    expect(n).toMatchObject({ kind: "highlight", page: 3, color: "pink", rects: [[0.1, 0.2, 0.3, 0.04]] });
    expect(noteToRow(n)).toMatchObject({ item_id: "b", quote: "wave", color: "pink" });
  });
  it("falls back safely on odd rows and names notes", () => {
    const n = noteFromRow({ id: "x", kind: "zzz", color: "red" });
    expect(n).toMatchObject({ kind: "bookmark", color: "yellow", rects: [] });
    expect(noteTitle({ ...n, page: 7 })).toBe("Page 7");
    expect(noteTitle({ ...n, quote: "a".repeat(120) }).length).toBe(91);
  });
});
