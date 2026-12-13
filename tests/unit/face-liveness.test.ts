import { describe, expect, it } from "vitest";
import {
  averageFaces,
  BlinkCounter,
  ClosureBlinkCounter,
  faceFit,
  eyeAspectRatio,
  faceDistance,
  isStraight,
  LivenessSession,
  measureLandmarks,
  turnOf,
  type FaceFrame,
  type Point,
} from "../../src/lib/face-liveness";

const eye = (open: number): Point[] => [
  { x: 0, y: 0 },
  { x: 1, y: -open },
  { x: 2, y: -open },
  { x: 3, y: 0 },
  { x: 2, y: open },
  { x: 1, y: open },
];

/** 68 landmarks: only eyes, jaw ends and nose tip matter. */
function landmarks(ear: number, noseRatio: number): Point[] {
  const pts: Point[] = Array.from({ length: 68 }, () => ({ x: 0, y: 0 }));
  const openHalf = (ear * 3 * 2) / 2 / 2; // eye width 3: ear = 2h/ (2*3) * 2 ... built below by search
  void openHalf;
  const h = (ear * 3) / 2; // (2h + 2h) / (2*3) = 2h/3 → ear = 2h/3 → h = ear*3/2
  eye(h).forEach((p, i) => (pts[36 + i] = { x: p.x + 10, y: p.y }));
  eye(h).forEach((p, i) => (pts[42 + i] = { x: p.x + 20, y: p.y }));
  pts[0] = { x: 0, y: 0 };
  pts[16] = { x: 100, y: 0 };
  pts[30] = { x: noseRatio * 100, y: 5 };
  return pts;
}
const frame = (o: Partial<FaceFrame> = {}): FaceFrame => ({ faces: 1, ear: 0.3, ratio: 0.5, widthRatio: 0.4, ...o });

describe("eye aspect ratio and landmarks", () => {
  it("is larger for an open eye than a closed one", () => {
    expect(eyeAspectRatio(eye(0.5))).toBeGreaterThan(eyeAspectRatio(eye(0.1)));
    expect(() => eyeAspectRatio([])).toThrow();
  });
  it("reads eyes and head turn from the 68 landmarks", () => {
    const m = measureLandmarks(landmarks(0.3, 0.5));
    expect(m.ear).toBeCloseTo(0.3, 1);
    expect(m.ratio).toBeCloseTo(0.5, 5);
    expect(measureLandmarks(landmarks(0.3, 0.7)).ratio).toBeCloseTo(0.7, 5);
    expect(() => measureLandmarks([])).toThrow();
  });
});

describe("blink counter", () => {
  it("counts two blinks and ignores steady eyes", () => {
    const c = new BlinkCounter();
    const seq = [0.3, 0.31, 0.3, 0.1, 0.3, 0.3, 0.3, 0.09, 0.12, 0.3, 0.3];
    seq.forEach((e, i) => c.push(e, i * 120));
    expect(c.count).toBe(2);
    const steady = new BlinkCounter();
    for (let i = 0; i < 30; i++) steady.push(0.3 + (i % 2) * 0.01, i * 100);
    expect(steady.count).toBe(0);
  });
  it("does not count eyes held shut for a long time", () => {
    const c = new BlinkCounter();
    c.push(0.3, 0);
    c.push(0.1, 100);
    c.push(0.1, 2000);
    c.push(0.3, 2100);
    expect(c.count).toBe(0);
  });
  it("copes with a person whose eyes are narrow", () => {
    const c = new BlinkCounter();
    [0.22, 0.22, 0.08, 0.22, 0.22, 0.07, 0.22].forEach((e, i) => c.push(e, i * 120));
    expect(c.count).toBe(2);
  });
});

