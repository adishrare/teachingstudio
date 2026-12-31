import { describe, expect, it } from "vitest";
import { strokesFrom, strokesNear, noteFromRow, noteToRow } from "../../src/lib/library-notes";
import { emptyItem, findDuplicate, type LibraryItem } from "../../src/lib/library";

describe("pen strokes", () => {
  it("keeps only well-formed strokes from stored data", () => {
    const s = strokesFrom([{ c: "#f00", w: 3, p: [[0.1, 0.2], [0.3, 0.4], ["x", 1]] }, { c: 1, w: 3, p: [] }, { c: "#000", w: 2, p: [] }, null, "no"]);
    expect(s).toEqual([{ c: "#f00", w: 3, p: [[0.1, 0.2], [0.3, 0.4]] }]);
    expect(strokesFrom("nope")).toEqual([]);
  });
  it("finds the strokes under the eraser", () => {
    const strokes = [{ c: "#000", w: 3, p: [[0.1, 0.1], [0.2, 0.1]] as [number, number][] }, { c: "#000", w: 3, p: [[0.8, 0.8]] as [number, number][] }];
    expect(strokesNear(strokes, 0.2, 0.105, 0.012)).toEqual([0]);
    expect(strokesNear(strokes, 0.5, 0.5, 0.012)).toEqual([]);
  });
  it("a drawing and a note with a picture round-trip", () => {
    const d = noteFromRow({ id: "d", item_id: "b", kind: "drawing", location: "2", page: 2, strokes: [{ c: "#000", w: 2, p: [[0.5, 0.5]] }], image: null });
    expect(d).toMatchObject({ kind: "drawing", page: 2 });
    expect(noteToRow(d).strokes).toHaveLength(1);
    const n = noteFromRow({ id: "n", item_id: "b", kind: "note", location: "1", image: "data:image/jpeg;base64,AAAA", comment: "hi" });
    expect(noteToRow(n)).toMatchObject({ image: "data:image/jpeg;base64,AAAA", strokes: null });
  });
});

describe("copies on the shelf", () => {
  const mk = (o: Partial<LibraryItem>): LibraryItem => ({ ...emptyItem({ name: "a.pdf", size: 10, type: "pdf", path: "p" }), ...o });
  const shelf = [mk({ title: "Engineering Electromagnetics", authors: ["William Hayt"], isbn: "9780306406157", doi: "", fileName: "x.pdf", fileSize: 5 })];
  it("spots the same ISBN, the same title and author, or the same file", () => {
    expect(findDuplicate(shelf, mk({ title: "Other", isbn: "0-306-40615-2", fileName: "y.pdf", fileSize: 1 }))).toBeTruthy();
    expect(findDuplicate(shelf, mk({ title: "engineering  electromagnetics!", authors: ["W. Hayt"], fileName: "y.pdf", fileSize: 1 }))).toBeTruthy();
    expect(findDuplicate(shelf, mk({ title: "Zed", fileName: "x.pdf", fileSize: 5 }))).toBeTruthy();
  });
  it("does not mistake a different book", () => {
    expect(findDuplicate(shelf, mk({ title: "Engineering Electromagnetics", authors: ["Someone Else"], fileName: "z.pdf", fileSize: 2 }))).toBeUndefined();
    expect(findDuplicate(shelf, mk({ title: "Optics", authors: ["Hecht"], fileName: "z.pdf", fileSize: 2 }))).toBeUndefined();
  });
});
