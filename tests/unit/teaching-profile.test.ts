import { describe, expect, it } from "vitest";
import { fdpCvLine, listLines, ATTRIBUTE_GROUPS } from "../../src/lib/teaching-profile";
import type { FdpRecord } from "../../src/lib/fdp";

const rec = (o: Partial<FdpRecord>): FdpRecord => ({ id: "1", kind: "participation", title: "AI in Education", organisedBy: "IIT Kharagpur", sponsor: "", venue: "", mode: "online", startDate: "2026-06-05", endDate: "2026-06-09", durationDays: 5, totalHours: null, topic: "", myRole: "", participantsCount: null, certificateNumber: "", notes: "", certificatePath: null, certificateName: null, ...o });

describe("teaching profile", () => {
  it("turns an FDP into one CV line with dates and role", () => {
    expect(fdpCvLine(rec({}))).toBe("AI in Education, by IIT Kharagpur, 5 Jun 2026 to 9 Jun 2026 (5 days), Participant");
    expect(fdpCvLine(rec({ kind: "speaker", endDate: "2026-06-05", durationDays: 1, organisedBy: "" }))).toBe("AI in Education, 5 Jun 2026, Speaker");
    expect(fdpCvLine(rec({ kind: "organized", myRole: "Convener" }))).toContain("Convener");
  });
  it("reads one entry per line and drops bullets and blanks", () => {
    expect(listLines("- A\n\n• B\n  C  ")).toEqual(["A", "B", "C"]);
  });
  it("covers every CV list field once", () => {
    const f = ATTRIBUTE_GROUPS.flatMap((g) => g.items).filter((i) => i.field).map((i) => i.field);
    expect(new Set(f).size).toBe(10);
  });
});
