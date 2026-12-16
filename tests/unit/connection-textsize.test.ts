import { describe, expect, it } from "vitest";
import { judgeConnection } from "../../src/lib/connection";
import { nextTextSize } from "../../src/lib/text-size";

describe("connection check (ST-10)", () => {
  it("is good with quick replies", () => expect(judgeConnection({ online: true, rttMs: [120, 200, 180] })).toMatchObject({ level: "good", medianMs: 180 }));
  it("warns on slow replies and 2G links", () => {
    expect(judgeConnection({ online: true, rttMs: [2000, 1800, 2500] }).level).toBe("slow");
    expect(judgeConnection({ online: true, rttMs: [100, 100, 100], effectiveType: "2g" }).level).toBe("slow");
    expect(judgeConnection({ online: true, rttMs: [900, 950, 1000] }).message).toMatch(/little slow/);
  });
  it("says offline with no network or no reply", () => {
    expect(judgeConnection({ online: false, rttMs: [] }).level).toBe("offline");
    expect(judgeConnection({ online: true, rttMs: [] }).level).toBe("offline");
  });
});
describe("text size (ST-9)", () => {
  it("cycles normal, large, larger and back", () => {
    expect(nextTextSize("normal")).toBe("large");
    expect(nextTextSize("large")).toBe("larger");
    expect(nextTextSize("larger")).toBe("normal");
  });
});
