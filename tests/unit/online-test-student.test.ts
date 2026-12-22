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
