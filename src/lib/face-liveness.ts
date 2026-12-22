/**
 * The checks that tell a live person from a still picture, as plain functions on face landmarks so they can
 * be tested without a camera. The browser part (face-engine.ts) turns each camera frame into a FaceFrame;
 * LivenessSession decides what the student has to do next.
 *
 * A student must: show exactly one face, blink twice, turn the head the way the server asked, and look
 * straight again. Only then is the face captured. This stops a printed photo; it cannot stop every video
 * replay, which is why the QR code, the registered phone and the teacher's review also apply.
 */

export interface Point {
  x: number;
  y: number;
}

/** What one camera frame showed. */
export interface FaceFrame {
  /** Number of faces found. Anything other than 1 restarts the check. */
  faces: number;
  /** Mean eye aspect ratio of both eyes, or null when no face. */
  ear: number | null;
  /** Where the nose sits between the two jaw edges: about 0.5 facing the camera. */
  ratio: number | null;
  /** Face width as a share of the picture width. */
  widthRatio: number | null;
  /** Centre of the face as a share of the picture (0 to 1 across and down), when known. */
  center?: { x: number; y: number } | null;
  /** How far the eyelids are closed, 0 (open) to 1 (shut), from the face mesh model. Absent with the 68-point reader. */
  eyeClosed?: number | null;
  /** Where the eyes look, from the iris: x and y each about 0.5 when looking at the camera; y rises when looking down. */
  gaze?: { x: number; y: number } | null;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Eye aspect ratio from the six landmarks of one eye (68-point order): open about 0.3, closed under 0.2. */
export function eyeAspectRatio(eye: Point[]): number {
  if (eye.length !== 6) throw new Error("An eye has six landmarks.");
  const [p1, p2, p3, p4, p5, p6] = eye as [Point, Point, Point, Point, Point, Point];
  const width = dist(p1, p4);
  if (width === 0) return 0;
  return (dist(p2, p6) + dist(p3, p5)) / (2 * width);
}

/** From the 68 landmarks: mean eye aspect ratio and the head-turn ratio. */
export function measureLandmarks(points: Point[]): { ear: number; ratio: number } {
  if (points.length !== 68) throw new Error("Expected 68 landmarks.");
  const left = eyeAspectRatio(points.slice(36, 42));
  const right = eyeAspectRatio(points.slice(42, 48));
  const jawL = points[0]!;
  const jawR = points[16]!;
  const nose = points[30]!;
  const span = jawR.x - jawL.x;
  const ratio = span === 0 ? 0.5 : (nose.x - jawL.x) / span;
  return { ear: (left + right) / 2, ratio };
}

/**
 * Counts blinks. A phone reads the camera only a few times a second and the eye landmarks are noisy, so a
 * blink often shows as a single lower reading. The "open" level is therefore the middle of the recent
 * readings (a single high or low reading cannot move it far), and a dip of one fifth below it, followed by
 * a return, is a blink.
 */
export class BlinkCounter {
  count = 0;
  private recent: number[] = [];
  private closed = false;
  private closedSince = 0;

  private openLevel(): number | null {
    if (this.recent.length < 1) return null;
    const sorted = [...this.recent].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  }

  private remember(ear: number): void {
    this.recent.push(ear);
    if (this.recent.length > 24) this.recent.shift();
  }

  /** Feed one reading; returns the number of blinks so far. */
  push(ear: number, tMs: number): number {
    const open = this.openLevel();
    if (open === null) {
      this.remember(ear);
      return this.count;
    }
    if (!this.closed) {
      if (open >= 0.12 && ear < open * 0.8) {
        this.closed = true;
        this.closedSince = tMs;
      } else {
        this.remember(ear);
      }
    } else if (ear > open * 0.9) {
      this.closed = false;
      // Eyes held shut for a long time are not a blink.
      if (tMs - this.closedSince < 1500) this.count += 1;
      this.remember(ear);
    } else if (tMs - this.closedSince > 1500) {
      // Never stay stuck "closed": learn the eyes' level again.
      this.closed = false;
      this.recent = [ear];
    }
    return this.count;
  }

  reset(): void {
    this.count = 0;
    this.recent = [];
    this.closed = false;
  }
}

/**
 * Counts blinks from "how closed are the eyelids" (0 to 1), the reading the face mesh model gives. Works
 * through spectacles and for narrow eyes because it follows the person's own resting level: a blink is a
 * clear rise above it that falls back again. It sees a blink even when the phone catches only one or two
 * pictures of it.
 */
export class ClosureBlinkCounter {
  count = 0;
  private recent: number[] = [];
  private closed = false;
  private closedSince = 0;
  private lastCounted = -1e9;
  /** Set when the lids read shut for too long (a squint, eyes held shut): no blink can start until they open. */
  private latched = false;

  private restingLevel(): number {
    if (this.recent.length === 0) return 0.1;
    const sorted = [...this.recent].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  }

  private remember(v: number): void {
    this.recent.push(v);
    if (this.recent.length > 45) this.recent.shift();
  }

