import { describe, expect, it } from "vitest";
import { parseSyllabusText, proposeBloomLevelFromText } from "../../src/lib/syllabus-parser";
import { generateLessonPlanDates } from "../../src/lib/lesson-plan";

describe("Phase 2: Syllabus Parser (3.10) & Lesson Plan Scheduler (3.11)", () => {
  it("proposes Bloom's level from CO action verb using 3.13.3 verb bank", () => {
    expect(proposeBloomLevelFromText("Define sampling theorem and aliasing")).toBe(1);
    expect(proposeBloomLevelFromText("Calculate DFT of finite sequences")).toBe(3);
    expect(proposeBloomLevelFromText("Design FIR filters for audio signals")).toBe(6);
  });

  it("extracts modules, topics, lecture hours, and COs from syllabus text", () => {
    const raw = `
      Module 1: Discrete-Time Signals (6 hours)
      Sampling theorem; Z-transform and ROC
      Module 2: Digital Filters
      FIR filter design
      CO1: Apply Z-transform to analyse LTI systems.
      CO2: Design FIR and IIR digital filters.
    `;
    const parsed = parseSyllabusText(raw);
    expect(parsed.topics.length).toBe(3);
    expect(parsed.topics[0]?.lectureHours).toBe(6);
    expect(parsed.hasMissingHours).toBe(true);
    expect(parsed.courseOutcomes.length).toBe(2);
    expect(parsed.courseOutcomes[0]?.proposedBloomLevel).toBe(3); // leading action verb "Apply" (3.10.3); "to analyse" is the purpose
    expect(parsed.courseOutcomes[1]?.proposedBloomLevel).toBe(6); // "design"
  });

  it("schedules expected lesson plan dates from weekly timetable and commencement date", () => {
    const topics = [
      { id: "t1", courseId: "c1", moduleName: "M1", title: "Topic A", lectureHours: 2, sortOrder: 1, coIds: [] },
      { id: "t2", courseId: "c1", moduleName: "M1", title: "Topic B", lectureHours: 1, sortOrder: 2, coIds: [] },
    ];
    const schedule = [
      { day: "Mon" as const, startTime: "10:00", endTime: "11:00", room: "CB-304" },
      { day: "Wed" as const, startTime: "11:00", endTime: "12:00", room: "CB-304" },
    ];
    // 2026-07-15 is a Wednesday
    const scheduled = generateLessonPlanDates(topics, schedule, "2026-07-15");
    expect(scheduled[0]?.plannedDate).toBe("2026-07-15"); // Wed
    expect(scheduled[1]?.plannedDate).toBe("2026-07-22"); // Skips Mon (2h) -> next Wed
  });
});
