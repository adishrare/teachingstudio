import { describe, expect, it } from "vitest";
import { classLength, logSlide, markCovered, presentable, slidesShown } from "../../src/lib/class-session";
import { CLASSNOTE_RULES, slideMarks, transcriptBlock } from "../../supabase/functions/class-notes/index";
import type { SyllabusTopic } from "../../src/lib/store";

describe("the slide timeline of a class (CA-17, SM-22)", () => {
  it("records each slide that stays on screen, not quick flips", () => {
    let log = logSlide([], 0, 1);
    log = logSlide(log, 40, 2);
    log = logSlide(log, 40.5, 3); // flipped past
    log = logSlide(log, 41, 4);
    log = logSlide(log, 41, 4); // same slide again: no change
    log = logSlide(log, 100, 5);
    log = logSlide(log, 100.8, 4); // went back at once: slide 5 was not taught
    expect(log).toEqual([
      { t: 0, page: 1 },
      { t: 40, page: 4 },
    ]);
    log = logSlide(log, 200, 6);
    expect(log.map((m) => m.page)).toEqual([1, 4, 6]);
    expect(slidesShown(log)).toBe(3);
  });
  it("marks the taught topics as covered on the class's date", () => {
    const t = (id: string, actualDate?: string) => ({ id, courseId: "c", moduleName: "M", title: id, lectureHours: 1, sortOrder: 0, coIds: [], actualDate }) as SyllabusTopic;
    const out = markCovered([t("a"), t("b", "2026-11-01"), t("c")], ["a", "b"], "2026-12-10");
    expect(out.map((x) => x.actualDate)).toEqual(["2026-12-10", "2026-12-10", undefined]);
  });
  it("knows which files can be presented and how long the class was", () => {
    expect(presentable({ fileName: "z.pdf", mimeType: "application/pdf" })).toBe("pdf");
    expect(presentable({ fileName: "z.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" })).toBe("slides");
    expect(presentable({ fileName: "notes.docx", mimeType: "application/msword" })).toBe(null);
    expect(classLength(3125)).toBe("52 min");
    expect(classLength(3900)).toBe("1 h 05 min");
  });
});

describe("the note knows which slide was on screen", () => {
  const id = "3fa2c9d1-5555-4555-8555-555555555555";
  it("turns the timeline into page ids and puts them into the transcript", () => {
    const marks = slideMarks([{ t: 0, page: 1 }, { t: 65, page: 2 }, { t: "x", page: 3 }], id, 12);
    expect(marks).toEqual([
      { s: 0, id: "m3fa2c-p1" },
      { s: 65, id: "m3fa2c-p2" },
    ]);
    expect(slideMarks([{ t: 3, page: 1 }], id, 1)).toEqual([{ s: 3, id: "m3fa2c" }]);
    expect(slideMarks(null, id, 3)).toEqual([]);
    const block = transcriptBlock(
      [
        { s: 2, e: 30, t: "Today the Z-transform." },
        { s: 60, e: 70, t: "Still the definition." },
        { s: 70, e: 80, t: "Now the ROC." },
      ],
      30,
      marks
    );
    expect(block.split("\n")).toEqual(["[0:00] >> SLIDE m3fa2c-p1 on screen", "[0:02] Today the Z-transform. Still the definition.", "[1:05] >> SLIDE m3fa2c-p2 on screen", "[1:10] Now the ROC."]);
    expect(CLASSNOTE_RULES).toContain(">> SLIDE m3fa2c-p4 on screen");
  });
});
