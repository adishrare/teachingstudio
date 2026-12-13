import { describe, expect, it } from "vitest";
import { csv, money, netMinor, toMinor } from "../../src/lib/format";

describe("money", () => {
  it("formats paise as rupees the Indian way", () => {
    expect(money(49900)).toBe("₹499");
    expect(money(149950)).toBe("₹1,499.50");
    expect(money(10000000)).toBe("₹1,00,000");
    expect(money(-2500)).toBe("-₹25");
    expect(money(500, "USD")).toBe("$5");
  });
  it("reads typed amounts and refuses nonsense", () => {
    expect(toMinor("499")).toBe(49900);
    expect(toMinor("1,499.50")).toBe(149950);
    expect(toMinor("₹ 20")).toBe(2000);
    expect(toMinor("12.345")).toBeNull();
    expect(toMinor("-5")).toBeNull();
    expect(toMinor("abc")).toBeNull();
  });
  it("nets refunds off and ignores payments that did not succeed", () => {
    expect(netMinor([{ kind: "payment", amount_minor: 1000, status: "succeeded" }, { kind: "refund", amount_minor: 300, status: "succeeded" }, { kind: "payment", amount_minor: 5000, status: "pending" }])).toBe(700);
  });
  it("quotes CSV cells safely", () => {
    expect(csv([["a", 'say "hi"', null]])).toBe('"a","say ""hi""",""');
  });
});
