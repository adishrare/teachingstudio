/**
 * The browser side of face reading: finds the face in a camera frame, reports the numbers the liveness
 * checks need, and turns a face into its 128 numbers. Runs entirely on the student's phone with models
 * served from this site (public/face-models), so no picture ever leaves the phone.
 *
 * Tests and the demo can replace the engine by setting window.__faceEngine before the page runs.
 */
import { measureLandmarks, type FaceFrame } from "./face-liveness";
import { faceMeshReady, loadFaceMesh, readFaceMesh } from "./face-mesh";

export interface FaceEngine {
  /** Name of the model, stored with each enrolment so a later model change is noticed. */
  readonly model: string;
  load(): Promise<void>;
  /** Look at the current picture of the video. */
  analyse(video: HTMLVideoElement): Promise<FaceFrame>;
  /** The 128 numbers of the single face in view, or null. */
  capture(video: HTMLVideoElement): Promise<number[] | null>;
}

declare global {
  interface Window {
    __faceEngine?: FaceEngine;
  }
}

type FaceApi = typeof import("@vladmandic/face-api/dist/face-api.esm.js");

let api: FaceApi | null = null;
let loading: Promise<void> | null = null;

const MODEL_URL = "/face-models";
/** Width over height of the portrait window the selfie is shown in. */
const PORTRAIT = 3 / 4;

const realEngine: FaceEngine = {
  model: "face-api-resnet128-v1",
  async load() {
    if (!loading) {
      loading = (async () => {
        const mod = await import("@vladmandic/face-api/dist/face-api.esm.js");
        await (mod.tf as unknown as { ready?: () => Promise<void> }).ready?.();
        await Promise.all([
          mod.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
          mod.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL),
          mod.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
          // The steadier blink and head reader. If it cannot start, the 68-point reader below is used instead.
          loadFaceMesh(),
        ]);
        api = mod;
      })().catch((e) => {
        loading = null;
        throw e;
      });
    }
    await loading;
  },
  async analyse(video) {
    if (!api) throw new Error("The face reader is not loaded yet.");
    if (faceMeshReady()) {
      try {
        const frame = readFaceMesh(video);
        if (frame) return frame;
      } catch {
        // fall through to the 68-point reader for this picture
      }
    }
    // A lenient threshold: a phone in dim light or a slightly tilted face still counts as a face.
    const options = new api.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.3 });
    const found = await api.detectAllFaces(video, options).withFaceLandmarks(true);
    if (found.length === 0) return { faces: 0, ear: null, ratio: null, widthRatio: null, center: null };
    // Judge the biggest face; any second face makes the frame fail anyway.
    const big = [...found].sort((a, b) => b.detection.box.width - a.detection.box.width)[0]!;
    const m = measureLandmarks(big.landmarks.positions.map((p) => ({ x: p.x, y: p.y })));
    const vw = video.videoWidth || 1;
    const vh = video.videoHeight || 1;
    const box = big.detection.box;
    // The screen shows a 3:4 portrait window onto the picture (a wider picture is cropped at the sides), so
    // sizes and positions are given against that window; for an upright phone it is the whole picture.
    const shown = Math.min(vw, vh * PORTRAIT);
    const left = (vw - shown) / 2;
    return {
      faces: found.length,
      ear: m.ear,
      ratio: m.ratio,
      widthRatio: box.width / shown,
      center: { x: (box.x + box.width / 2 - left) / shown, y: (box.y + box.height / 2) / vh },
    };
  },
  async capture(video) {
    if (!api) throw new Error("The face reader is not loaded yet.");
    const options = new api.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.35 });
    const one = await api.detectSingleFace(video, options).withFaceLandmarks(true).withFaceDescriptor();
    return one ? Array.from(one.descriptor) : null;
  },
};

export function getFaceEngine(): FaceEngine {
  if (typeof window !== "undefined" && window.__faceEngine) return window.__faceEngine;
  return realEngine;
}
