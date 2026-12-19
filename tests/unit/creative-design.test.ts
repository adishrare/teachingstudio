import { describe, expect, it } from "vitest";
import { creativeMessage, kindText, problemWith, roleText, sponsorText, statusText } from "../../src/lib/creative-design";

describe("Creative Design helpers", () => {
  const ok = { title: "Solar tracker", sponsorType: "self" as const, sponsorName: "", months: 6 };
  it("accepts a good project and explains what to fix otherwise", () => {
    expect(problemWith(ok)).toBeNull();
    expect(problemWith({ ...ok, title: "ab" })).toMatch(/title/i);
    expect(problemWith({ ...ok, sponsorType: "industry", sponsorName: " " })).toMatch(/company/i);
    expect(problemWith({ ...ok, sponsorType: "industry", sponsorName: "Acme" })).toBeNull();
    expect(problemWith({ ...ok, months: 0 })).toMatch(/1 and 36/);
    expect(problemWith({ ...ok, months: 40 })).toMatch(/1 and 36/);
    expect(problemWith({ ...ok, months: null })).toBeNull();
  });
  it("names the sponsor, status, role and kind in plain words", () => {
    expect(sponsorText("self")).toBe("Self-sponsored");
    expect(sponsorText("industry", "Acme Ltd")).toBe("Industry sponsored: Acme Ltd");
    expect(sponsorText("institute")).toBe("Institute sponsored");
    expect(statusText("open")).toBe("Forming the group");
    expect(roleText("supervisor")).toBe("Supervisor");
    expect(roleText(null)).toBe("");
    expect(kindText("instrument")).toBe("Instrument");
  });
  it("turns server codes into sentences and never shows a raw code", () => {
    expect(creativeMessage("full")).toMatch(/12/);
    expect(creativeMessage("something_new")).toMatch(/try again/);
  });
});
