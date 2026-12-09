import { describe, expect, it } from "vitest";
import { STT_RATE, cleanSpeech, frameRms, splitAtPauses } from "../../src/lib/audio-clean";

const R = STT_RATE;
const tone = (f: number, s: number, amp: number) => Float32Array.from({ length: Math.round(s * R) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / R));
const rmsOf = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / (to - from));
};
/** Deterministic noise. */
function noise(n: number, amp: number) {
  let seed = 7;
  return Float32Array.from({ length: n }, () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return amp * (seed / 2 ** 32 - 0.5) * 2;
  });
}
const mix = (...xs: Float32Array[]) => {
  const n = Math.max(...xs.map((x) => x.length));
  const out = new Float32Array(n);
  for (const x of xs) for (let i = 0; i < x.length; i++) out[i]! += x[i]!;
  return out;
};

describe("speech clean-up", () => {
  it("removes 50 Hz hum and high hiss but keeps the speech band", () => {
    const hum = tone(50, 3, 0.2);
    const voice = tone(1000, 3, 0.1);
    const hiss = tone(7800, 3, 0.05);
    const { samples } = cleanSpeech(mix(hum, voice, hiss));
    // Measure what is left of each component by filtering against a fresh tone (correlation).
    const corr = (x: Float32Array, f: number) => {
      let s = 0, c = 0;
      for (let i = R; i < x.length; i++) {
        s += x[i]! * Math.sin((2 * Math.PI * f * i) / R);
        c += x[i]! * Math.cos((2 * Math.PI * f * i) / R);
      }
      return Math.hypot(s, c) / (x.length - R);
    };
    const humLeft = corr(samples, 50) / 0.2;
    const voiceLeft = corr(samples, 1000) / 0.1;
    const hissLeft = corr(samples, 7800) / 0.05;
    expect(humLeft / voiceLeft).toBeLessThan(0.08); // hum at least ~22 dB down relative to the voice
    expect(hissLeft / voiceLeft).toBeLessThan(0.5);
  });

  it("brings a quiet, distant voice up towards speech level without clipping", () => {
    const quiet = mix(tone(800, 4, 0.01), noise(4 * R, 0.0005));
    const { samples } = cleanSpeech(quiet);
    expect(rmsOf(samples, R, 3 * R)).toBeGreaterThan(rmsOf(quiet, R, 3 * R) * 4);
    expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(0.97 + 1e-6);
  });

  it("lowers the noise between sentences, never silences it, and does not boost the next sentence", () => {
    const speechPart = mix(tone(600, 2, 0.15), noise(2 * R, 0.003));
    const gap = noise(2 * R, 0.003);
    const x = new Float32Array(speechPart.length * 2 + gap.length);
    x.set(speechPart, 0);
    x.set(gap, speechPart.length);
    x.set(speechPart, speechPart.length + gap.length);
    const { samples, report } = cleanSpeech(x);
    const before = rmsOf(x, speechPart.length + 4000, speechPart.length + gap.length - 4000) / rmsOf(x, 4000, speechPart.length - 4000);
    const after = rmsOf(samples, speechPart.length + 4000, speechPart.length + gap.length - 4000) / rmsOf(samples, 4000, speechPart.length - 4000);
    expect(after).toBeLessThan(before);
    expect(rmsOf(samples, speechPart.length + 4000, speechPart.length + gap.length - 4000)).toBeGreaterThan(0);
    expect(report.snrDb).toBeGreaterThan(20);
    // Both sentences come out at about the same level
    const first = rmsOf(samples, 4000, speechPart.length - 4000);
    const second = rmsOf(samples, speechPart.length + gap.length + 4000, x.length - 4000);
    expect(second / first).toBeGreaterThan(0.8);
    expect(second / first).toBeLessThan(1.25);
  });

  it("does not change the input array", () => {
    const x = tone(440, 1, 0.3);
    const copy = Float32Array.from(x);
    cleanSpeech(x);
    expect(x).toEqual(copy);
  });

  it("frames RMS every 20 ms", () => {
    expect(frameRms(new Float32Array(R), R)).toHaveLength(50);
  });
});

describe("cutting for short requests", () => {
  it("cuts at the quietest moment between 18 and 28 s, covering every sample once", () => {
    const x = tone(500, 70, 0.2);
    // Pauses at 23 s and 47 s
    for (const at of [23, 47]) x.fill(0, at * R, at * R + 0.3 * R);
    const parts = splitAtPauses(x);
    expect(parts[0]!.start).toBe(0);
    expect(parts.at(-1)!.end).toBe(x.length);
    for (let i = 1; i < parts.length; i++) expect(parts[i]!.start).toBe(parts[i - 1]!.end);
    for (const p of parts) expect((p.end - p.start) / R).toBeLessThanOrEqual(28.001);
    expect(Math.abs(parts[0]!.end / R - 23)).toBeLessThan(0.35);
    expect(Math.abs(parts[1]!.end / R - 47)).toBeLessThan(0.35);
  });

  it("keeps a short recording whole", () => {
    expect(splitAtPauses(tone(500, 12, 0.2))).toEqual([{ start: 0, end: 12 * R }]);
  });
});
