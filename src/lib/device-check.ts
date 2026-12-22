/** Camera and microphone check before an online test. Both must work; one without the other is not enough. */
export type DeviceKind = "camera" | "microphone";

/** A plain-words reason for a getUserMedia failure. */
export function deviceProblem(kind: DeviceKind, name: string | undefined): string {
  const what = kind === "camera" ? "camera" : "microphone";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return `No ${what} was found on this device. You cannot take the test without one.`;
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") return `The ${what} is blocked. Allow the ${what} for this site in the browser (the lock icon beside the address), then press Check again.`;
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") return `The ${what} is in use by another app or window. Close it and press Check again.`;
  return `The ${what} could not be started. Press Check again.`;
}

export interface DeviceResult { ok: boolean; video?: MediaStream; audio?: MediaStream; cameraProblem?: string; micProblem?: string }

/** Ask for the camera, then the microphone, separately so each problem is named. Streams are returned live; the caller stops them. */
export async function checkDevices(): Promise<DeviceResult> {
  const md = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (!md?.getUserMedia) return { ok: false, cameraProblem: "This browser cannot use the camera. Open the test in Chrome or Edge.", micProblem: "This browser cannot use the microphone." };
  const out: DeviceResult = { ok: false };
  try { out.video = await md.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }); } catch (e) { out.cameraProblem = deviceProblem("camera", (e as { name?: string })?.name); }
  try { out.audio = await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false }, video: false }); } catch (e) { out.micProblem = deviceProblem("microphone", (e as { name?: string })?.name); }
  const live = (s?: MediaStream, t: "video" | "audio" = "video") => !!s && s.getTracks().some((x) => x.kind === t && x.readyState === "live");
  out.ok = live(out.video, "video") && live(out.audio, "audio");
  return out;
}
export const stopStream = (s?: MediaStream | null) => s?.getTracks().forEach((t) => t.stop());
