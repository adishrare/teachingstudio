import { describe, expect, it } from "vitest";
import { frameFromMesh } from "../../src/lib/face-mesh";

/** 478 landmarks, all at the middle, with the few the reader uses placed where asked. */
function face(opts: { cheekL: number; cheekR: number; nose: number; top?: number; chin?: number }) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }));
  lm[234] = { x: opts.cheekL, y: 0.5 };
  lm[454] = { x: opts.cheekR, y: 0.5 };
  lm[1] = { x: opts.nose, y: 0.5 };
  lm[10] = { x: 0.5, y: opts.top ?? 0.3 };
  lm[152] = { x: 0.5, y: opts.chin ?? 0.7 };
  return lm;
}
const video = { width: 480, height: 640 };

describe("face mesh reading", () => {
  it("reports no face", () => {
    expect(frameFromMesh([], video).faces).toBe(0);
  });
  it("reads size, centre, head turn and eye closure", () => {
    const f = frameFromMesh([{ landmarks: face({ cheekL: 0.25, cheekR: 0.75, nose: 0.5 }), blink: { left: 0.2, right: 0.4 } }], video);
    expect(f.faces).toBe(1);
    expect(f.widthRatio).toBeCloseTo(0.5, 2); // half the picture width
    expect(f.ratio).toBeCloseTo(0.5, 2);
    expect(f.eyeClosed).toBeCloseTo(0.3, 5);
    expect(f.center!.x).toBeCloseTo(0.5, 2);
    expect(f.ear).toBeCloseTo(0.34 * 0.7, 5);
  });
  it("gives the nose position the same way round as the 68-point reader (larger when the nose is toward image right)", () => {
    const toRight = frameFromMesh([{ landmarks: face({ cheekL: 0.25, cheekR: 0.75, nose: 0.65 }), blink: { left: 0, right: 0 } }], video);
    const toLeft = frameFromMesh([{ landmarks: face({ cheekL: 0.25, cheekR: 0.75, nose: 0.35 }), blink: { left: 0, right: 0 } }], video);
    expect(toRight.ratio!).toBeGreaterThan(0.6);
    expect(toLeft.ratio!).toBeLessThan(0.4);
    // and when the cheek points come the other way round
    const swapped = frameFromMesh([{ landmarks: face({ cheekL: 0.75, cheekR: 0.25, nose: 0.65 }), blink: { left: 0, right: 0 } }], video);
    expect(swapped.ratio!).toBeCloseTo(toRight.ratio!, 5);
  });
  it("judges the biggest face and counts all faces", () => {
    const small = { landmarks: face({ cheekL: 0.4, cheekR: 0.6, nose: 0.5 }), blink: { left: 0.9, right: 0.9 } };
    const big = { landmarks: face({ cheekL: 0.2, cheekR: 0.8, nose: 0.5 }), blink: { left: 0.1, right: 0.1 } };
    const f = frameFromMesh([small, big], video);
    expect(f.faces).toBe(2);
    expect(f.eyeClosed).toBeCloseTo(0.1, 5);
  });
  it("measures against the 3:4 window when the picture is wider", () => {
    const f = frameFromMesh([{ landmarks: face({ cheekL: 0.4, cheekR: 0.6, nose: 0.5 }), blink: { left: 0, right: 0 } }], { width: 640, height: 480 });
    // the window is 360 wide: a face 128 pixels wide is 128/360 of it
    expect(f.widthRatio).toBeCloseTo(128 / 360, 3);
  });
});
