import { describe, expect, it } from "vitest";
import { parseOutcomes } from "../../src/lib/programme-outcomes";

describe("programme outcomes text", () => {
  it("reads one outcome per line, tolerating spacing and separators", () => {
    expect(parseOutcomes("PO1: Engineering knowledge\n\npo2 - Problem analysis\nPSO 1. Design systems")).toEqual([
      { code: "PO1", statement: "Engineering knowledge" },
      { code: "PO2", statement: "Problem analysis" },
      { code: "PSO1", statement: "Design systems" },
    ]);
  });
  it("refuses a line with no code", () => {
    expect(() => parseOutcomes("Engineering knowledge")).toThrow(/needs a code/);
  });
});
