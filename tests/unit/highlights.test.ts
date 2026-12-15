import { describe, expect, it } from "vitest";
import { addHighlight, fromRow, normalizeHighlights, removeHighlight, segments, toRow } from "../../src/lib/highlights";

const text = "The pole lies at minus one over RC, so the filter is stable.";
describe("highlight comments", () => {
  it("adds a comment on a selection and keeps them in order", () => {
    let r = addHighlight([], 40, 60, "Say why", text.length);
    r = addHighlight(r.list, 4, 8, "Which pole?", text.length);
    expect(r.error).toBeUndefined();
    expect(r.list.map((h) => h.comment)).toEqual(["Which pole?", "Say why"]);
  });
  it("refuses empty selections, empty comments and overlaps, saying what to do", () => {
    expect(addHighlight([], 5, 5, "x", 50).error).toMatch(/Select some/);
    expect(addHighlight([], 1, 5, "  ", 50).error).toMatch(/Write the comment/);
    const one = addHighlight([], 4, 12, "a", text.length).list;
    expect(addHighlight(one, 10, 20, "b", text.length).error).toMatch(/already has a comment/);
  });
  it("drops invalid entries and clamps to the text", () => {
    expect(normalizeHighlights([{ start: -3, end: 999, comment: "ok" }, { start: 5, end: 5, comment: "empty" }, { start: 2, end: 4, comment: "" }], 10)).toEqual([{ start: 0, end: 10, comment: "ok" }]);
  });
  it("cuts the text into pieces that join back to the original", () => {
    const hs = addHighlight([], 4, 8, "c", text.length).list;
    const seg = segments(text, hs);
    expect(seg.map((p) => p.text).join("")).toBe(text);
    expect(seg.find((p) => p.index === 0)!.text).toBe("pole");
    expect(segments("abc", []).length).toBe(1);
  });
  it("removes one and round-trips through the database form", () => {
    const hs = addHighlight(addHighlight([], 0, 3, "a", 30).list, 10, 14, "b", 30).list;
    expect(removeHighlight(hs, 0).map((h) => h.comment)).toEqual(["b"]);
    expect(fromRow(toRow(hs))).toEqual(hs);
    expect(fromRow("nonsense")).toEqual([]);
  });
});
