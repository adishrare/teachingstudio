import { describe, expect, it } from "vitest";
import {
  averageFaces,
  BlinkCounter,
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
