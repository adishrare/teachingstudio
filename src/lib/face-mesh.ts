/**
 * Reads blinks and head turns with MediaPipe's face model (478 landmarks and a per-eye "blink" score). That
 * is far steadier than the small 68-point model, and it works through spectacles: the model scores how far
 * each eyelid has closed instead of measuring a few eye-corner points. It runs on the phone's graphics chip
 * at camera speed, entirely inside the browser; nothing is sent anywhere. The model and its runtime are
 * served from this site (public/mediapipe).
 *
 * If it cannot start (an old browser, no WebAssembly), face-engine.ts falls back to the 68-point reader.
 */
import type { FaceFrame } from "./face-liveness";

type Landmarker = import("@mediapipe/tasks-vision").FaceLandmarker;

const BASE = "/mediapipe";
/** Width over height of the portrait window the selfie is shown in (see face-engine.ts). */
const PORTRAIT = 3 / 4;

let landmarker: Landmarker | null = null;
let loading: Promise<boolean> | null = null;
let lastStamp = 0;
let lastVideoTime = -1;
let lastFrame: FaceFrame | null = null;

/** Start the model. Resolves true when it is ready, false when it cannot run here (never throws). */
export function loadFaceMesh(): Promise<boolean> {
  if (!loading) {
    loading = (async () => {
      try {
        const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
        const fileset = await FilesetResolver.forVisionTasks(`${BASE}/wasm`);
        const make = (delegate: "GPU" | "CPU") =>
          FaceLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: `${BASE}/face_landmarker.task`, delegate },
            runningMode: "VIDEO",
            numFaces: 2,
            outputFaceBlendshapes: true,
            minFaceDetectionConfidence: 0.4,
            minFacePresenceConfidence: 0.4,
            minTrackingConfidence: 0.4,
          });
        try {
          landmarker = await make("GPU");
        } catch {
          landmarker = await make("CPU");
        }
        return true;
      } catch {
        landmarker = null;
        return false;
      }
    })();
  }
  return loading;
}

export const faceMeshReady = () => landmarker !== null;

interface Pt {
  x: number;
  y: number;
}

/** Numbers for one face from its landmarks and blink scores. Pure, so it can be tested without a camera. */
export function frameFromMesh(
  faces: { landmarks: Pt[]; blink: { left: number; right: number } | null }[],
  video: { width: number; height: number },
): FaceFrame {
  if (faces.length === 0) return { faces: 0, ear: null, ratio: null, widthRatio: null, center: null, eyeClosed: null };
  // Judge the biggest face; any second face makes the frame fail anyway.
  const width = (f: { landmarks: Pt[] }) => Math.abs((f.landmarks[454]?.x ?? 0) - (f.landmarks[234]?.x ?? 0));
  const big = [...faces].sort((a, b) => width(b) - width(a))[0]!;
  const lm = big.landmarks;
  const a = lm[234];
  const b = lm[454];
  const nose = lm[1];
  if (!a || !b || !nose) return { faces: faces.length, ear: null, ratio: null, widthRatio: null, center: null, eyeClosed: null };
  const minX = Math.min(a.x, b.x);
  const span = Math.abs(b.x - a.x);
  const ratio = span === 0 ? 0.5 : (nose.x - minX) / span;
  const shown = Math.min(video.width, video.height * PORTRAIT);
  const left = (video.width - shown) / 2;
  const top = lm[10]?.y ?? nose.y;
  const chin = lm[152]?.y ?? nose.y;
  const eyeGaze = (iris: number, a: number, b: number, up: number, lo: number) => {
    const i = lm[iris], p = lm[a], q = lm[b], u = lm[up], l = lm[lo];
    if (!i || !p || !q || !u || !l || q.x === p.x || l.y === u.y) return null;
    return { x: (i.x - Math.min(p.x, q.x)) / Math.abs(q.x - p.x), y: (i.y - u.y) / (l.y - u.y) };
  };
  const gl = eyeGaze(468, 33, 133, 159, 145), gr = eyeGaze(473, 362, 263, 386, 374);
  const gaze = gl && gr ? { x: (gl.x + gr.x) / 2, y: (gl.y + gr.y) / 2 } : null;
  const closed = big.blink ? (big.blink.left + big.blink.right) / 2 : null;
  return {
    faces: faces.length,
    // A stand-in for the old eye measure (open about 0.34, shut near 0) so code that still reads it keeps working.
    ear: closed === null ? null : 0.34 * (1 - closed),
    ratio,
    widthRatio: (span * video.width) / shown,
    center: { x: ((minX + span / 2) * video.width - left) / shown, y: (top + chin) / 2 },
    eyeClosed: closed,
    gaze,
  };
}

/** Read the current picture of the video, or null when the model is not running. */
export function readFaceMesh(video: HTMLVideoElement): FaceFrame | null {
  if (!landmarker || video.videoWidth === 0) return null;
  // The same picture twice gives no new information (and the model wants rising time stamps).
  if (video.currentTime === lastVideoTime && lastFrame) return lastFrame;
  lastVideoTime = video.currentTime;
  const stamp = Math.max(performance.now(), lastStamp + 1);
  lastStamp = stamp;
  const res = landmarker.detectForVideo(video, stamp);
  const faces = res.faceLandmarks.map((landmarks, i) => {
    const cats = res.faceBlendshapes?.[i]?.categories ?? [];
    const score = (name: string) => cats.find((c) => c.categoryName === name)?.score;
    const l = score("eyeBlinkLeft");
    const r = score("eyeBlinkRight");
    return { landmarks, blink: l === undefined || r === undefined ? null : { left: l, right: r } };
  });
  lastFrame = frameFromMesh(faces, { width: video.videoWidth, height: video.videoHeight });
  return lastFrame;
}
