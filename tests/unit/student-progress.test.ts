import { describe, expect, it } from "vitest";
import { completionBand, completionPercent, type CourseProgress } from "../../src/lib/student-data";

const p = (a: [number, number], m: [number, number], q: [number, number], t: [number, number]): CourseProgress => ({
  courseId: "c",
  assignments: { done: a[0], total: a[1] },
  mastery: { done: m[0], total: m[1] },
  quizzes: { done: q[0], total: q[1] },
  tests: { done: t[0], total: t[1] },
});

describe("course completion", () => {
  it("is done work over released work across all four kinds, and null when nothing is released", () => {
    expect(completionPercent(p([0, 0], [0, 0], [0, 0], [0, 0]))).toBeNull();
    expect(completionPercent(p([2, 4], [1, 1], [1, 2], [0, 1]))).toBe(50);
    expect(completionPercent(p([5, 4], [0, 0], [0, 0], [0, 0]))).toBe(100);
  });
  it("uses green over 80, light green 50 to 80, light red 30 to under 50, dark red under 30", () => {
    expect(completionBand(100)).toBe("green");
    expect(completionBand(81)).toBe("green");
    expect(completionBand(80)).toBe("light-green");
    expect(completionBand(50)).toBe("light-green");
    expect(completionBand(49)).toBe("light-red");
    expect(completionBand(30)).toBe("light-red");
    expect(completionBand(29)).toBe("dark-red");
    expect(completionBand(0)).toBe("dark-red");
  });
});
