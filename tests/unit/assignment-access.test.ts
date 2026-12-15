import { describe, expect, it } from "vitest";
import { meetsCutoff, parseCutoff } from "../../src/lib/assignment-access";

describe("assignment attendance cut-off", () => {
  it("reads what the teacher typed", () => {
    expect(parseCutoff("75")).toBe(75);
    expect(parseCutoff(" 74.6 ")).toBe(75);
    expect(parseCutoff("150")).toBe(100);
    expect(parseCutoff("-5")).toBe(0);
    expect(parseCutoff("")).toBeUndefined();
    expect(parseCutoff("abc")).toBeUndefined();
    expect(parseCutoff(undefined)).toBeUndefined();
  });
  it("lets in students at or above the cut-off, and those with no attendance yet", () => {
    expect(meetsCutoff(75, 75)).toBe(true);
    expect(meetsCutoff(74.9, 75)).toBe(false);
    expect(meetsCutoff(null, 75)).toBe(true);
    expect(meetsCutoff(10, undefined)).toBe(true);
  });
});
