import { describe, expect, it } from "vitest";
import { blankFdp, checkCertificateFile, daysBetween, safeFileName, totalDays, validateFdp, type FdpInput, type FdpRecord } from "../../src/lib/fdp";

const ok = (over: Partial<FdpInput> = {}): FdpInput => ({
  ...blankFdp("participation"), title: "AICTE ATAL FDP on Machine Learning", organisedBy: "NIT Durgapur", sponsor: "AICTE ATAL", venue: "NIT Durgapur",
  startDate: "2026-06-01", endDate: "2026-06-05", durationDays: 5, ...over,
});

describe("daysBetween", () => {
  it("counts both ends", () => {
    expect(daysBetween("2026-06-05", "2026-06-09")).toBe(5);
    expect(daysBetween("2026-06-05", "2026-06-05")).toBe(1);
    expect(daysBetween("2026-02-27", "2026-03-02")).toBe(4);
  });
  it("is zero for a missing or reversed range", () => {
    expect(daysBetween("", "2026-06-09")).toBe(0);
    expect(daysBetween("2026-06-09", "2026-06-05")).toBe(0);
    expect(daysBetween("not a date", "2026-06-05")).toBe(0);
  });
});

describe("validateFdp", () => {
  it("accepts a complete participation record", () => expect(validateFdp(ok())).toEqual([]));
  it("asks for the name, sponsor, place and dates", () => {
    const e = validateFdp(ok({ title: "", sponsor: "", venue: "", startDate: "", endDate: "" }));
    expect(e).toEqual(expect.arrayContaining([expect.stringMatching(/name of the FDP/), expect.stringMatching(/sponsor/), expect.stringMatching(/where the FDP took place/), expect.stringMatching(/start and end dates/)]));
  });
  it("rejects an end before the start and a day count outside 1 to 366", () => {
    expect(validateFdp(ok({ endDate: "2026-05-30" }))[0]).toMatch(/end date/);
    expect(validateFdp(ok({ durationDays: 0 }))[0]).toMatch(/how many days/);
    expect(validateFdp(ok({ durationDays: 400 }))[0]).toMatch(/how many days/);
  });
  it("needs a topic for a speaker and a role for an organiser", () => {
    expect(validateFdp(ok({ kind: "speaker" }))[0]).toMatch(/topic/);
    expect(validateFdp(ok({ kind: "speaker", topic: "Deep learning basics" }))).toEqual([]);
    expect(validateFdp(ok({ kind: "organized" }))[0]).toMatch(/role/);
    expect(validateFdp(ok({ kind: "organized", myRole: "Convener", participantsCount: 120 }))).toEqual([]);
    expect(validateFdp(ok({ kind: "organized", myRole: "Convener", participantsCount: -1 }))[0]).toMatch(/participants/);
  });
  it("asks for a platform when the FDP was online", () => {
    expect(validateFdp(ok({ mode: "online", venue: "" }))[0]).toMatch(/platform/);
  });
});

describe("certificate file", () => {
  it("allows PDF, JPG and PNG up to 5 MB", () => {
    expect(checkCertificateFile({ name: "c.pdf", type: "application/pdf", size: 1000 })).toBeNull();
    expect(checkCertificateFile({ name: "c.JPG", type: "", size: 1000 })).toBeNull();
    expect(checkCertificateFile({ name: "c.png", type: "image/png", size: 5 * 1024 * 1024 })).toBeNull();
  });
  it("refuses other types, big files and empty files", () => {
    expect(checkCertificateFile({ name: "c.docx", type: "application/msword", size: 10 })).toMatch(/PDF, JPG or PNG/);
    expect(checkCertificateFile({ name: "c.pdf", type: "application/pdf", size: 5 * 1024 * 1024 + 1 })).toMatch(/5 MB/);
    expect(checkCertificateFile({ name: "c.pdf", type: "application/pdf", size: 0 })).toMatch(/empty/);
  });
  it("makes a safe storage name", () => {
    expect(safeFileName("My Cert (final)#1.pdf")).toBe("My-Cert-final1.pdf");
    expect(safeFileName("../../etc/passwd")).not.toContain("/");
    expect(safeFileName("???")).toBe("certificate");
  });
});

it("totals the days", () => {
  expect(totalDays([{ durationDays: 5 }, { durationDays: 7 }] as FdpRecord[])).toBe(12);
});
