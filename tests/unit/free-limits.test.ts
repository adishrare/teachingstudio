import { describe, expect, it } from "vitest";
import { limitLevel } from "../../src/lib/admin";

describe("free-limit alert levels (FL-9)", () => {
  it("is amber from 70% and red from 90%", () => {
    expect(limitLevel(69, 100)).toBe("ok");
    expect(limitLevel(70, 100)).toBe("warn");
    expect(limitLevel(89.9, 100)).toBe("warn");
    expect(limitLevel(90, 100)).toBe("high");
    expect(limitLevel(500, 500)).toBe("high");
  });
  it("has no level without a figure or a limit", () => {
    expect(limitLevel(null, 100)).toBe("unknown");
    expect(limitLevel(10, null)).toBe("unknown");
    expect(limitLevel(0, 0)).toBe("unknown");
  });
});