describe("blink counter on a slow, noisy phone", () => {
  it("is not stuck by one high noisy reading (the old counter never recovered from this)", () => {
    const c = new BlinkCounter();
    [0.3, 0.3, 0.46, 0.3, 0.3, 0.12, 0.3, 0.3].forEach((e, i) => c.push(e, i * 300));
    expect(c.count).toBe(1);
  });
  it("counts a blink that shows as one slightly lower reading, a few readings a second", () => {
    const c = new BlinkCounter();
    [0.31, 0.29, 0.3, 0.3, 0.23, 0.3, 0.31, 0.3, 0.22, 0.3].forEach((e, i) => c.push(e, i * 350));
    expect(c.count).toBe(2);
  });
  it("does not count ordinary noise or a small wobble as blinks", () => {
    const c = new BlinkCounter();
    [0.3, 0.28, 0.32, 0.29, 0.31, 0.27, 0.3, 0.33, 0.28, 0.3, 0.26, 0.31].forEach((e, i) => c.push(e, i * 150));
    expect(c.count).toBe(0);
  });
  it("recovers when the eyes read low for a long time (new light, glasses) and counts blinks after", () => {
    const c = new BlinkCounter();
    [0.3, 0.3, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1].forEach((e, i) => c.push(e, i * 150));
    expect(c.count).toBe(0);
    [0.2, 0.2, 0.2, 0.2, 0.1, 0.2].forEach((e, i) => c.push(e, 3000 + i * 150));
    expect(c.count).toBe(1);
  });
});

/** A camera at `fps` readings a second, with the eyelids following `closure(tSeconds)` plus a little noise. */
function readings(closure: (t: number) => number, seconds: number, fps: number, noise = 0.03) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * noise;
  return Array.from({ length: Math.round(seconds * fps) }, (_, i) => ({ v: Math.min(1, Math.max(0, closure(i / fps) + rnd())), t: (i / fps) * 1000 }));
}
/** A blink starting at time `at`: lids shut over 80 ms, held `hold` s, open over 120 ms, peak `peak`. */
const blinkAt = (at: number, peak = 0.9, hold = 0.06) => (t: number) => {
  const u = t - at;
  if (u < 0 || u > 0.26 + hold) return 0;
  if (u < 0.08) return (u / 0.08) * peak;
  if (u < 0.08 + hold) return peak;
  return peak * (1 - (u - 0.08 - hold) / 0.12);
};

describe("blink counter from eyelid closure (face mesh)", () => {
  const count = (rs: { v: number; t: number }[]) => {
    const c = new ClosureBlinkCounter();
    rs.forEach((r) => c.push(r.v, r.t));
    return c.count;
  };
  it("counts each blink the first time, at 30 pictures a second", () => {
    const f = (t: number) => blinkAt(1, 0.9)(t) + blinkAt(2.5, 0.85)(t);
    expect(count(readings(f, 4, 30))).toBe(2);
  });
  it("still sees blinks when the phone gives only 8 pictures a second", () => {
    const f = (t: number) => blinkAt(1, 0.9, 0.1)(t) + blinkAt(2.5, 0.9, 0.1)(t);
    expect(count(readings(f, 4, 8))).toBe(2);
  });
  it("works through spectacles or narrow eyes: a high resting level, a smaller rise", () => {
    const f = (t: number) => 0.3 + 0.45 * (blinkAt(1, 1)(t) + blinkAt(2.2, 1)(t));
    expect(count(readings(f, 3.5, 30, 0.05))).toBe(2);
  });
  it("counts a light blink that only half closes the lids", () => {
    expect(count(readings(blinkAt(1, 0.55), 2, 30))).toBe(1);
  });
  it("counts a weak blink seen in only two pictures (a slow phone, thick lenses)", () => {
    const f = (t: number) => (t > 1.0 && t < 1.25 ? 0.3 : 0.04);
    expect(count(readings(f, 3, 9, 0.02))).toBe(1);
  });
  it("ignores steady eyes, flicker from reflections and a slow squint", () => {
    expect(count(readings(() => 0.12, 5, 30, 0.05))).toBe(0);
    expect(count(readings((t) => 0.12 + (Math.sin(t * 9) > 0.8 ? 0.1 : 0), 5, 30, 0.04))).toBe(0);
    expect(count(readings((t) => (t > 1 && t < 3.2 ? 0.8 : 0.1), 5, 30))).toBe(0);
  });
  it("recovers after eyes are held shut and then counts the next blink", () => {
    const c = new ClosureBlinkCounter();
    readings((t) => (t > 1 && t < 3.2 ? 0.8 : 0.1), 4, 30).forEach((r) => c.push(r.v, r.t));
    readings(blinkAt(0.5, 0.9), 1.5, 30).forEach((r) => c.push(r.v, 4000 + r.t));
    expect(c.count).toBe(1);
  });
});

