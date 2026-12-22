/**
 * On-device monitoring for an online test. Everything here runs in the student's browser on the camera and microphone streams.
 * Nothing is recorded or uploaded: the only output is a short event (a cause and a time) that the server counts.
 */
import type { FaceFrame } from "./face-liveness";

export type MonitorKind = "head_out" | "object" | "voice" | "window_left" | "device_lost" | "gaze_away" | "paste";
export const CAUSE_TEXT: Record<MonitorKind, string> = {
  head_out: "Your head keeps leaving the camera frame.",
  object: "Another person, a screen or an object is in front of the camera, or the camera is covered.",
  voice: "A clear, loud voice was heard. Do not speak or read the questions aloud during the test.",
  window_left: "You left the exam window (another window, tab or full screen was opened).",
  device_lost: "Your camera or microphone stopped working.",
  gaze_away: "You keep looking away from the screen for long stretches.",
  paste: "Pasting into an answer is not allowed.",
};

/** Looking away from the screen: head turned far, eyes far to a side, or eyes down (a phone or notes in the lap). Tunable, kept pure for tests. */
export function looksAway(f: FaceFrame): boolean {
  if (f.faces !== 1) return false;
  if (f.ratio !== null && (f.ratio < 0.3 || f.ratio > 0.7)) return true;
  if (f.gaze && (Math.abs(f.gaze.x - 0.5) > 0.22 || f.gaze.y > 0.72)) return true;
  return false;
}

/** Speech-band share of the sound: voice has most of its energy between 300 and 3400 Hz and is loud; fans, taps and keys are not. */
export function isVoiceFrame(spectrum: Float32Array | number[], sampleRate: number, floorDb: number): boolean {
  const n = spectrum.length;
  const hz = sampleRate / 2 / n;
  let speech = 0, all = 0, peakDb = -200;
  for (let i = 1; i < n; i++) {
    const db = spectrum[i]!;
    const p = Math.pow(10, db / 10);
    all += p;
    if (i * hz >= 300 && i * hz <= 3400) speech += p;
    if (db > peakDb) peakDb = db;
  }
  return all > 0 && speech / all > 0.7 && peakDb > floorDb + 25;
}

/** Counts an episode once it has lasted `holdMs`, and not again until it has ended. */
export class Episode {
  private since: number | null = null;
  private fired = false;
  constructor(private holdMs: number) {}
  /** Returns true once, when the condition has held long enough. */
  update(on: boolean, now: number): boolean {
    if (!on) { this.since = null; this.fired = false; return false; }
    this.since ??= now;
    if (!this.fired && now - this.since >= this.holdMs) { this.fired = true; return true; }
    return false;
  }
}

export function frameBrightness(video: HTMLVideoElement, canvas: HTMLCanvasElement): number {
  const c = canvas.getContext("2d", { willReadFrequently: true });
  if (!c || !video.videoWidth) return 255;
  canvas.width = 32; canvas.height = 24;
  c.drawImage(video, 0, 0, 32, 24);
  const d = c.getImageData(0, 0, 32, 24).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
  return sum / (d.length / 4);
}
