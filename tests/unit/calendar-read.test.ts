import { describe, expect, it } from "vitest";
import { chooseRoute, dateHits } from "../../src/lib/calendar-read";
import { buildUserPrompt, isRealDate, normaliseEvents, parseModelJson, SYSTEM_PROMPT } from "../../supabase/functions/calendar-extract/index";

const lots = "15 Aug 2026 Independence Day\n20/10/2026 Puja\nOct 21 Puja\n2 October Gandhi Jayanti\n25-12-2026 Christmas\nJan 26 Republic Day";

describe("choosing how to read a calendar", () => {
  it("counts dates written in the usual ways", () => {
    expect(dateHits(lots)).toBeGreaterThanOrEqual(6);
    expect(dateHits("Welcome to the academic calendar of our institute")).toBe(0);
  });
  it("uses a good text layer as it is", () => {
    expect(chooseRoute({ kind: "pdf", hasTextLayer: true, text: lots }).route).toBe("text");
    expect(chooseRoute({ kind: "docx", text: lots }).route).toBe("text");
  });
  it("asks for OCR when a PDF has no text or no dates in it", () => {
    expect(chooseRoute({ kind: "pdf", hasTextLayer: false, text: "" }).route).toBe("need_ocr");
    expect(chooseRoute({ kind: "pdf", hasTextLayer: true, text: "words without any dates" }).route).toBe("need_ocr");
    expect(chooseRoute({ kind: "image" }).route).toBe("need_ocr");
  });
  it("trusts OCR only when it is clear and finds the dates, otherwise lets the AI look at the pages", () => {
    expect(chooseRoute({ kind: "pdf", ocrConfidence: 88, ocrText: lots }).route).toBe("ocr_ai");
    expect(chooseRoute({ kind: "pdf", ocrConfidence: 55, ocrText: lots }).route).toBe("ai_vision");
    expect(chooseRoute({ kind: "image", ocrConfidence: 92, ocrText: "a few words" }).route).toBe("ai_vision");
    expect(chooseRoute({ kind: "pdf", ocrConfidence: 55, ocrText: lots }).why).toMatch(/images/);
  });
});

describe("calendar-extract helpers", () => {
  it("accepts only real dates", () => {
    expect(isRealDate("2026-02-28")).toBe(true);
    expect(isRealDate("2026-02-30")).toBe(false);
    expect(isRealDate("26-02-2026")).toBe(false);
    expect(isRealDate("1999-01-01")).toBe(false);
  });
  it("keeps good events, sorts them, and sets which stop teaching", () => {
    const r = normaliseEvents({ title: "Academic calendar 2026-27", notes: "Second Saturdays are off.", events: [
      { from: "2026-10-22", to: "2026-10-20", kind: "holiday", title: "Backwards" },
      { from: "2026-10-20", to: "2026-10-24", kind: "holiday", title: "Durga Puja" },
      { from: "2026-10-20", to: "2026-10-24", kind: "holiday", title: "durga puja" },
      { from: "2026-07-15", kind: "semester_start", title: "Odd semester begins" },
      { from: "2026-11-20", kind: "weird", title: "Fest" },
      { from: "2026-13-01", kind: "holiday", title: "Bad month" },
      { from: "2026-12-01", kind: "exam", title: "" },
      { from: "2026-01-01", to: "2026-12-31", kind: "holiday", title: "A whole year" },
    ] });
    expect(r.events.map((e) => [e.from, e.to, e.kind, e.noTeaching])).toEqual([
      ["2026-07-15", "2026-07-15", "semester_start", false],
      ["2026-10-20", "2026-10-24", "holiday", true],
      ["2026-11-20", "2026-11-20", "event", false],
    ]);
    expect(r.notes).toMatch(/Second Saturdays/);
    expect(normaliseEvents(null).events).toEqual([]);
  });
  it("reads fenced JSON and tells the AI to ignore instructions inside the document", () => {
    expect(parseModelJson("```json\n{\"events\": []}\n```")).toEqual({ events: [] });
    expect(parseModelJson("Here you go: {\"a\": 1} thanks")).toEqual({ a: 1 });
    expect(SYSTEM_PROMPT).toMatch(/instruction written inside the document/);
    expect(buildUserPrompt("", "2026-27")).toMatch(/attached images/);
    expect(buildUserPrompt("text here")).toMatch(/CALENDAR TEXT/);
  });
});
