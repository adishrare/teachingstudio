import { describe, expect, it } from "vitest";
import { correctShare, optionShares, projectorTick, remainingMs, REVEAL_MS, revealSecondsLeft } from "../../src/lib/continuous-assessment";
import type { CAResponse } from "../../src/lib/store";

const open = (index: number, endsAt: number) => ({ state: "question_open" as const, currentQuestionIndex: index, questionEndsAtMs: endsAt });
const closed = (index: number) => ({ state: "question_closed" as const, currentQuestionIndex: index, questionEndsAtMs: 0 });
const on = { autoNext: true, revealMs: REVEAL_MS };

describe("projector at time-up (CA-26)", () => {
  it("nothing happens before the time is up", () => {
    expect(projectorTick(open(0, 10_000), 3, 9_999, on)).toEqual({ type: "none" });
  });
  it("at 0 the question closes; after 3 s of answer the next one opens", () => {
    expect(REVEAL_MS).toBe(3000);
    expect(projectorTick(open(0, 10_000), 3, 10_000, on)).toEqual({ type: "close" });
    expect(projectorTick(closed(0), 3, 12_999, on, 10_000)).toEqual({ type: "none" });
    expect(projectorTick(closed(0), 3, 13_000, on, 10_000)).toEqual({ type: "open", index: 1 });
  });
  it("after the last question the session finishes", () => {
    expect(projectorTick(closed(2), 3, 15_000, on, 10_000)).toEqual({ type: "finish" });
  });
  it("with the answer reveal off, the next question opens straight away", () => {
    const noReveal = { autoNext: true, revealMs: 0 };
    expect(projectorTick(open(0, 10_000), 3, 10_000, noReveal)).toEqual({ type: "open", index: 1 });
    expect(projectorTick(open(2, 10_000), 3, 10_000, noReveal)).toEqual({ type: "finish" });
  });
  it("with Auto next off, the question closes and waits for the teacher", () => {
    const manual = { autoNext: false, revealMs: 5000 };
    expect(projectorTick(open(0, 10_000), 3, 10_000, manual)).toEqual({ type: "close" });
    expect(projectorTick(closed(0), 3, 60_000, manual, 10_000)).toEqual({ type: "none" });
  });
  it("paused and waiting screens never move by themselves", () => {
    expect(projectorTick({ state: "paused", currentQuestionIndex: 0, questionEndsAtMs: 1 }, 3, 99_999, on)).toEqual({ type: "none" });
    expect(projectorTick({ state: "waiting_room", currentQuestionIndex: 0 }, 3, 99_999, on)).toEqual({ type: "none" });
  });
  it("countdowns: reveal seconds left, and time left when paused", () => {
    expect(revealSecondsLeft(11_200, 10_000, 5000)).toBe(4);
    expect(revealSecondsLeft(16_000, 10_000, 5000)).toBe(0);
    expect(remainingMs(30_000, 12_500)).toBe(17_500);
    expect(remainingMs(undefined, 1)).toBe(0);
  });
  it("share of the class that chose each option", () => {
    const r = (studentId: string, selectedOption: number | null, noResponse = false) =>
      ({ sessionId: "s", questionId: "q", studentId, selectedOption, noResponse }) as CAResponse;
    expect(optionShares([r("a", 1), r("b", 1), r("c", 0), r("d", null, true)], "s", "q", 4)).toEqual({ answered: 3, counts: [1, 2, 0, 0], pct: [33, 67, 0, 0] });
    expect(optionShares([], "s", "q", 2).pct).toEqual([0, 0]);
  });
  it("share of those who answered that chose the correct option", () => {
    const r = (studentId: string, selectedOption: number | null, noResponse = false) =>
      ({ sessionId: "s", questionId: "q", studentId, selectedOption, noResponse }) as CAResponse;
    expect(correctShare([r("a", 1), r("b", 1), r("c", 0), r("d", null, true)], "s", "q", 1)).toEqual({ answered: 3, correct: 2, pct: 67 });
    expect(correctShare([], "s", "q", 1)).toEqual({ answered: 0, correct: 0, pct: 0 });
  });
});
