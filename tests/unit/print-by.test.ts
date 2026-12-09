import { describe, expect, it } from "vitest";
import { preparedBy } from "../../src/components/reports/print";

describe("preparedBy", () => {
  it("joins name, designation and department, skipping blanks", () => {
    expect(preparedBy({ fullName: "Dr. A. Sen", designation: "Assistant Professor", department: "ECE" })).toBe("Dr. A. Sen, Assistant Professor, ECE");
    expect(preparedBy({ fullName: " Dr. A. Sen ", designation: "", department: "ECE" })).toBe("Dr. A. Sen, ECE");
  });
  it("is empty without a name", () => {
    expect(preparedBy({ fullName: "", designation: "Professor" })).toBe("");
    expect(preparedBy(undefined)).toBe("");
  });
});
