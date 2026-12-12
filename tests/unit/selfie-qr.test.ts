import { describe, expect, it } from "vitest";
import { parseSelfieQr, presentIds, selfieError, selfieUrl, type RoundResults } from "../../src/lib/selfie";

const ROUND = "11111111-2222-4333-8444-555555555555";
const TOKEN = "0123456789abcdef01234567";

describe("selfie QR link", () => {
  it("round-trips the round and the code", () => {
    const url = selfieUrl("https://teachingstudio.vercel.app", ROUND, TOKEN);
    expect(url).toBe(`https://teachingstudio.vercel.app/student/selfie/?r=${ROUND}&t=${TOKEN}`);
    expect(parseSelfieQr(url)).toEqual({ round: ROUND, token: TOKEN });
  });
  it("ignores anything that is not our code", () => {
    expect(parseSelfieQr("hello")).toBeNull();
    expect(parseSelfieQr("https://example.com/other/?r=1&t=2")).toBeNull();
    expect(parseSelfieQr(`https://x.test/student/selfie/?r=${ROUND}&t=short`)).toBeNull();
    expect(parseSelfieQr(`https://x.test/student/selfie/?r=nope&t=${TOKEN}`)).toBeNull();
  });
  it("gives plain words for every refusal and a safe default", () => {
    expect(selfieError("code_expired")).toMatch(/changed/);
    expect(selfieError("whatever")).toMatch(/try again/);
  });
  it("counts matched and accepted students only", () => {
    const r: RoundResults = {
      closed: false,
      openedAt: "",
      enrolled: 4,
      approved: 4,
      checkins: (["matched", "accepted", "uncertain", "no_match", "rejected", "claimed"] as const).map((status, i) => ({ id: `${i}`, studentId: `s${i}`, name: "", rollNo: "", status, distance: null, at: "" })),
    };
    expect([...presentIds(r)]).toEqual(["s0", "s1"]);
  });
});