describe("liveness session with the face mesh reading", () => {
  it("captures after the blink and the head turn, driven by eyeClosed", () => {
    const s = new LivenessSession("right", 1);
    const f = (eyeClosed: number, ratio = 0.5): FaceFrame => frame({ ear: 0.34 * (1 - eyeClosed), eyeClosed, ratio });
    let st!: ReturnType<LivenessSession["push"]>;
    let t = 0;
    const feed = (list: FaceFrame[]) => list.forEach((fr) => (st = s.push(fr, (t += 40))));
    feed([f(0.1), f(0.1), f(0.1), f(0.1), f(0.9), f(0.8), f(0.1), f(0.1)]);
    expect(st.phase).toBe("turn");
    feed([f(0.1, 0.3), f(0.1, 0.3)]);
    expect(st.phase).toBe("straight");
    feed([f(0.1), f(0.1), f(0.1)]);
    expect(st.capture).toBe(true);
  });
});

describe("face against the oval", () => {
  it("reports none, adjust and ok", () => {
    expect(faceFit(frame({ faces: 0, ear: null, ratio: null, widthRatio: null }))).toBe("none");
    expect(faceFit(frame({ widthRatio: 0.1 }))).toBe("adjust");
    expect(faceFit(frame({ widthRatio: 0.4, center: { x: 0.9, y: 0.5 } }))).toBe("adjust");
    expect(faceFit(frame({ widthRatio: 0.4, center: { x: 0.52, y: 0.48 } }))).toBe("ok");
    expect(faceFit(frame({ widthRatio: 0.4 }))).toBe("ok");
  });
});

describe("head turn", () => {
  it("maps the nose position to the person's own left and right", () => {
    expect(turnOf(0.7)).toBe("left");
    expect(turnOf(0.3)).toBe("right");
    expect(turnOf(0.5)).toBeNull();
    expect(isStraight(0.5)).toBe(true);
    expect(isStraight(0.65)).toBe(false);
  });
});

let clock = 0;
function run(s: LivenessSession, frames: FaceFrame[], step = 120) {
  let last!: ReturnType<LivenessSession["push"]>;
  for (const f of frames) {
    clock += step;
    last = s.push(f, clock);
  }
  return last;
}
const blink = (): FaceFrame[] => [frame({ ear: 0.3 }), frame({ ear: 0.3 }), frame({ ear: 0.1 }), frame({ ear: 0.3 })];

describe("liveness session", () => {
  it("captures only after two blinks, the asked turn and looking straight again", () => {
    const s = new LivenessSession("left");
    expect(run(s, [frame()]).prompt).toBe("blink");
    let st = run(s, [...blink(), ...blink()]);
    expect(st.phase).toBe("turn");
    expect(st.prompt).toBe("turn_left");
    st = run(s, [frame({ ratio: 0.3 }), frame({ ratio: 0.3 })]); // the wrong way
    expect(st.phase).toBe("turn");
    st = run(s, [frame({ ratio: 0.7 }), frame({ ratio: 0.7 })]);
    expect(st.phase).toBe("straight");
    st = run(s, [frame({ ratio: 0.5 }), frame({ ratio: 0.5 })]);
    expect(st.capture).toBe(false);
    st = run(s, [frame({ ratio: 0.5 })]);
    expect(st.capture).toBe(true);
    expect(st.phase).toBe("done");
  });

  it("asks only for blinks at enrolment (no turn)", () => {
    const s = new LivenessSession(null);
    const st = run(s, [...blink(), ...blink(), frame(), frame(), frame()]);
    expect(st.capture).toBe(true);
  });

  it("never captures a face that does not blink, however long it stays still", () => {
    const s = new LivenessSession(null);
    const st = run(s, Array.from({ length: 60 }, () => frame()));
    expect(st.capture).toBe(false);
    expect(st.phase).toBe("blink");
  });

  it("starts again if a second face appears, and asks for no face / a closer face", () => {
    const s = new LivenessSession(null);
    run(s, blink());
    expect(run(s, [frame({ faces: 2 })]).prompt).toBe("many_faces");
    expect(run(s, [frame()]).blinks).toBe(0);
    expect(run(s, [frame({ faces: 0, ear: null, ratio: null, widthRatio: null })]).prompt).toBe("no_face");
    expect(run(s, [frame({ widthRatio: 0.05 })]).prompt).toBe("closer");
  });
});

describe("face numbers", () => {
  it("measures distance and averages several captures", () => {
    expect(faceDistance([0, 0, 0], [3, 4, 0])).toBe(5);
    expect(() => faceDistance([1], [1, 2])).toThrow();
    expect(averageFaces([[0, 2], [2, 4]])).toEqual([1, 3]);
    expect(() => averageFaces([])).toThrow();
  });
});
