import { describe, expect, it } from "vitest";
import { csv } from "../../src/lib/student-export";

describe("download my data (ST-8)", () => {
  it("writes CSV with quotes, commas and line breaks escaped, and empty cells for missing values", () => {
    expect(csv([["Name", "Marks"], ["Anna, B", 7.5], ['Say "hi"', null], ["two\nlines", undefined]])).toBe('Name,Marks\r\n"Anna, B",7.5\r\n"Say ""hi""",\r\n"two\nlines",\r\n');
  });
});
