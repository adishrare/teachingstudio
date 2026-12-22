import { describe, expect, it } from "vitest";
import { deviceProblem } from "../../src/lib/device-check";
import { durationText, untilText } from "../../src/lib/online-test-student";

describe("online test entrance helpers", () => {
  it("names the cause when the camera or microphone fails", () => {
    expect(deviceProblem("camera", "NotFoundError")).toMatch(/No camera was found/);
    expect(deviceProblem("microphone", "NotAllowedError")).toMatch(/microphone is blocked/);
    expect(deviceProblem("camera", "NotReadableError")).toMatch(/in use by another app/);
    expect(deviceProblem("camera", undefined)).toMatch(/could not be started/);
  });
  it("writes times in plain words", () => {
    expect(untilText(40_000)).toBe("40 s");
    expect(untilText(5 * 60_000)).toBe("5 min");
    expect(untilText(125 * 60_000)).toBe("2 h 5 min");
    expect(untilText(26 * 3600_000)).toBe("1 d 2 h");
    expect(durationText(45)).toBe("45 min");
    expect(durationText(90)).toBe("1 h 30 min");
    expect(durationText(120)).toBe("2 h");
  });
});

import { Episode, isVoiceFrame, looksAway } from "../../src/lib/exam-monitor";
describe("exam monitor rules", () => {
  const f = (o: object) => ({ faces: 1, ear: 0.3, ratio: 0.5, widthRatio: 0.5, gaze: { x: 0.5, y: 0.5 }, ...o }) as never;
  it("flags looking away, not looking at the screen", () => {
    expect(looksAway(f({}))).toBe(false);
    expect(looksAway(f({ ratio: 0.2 }))).toBe(true);
    expect(looksAway(f({ gaze: { x: 0.5, y: 0.8 } }))).toBe(true);
    expect(looksAway(f({ gaze: { x: 0.8, y: 0.5 } }))).toBe(true);
    expect(looksAway(f({ faces: 0 }))).toBe(false);
  });
  it("counts an episode once, after it has lasted long enough", () => {
    const e = new Episode(2000);
    expect([e.update(true, 0), e.update(true, 1500), e.update(true, 2100), e.update(true, 5000)]).toEqual([false, false, true, false]);
    e.update(false, 6000);
    expect([e.update(true, 7000), e.update(true, 9100)]).toEqual([false, true]);
  });
  it("tells loud speech from a steady non-speech noise", () => {
    const n = 256, rate = 48000, hz = rate / 2 / n;
    const speech = Array.from({ length: n }, (_, i) => (i * hz >= 300 && i * hz <= 3400 ? -30 : -90));
    const hiss = Array.from({ length: n }, (_, i) => (i * hz > 6000 ? -30 : -90));
    expect(isVoiceFrame(speech, rate, -90)).toBe(true);
    expect(isVoiceFrame(hiss, rate, -90)).toBe(false);
    expect(isVoiceFrame(speech.map(() => -85), rate, -90)).toBe(false);
  });
});