  /** Feed one reading; returns the number of blinks so far. */
  push(closure: number, tMs: number): number {
    if (this.latched) {
      if (closure < this.restingLevel() - 0.25) {
        this.latched = false;
        this.recent = [closure];
      }
      return this.count;
    }
    const rest = this.restingLevel();
    // A clear rise above this person's own resting level (about five times the reading's noise), and a
    // return to near it. Light blinks and spectacles, which weaken the signal, still count.
    const closeAt = Math.min(0.6, Math.max(0.18, rest + 0.2));
    const openAt = Math.min(closeAt - 0.08, rest + 0.1);
    if (!this.closed) {
      if (closure > closeAt) {
        this.closed = true;
        this.closedSince = tMs;
      } else {
        this.remember(closure);
      }
    } else if (closure < openAt) {
      this.closed = false;
      const held = tMs - this.closedSince;
      // A blink is quick; eyes held shut or a long squint is not, and two counts within a blink's length are one.
      if (held < 1300 && tMs - this.lastCounted > 180) {
        this.count += 1;
        this.lastCounted = tMs;
      }
      this.remember(closure);
    } else if (tMs - this.closedSince > 1300) {
      // Held shut for too long: wait for the lids to open, then learn their level again.
      this.closed = false;
      this.latched = true;
      this.recent = [closure];
    }
    return this.count;
  }

  reset(): void {
    this.count = 0;
    this.recent = [];
    this.closed = false;
    this.latched = false;
    this.lastCounted = -1e9;
  }
}

export type Turn = "left" | "right";
export type LivenessPhase = "blink" | "turn" | "straight" | "done";
export type Prompt = "no_face" | "many_faces" | "closer" | "blink" | "turn_left" | "turn_right" | "straight" | "hold" | "done";

const TURNED = 0.64; // nose this far across the face means the head is turned
const STRAIGHT_MIN = 0.4;
const STRAIGHT_MAX = 0.6;
const MIN_WIDTH = 0.15; // face must fill at least this share of the picture width
const STABLE_FRAMES = 3;

/**
 * In the unmirrored camera picture the nose moves toward larger x when the person turns toward their own
 * left, and toward smaller x when they turn toward their own right (the on-screen preview is mirrored, so
 * the arrow the student sees points the same way as their own turn).
 */
export function turnOf(ratio: number): Turn | null {
  if (ratio >= TURNED) return "left";
  if (ratio <= 1 - TURNED) return "right";
  return null;
}

export const isStraight = (ratio: number) => ratio >= STRAIGHT_MIN && ratio <= STRAIGHT_MAX;

/**
 * How the face sits against the on-screen oval: "none" (no face), "adjust" (too small, too large or well
 * off to one side) or "ok". Used only to colour the frame; the checks above decide what counts.
 */
export function faceFit(frame: FaceFrame): "none" | "adjust" | "ok" {
  if (frame.faces === 0 || frame.widthRatio === null) return "none";
  if (frame.faces > 1) return "adjust";
  if (frame.widthRatio < 0.3 || frame.widthRatio > 0.9) return "adjust";
  const c = frame.center;
  if (c && (Math.abs(c.x - 0.5) > 0.22 || Math.abs(c.y - 0.5) > 0.25)) return "adjust";
  return "ok";
}

export interface LivenessStatus {
  phase: LivenessPhase;
  prompt: Prompt;
  blinks: number;
  /** True when the face may be captured right now. */
  capture: boolean;
}

export class LivenessSession {
  private blink = new BlinkCounter();
  private closure = new ClosureBlinkCounter();
  private phase: LivenessPhase = "blink";
  private turned = 0;
  private straight = 0;

  /** needTurn: the direction the server asked for, or null for none (enrolment asks only for blinks). */
  constructor(private readonly needTurn: Turn | null, private readonly blinksNeeded = 2) {}

  private restart(): void {
    this.blink.reset();
    this.closure.reset();
    this.phase = "blink";
    this.turned = 0;
    this.straight = 0;
  }

  push(frame: FaceFrame, tMs: number): LivenessStatus {
    const blinks = () => Math.max(this.blink.count, this.closure.count);
    const out = (prompt: Prompt, capture = false): LivenessStatus => ({ phase: this.phase, prompt, blinks: blinks(), capture });
    if (frame.faces === 0 || frame.ear === null || frame.ratio === null) {
      return out("no_face");
    }
    if (frame.faces > 1) {
      // Another person in the picture: start again so nobody else's blink counts.
      this.restart();
      return out("many_faces");
    }
    if ((frame.widthRatio ?? 0) < MIN_WIDTH) return out("closer");

    if (this.phase === "blink") {
      const seen = typeof frame.eyeClosed === "number" ? this.closure.push(frame.eyeClosed, tMs) : this.blink.push(frame.ear, tMs);
      if (seen >= this.blinksNeeded) this.phase = this.needTurn ? "turn" : "straight";
      else return out("blink");
    }
    if (this.phase === "turn") {
      if (turnOf(frame.ratio) === this.needTurn) this.turned += 1;
      else this.turned = 0;
      if (this.turned >= 2) {
        this.phase = "straight";
        this.straight = 0;
      } else return out(this.needTurn === "left" ? "turn_left" : "turn_right");
    }
    if (this.phase === "straight") {
      if (isStraight(frame.ratio)) this.straight += 1;
      else this.straight = 0;
      if (this.straight >= STABLE_FRAMES) {
        this.phase = "done";
        return out("done", true);
      }
      return out(this.straight > 0 ? "hold" : "straight");
    }
    return out("done", true);
  }
}

// ---- face numbers -------------------------------------------------------------------------------

export function faceDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new Error("Face numbers must have the same length.");
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(s);
}

/** The mean of several captures of one face, steadier than a single frame. */
export function averageFaces(list: ArrayLike<number>[]): number[] {
  if (list.length === 0) throw new Error("No face captured.");
  const n = list[0]!.length;
  const out = new Array<number>(n).fill(0);
  for (const f of list) for (let i = 0; i < n; i++) out[i] = (out[i] ?? 0) + f[i]! / list.length;
  return out;
}
