import { describe, expect, it } from "vitest";
import { parseCaQr } from "../../src/lib/continuous-assessment";
describe("reading the projector QR", () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  it("accepts an assessment code and rejects anything else", () => {
    expect(parseCaQr(`https://teachingstudio.vercel.app/ca/join/?sessionId=${id}&token=abc.def`)).toEqual({ sessionId: id, token: "abc.def" });
    expect(parseCaQr(`https://x.test/ca/join?sessionId=${id}&token=t`)?.sessionId).toBe(id);
    expect(parseCaQr(`https://x.test/ca/join/?sessionId=${id}`)).toBeNull();
    expect(parseCaQr("https://x.test/other/?sessionId=1&token=t")).toBeNull();
    expect(parseCaQr("hello")).toBeNull();
  });
});
