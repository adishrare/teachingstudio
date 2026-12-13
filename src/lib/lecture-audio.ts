/**
 * Lecture audio in the browser (CA-19, CA-20, 5.1 Speech to text).
 *
 * - The teacher picks the input: a Bluetooth microphone paired through the operating system's
 *   Bluetooth settings appears here like any other microphone.
 * - Recording runs in parts of 10 minutes; each part is a complete compressed file (Opus at 32 kbit/s,
 *   about 2.4 MB per part, far under Groq Whisper's 25 MB) that is uploaded as soon as it ends.
 * - The screen is kept awake while recording, and a part that cannot be uploaded waits in this
 *   browser until it can.
 * - A recording made elsewhere (phone, voice recorder) can be uploaded; if it is over 24 MB it is
 *   converted here to 16 kHz mono MP3 in 10-minute parts.
 */
import { SEGMENT_SECONDS, MAX_PART_BYTES } from "./class-notes";

export interface AudioInput {
  deviceId: string;
  label: string;
  bluetooth: boolean;
}

export const supportsRecording = () =>
  typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);

/** The audio inputs, with readable names (asks for microphone permission once). */
export async function listInputs(): Promise<AudioInput[]> {
  let devices = await navigator.mediaDevices.enumerateDevices();
  if (!devices.some((d) => d.kind === "audioinput" && d.label)) {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    devices = await navigator.mediaDevices.enumerateDevices();
  }
  return devices
    .filter((d) => d.kind === "audioinput")
    .map((d, i) => ({
      deviceId: d.deviceId,
      label: d.label || `Microphone ${i + 1}`,
      bluetooth: /bluetooth|hands-?free|headset|airpods|buds|bt\b|lav|wireless|hfp|a2dp/i.test(d.label),
    }));
}

export function pickMime(): string {
  const options = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm"];
  return options.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) ?? "";
}

export interface RecorderOptions {
  deviceId?: string;
  segmentSeconds?: number;
  /** Called with each finished part; the recorder keeps running meanwhile. */
  onSegment: (blob: Blob, idx: number, offsetS: number, durationS: number) => void;
  onLevel?: (level: number) => void;
  onError?: (message: string) => void;
}

/** Records the lecture in parts. Time counts only while recording (pauses are left out). */
export class LectureRecorder {
  private stream: MediaStream | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private idx = 0;
  private partStart = 0; // recorded seconds at the start of this part
  private runningSince = 0; // performance.now() when the current run started
  private recordedBefore = 0; // seconds recorded before the current run
  private timer: ReturnType<typeof setInterval> | null = null;
  private ctx: AudioContext | null = null;
  private raf = 0;
  private wake: { release(): Promise<void> } | null = null;
  private mime = "";
  state: "idle" | "recording" | "paused" | "stopped" = "idle";

  constructor(private o: RecorderOptions) {}

  /** Seconds recorded so far. */
  elapsed(): number {
    return this.recordedBefore + (this.state === "recording" ? (performance.now() - this.runningSince) / 1000 : 0);
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(this.o.deviceId ? { deviceId: { exact: this.o.deviceId } } : {}),
        channelCount: 1,
        // The browser's own noise suppression can clip soft word beginnings and endings, which
        // Whisper then marks as unclear. Wingfold Edu cleans the audio gently before transcription
        // instead (audio-clean.ts). Automatic gain stays on: the teacher walks around the room.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });
    this.mime = pickMime();
    this.meter();
    await this.keepAwake();
    document.addEventListener("visibilitychange", this.onVisible);
    this.state = "recording";
    this.runningSince = performance.now();
    this.startPart();
    this.timer = setInterval(() => {
      if (this.state === "recording" && this.elapsed() - this.partStart >= (this.o.segmentSeconds ?? SEGMENT_SECONDS)) this.rotate();
    }, 1000);
  }

  private startPart() {
    this.chunks = [];
    const r = new MediaRecorder(this.stream!, { ...(this.mime ? { mimeType: this.mime } : {}), audioBitsPerSecond: 48000 });
    r.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    r.onerror = () => this.o.onError?.("The recording stopped unexpectedly. Check the microphone and start again.");
    r.start(5000);
    this.rec = r;
  }

  private finishPart(): Promise<void> {
    const r = this.rec;
    if (!r || r.state === "inactive") return Promise.resolve();
    const idx = this.idx++;
    const offset = this.partStart;
    const end = this.elapsed();
    this.partStart = end;
    return new Promise((resolve) => {
      r.onstop = () => {
        const blob = new Blob(this.chunks, { type: (r.mimeType || this.mime || "audio/webm").split(";")[0] });
        if (blob.size > 0) this.o.onSegment(blob, idx, +offset.toFixed(2), +(end - offset).toFixed(2));
        resolve();
      };
      r.stop();
    });
  }

  private async rotate() {
    await this.finishPart();
    if (this.state === "recording" || this.state === "paused") {
      this.startPart();
      if (this.state === "paused") this.rec?.pause();
    }
  }

  pause() {
    if (this.state !== "recording") return;
    this.recordedBefore = this.elapsed();
    this.state = "paused";
    this.rec?.pause();
  }

  resume() {
    if (this.state !== "paused") return;
    this.runningSince = performance.now();
    this.state = "recording";
    this.rec?.resume();
  }

  async stop(): Promise<void> {
    if (this.state === "idle" || this.state === "stopped") return;
    if (this.state === "recording") this.recordedBefore = this.elapsed();
    this.state = "stopped";
    if (this.timer) clearInterval(this.timer);
    await this.finishPart();
    this.stream?.getTracks().forEach((t) => t.stop());
    cancelAnimationFrame(this.raf);
    await this.ctx?.close().catch(() => undefined);
    document.removeEventListener("visibilitychange", this.onVisible);
    await this.wake?.release().catch(() => undefined);
    this.wake = null;
  }

  /** A simple level meter so the teacher can see the microphone is picking up speech. */
  private meter() {
    if (!this.o.onLevel || typeof AudioContext === "undefined") return;
    try {
      this.ctx = new AudioContext();
      const src = this.ctx.createMediaStreamSource(this.stream!);
      const an = this.ctx.createAnalyser();
      an.fftSize = 1024;
      src.connect(an);
      const buf = new Float32Array(an.fftSize);
      let last = 0;
      const tick = (t: number) => {
        if (t - last > 100) {
          an.getFloatTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += v * v;
          this.o.onLevel!(Math.min(1, Math.sqrt(sum / buf.length) * 4));
          last = t;
        }
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    } catch {
      /* the meter is optional */
    }
  }

  private async keepAwake() {
    try {
      const wl = (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
      this.wake = (await wl?.request("screen")) ?? null;
    } catch {
      /* not supported or refused: recording still works while the screen is on */
    }
  }

  private onVisible = () => {
    if (document.visibilityState === "visible" && this.state !== "stopped" && !this.wake) void this.keepAwake();
  };
}

// ---------------------------------------------------------------------------
// Parts waiting to upload (kept in this browser until they are safely stored)
// ---------------------------------------------------------------------------
export interface PendingPart {
  key: string;
  recordingId: string;
  courseId: string;
  idx: number;
  offsetS: number;
  durationS: number;
  blob: Blob;
}

function pendingDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("ts_lecture_pending", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("parts", { keyPath: "key" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function pendingDo<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await pendingDb();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction("parts", mode).objectStore("parts"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export const savePending = (p: Omit<PendingPart, "key">) => pendingDo("readwrite", (s) => s.put({ ...p, key: `${p.recordingId}:${p.idx}` }));
export const removePending = (recordingId: string, idx: number) => pendingDo("readwrite", (s) => s.delete(`${recordingId}:${idx}`));
export async function listPending(courseId: string): Promise<PendingPart[]> {
  try {
    const all = await pendingDo<PendingPart[]>("readonly", (s) => s.getAll() as IDBRequest<PendingPart[]>);
    return all.filter((p) => p.courseId === courseId);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Uploading a recording made elsewhere
// ---------------------------------------------------------------------------
export const AUDIO_ACCEPT = "audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.webm,.flac,.amr,.3gp";
export const MAX_UPLOAD_BYTES = 400 * 1024 * 1024;

export async function mediaDuration(file: Blob): Promise<number> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<number>((resolve, reject) => {
      const a = new Audio();
      a.preload = "metadata";
      a.onloadedmetadata = () => {
        if (Number.isFinite(a.duration)) resolve(a.duration);
        else {
          // Some WebM files report Infinity until the end is read.
          a.currentTime = 1e7;
          a.ontimeupdate = () => {
            a.ontimeupdate = null;
            resolve(a.duration);
          };
        }
      };
      a.onerror = () => reject(new Error("This audio file could not be read."));
      a.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** How a file will be stored: as it is (one part), or converted into parts. Pure, for tests. */
export function uploadPlan(bytes: number, seconds: number, segmentSeconds = SEGMENT_SECONDS): { convert: boolean; parts: number } {
  if (bytes <= MAX_PART_BYTES) return { convert: false, parts: 1 };
  return { convert: true, parts: Math.max(1, Math.ceil(seconds / segmentSeconds)) };
}

export { toInt16 } from "./audio-clean";
import { toInt16 } from "./audio-clean";

/**
 * Turn an uploaded recording into parts ready for Whisper. Small files go as they are; larger ones
 * are decoded at 16 kHz mono (what Whisper uses anyway) and encoded as 32 kbit/s MP3, 10 minutes a part.
 */
export async function prepareUpload(
  file: File,
  onProgress: (stage: string, fraction: number) => void
): Promise<{ blob: Blob; offsetS: number; durationS: number }[]> {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("This file is over 400 MB. Export it at a lower quality (for example MP3, 64 kbit/s) and try again.");
  const seconds = await mediaDuration(file).catch(() => 0);
  const plan = uploadPlan(file.size, seconds);
  if (!plan.convert) {
    const type = file.type || (/\.mp3$/i.test(file.name) ? "audio/mpeg" : /\.m4a$/i.test(file.name) ? "audio/mp4" : /\.wav$/i.test(file.name) ? "audio/wav" : "audio/webm");
    return [{ blob: file.slice(0, file.size, type), offsetS: 0, durationS: +seconds.toFixed(2) }];
  }

  onProgress("Reading the recording", 0);
  const rate = 16000;
  const ctx = new AudioContext({ sampleRate: rate });
  let audio: AudioBuffer;
  try {
    audio = await ctx.decodeAudioData(await file.arrayBuffer());
  } finally {
    await ctx.close().catch(() => undefined);
  }
  // Mix to mono.
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const d = audio.getChannelData(c);
    for (let i = 0; i < d.length; i++) mono[i]! += d[i]! / audio.numberOfChannels;
  }
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const per = SEGMENT_SECONDS * rate;
  const parts: { blob: Blob; offsetS: number; durationS: number }[] = [];
  const total = Math.ceil(mono.length / per);
  for (let p = 0; p < total; p++) {
    const pcm = toInt16(mono.subarray(p * per, Math.min(mono.length, (p + 1) * per)));
    const enc = new Mp3Encoder(1, rate, 32);
    const out: Uint8Array[] = [];
    const step = 1152 * 40;
    for (let i = 0; i < pcm.length; i += step) {
      const b = enc.encodeBuffer(pcm.subarray(i, i + step));
      if (b.length) out.push(new Uint8Array(b));
      if ((i / step) % 20 === 0) {
        onProgress(`Compressing part ${p + 1} of ${total}`, (p + i / pcm.length) / total);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const end = enc.flush();
    if (end.length) out.push(new Uint8Array(end));
    parts.push({ blob: new Blob(out as BlobPart[], { type: "audio/mpeg" }), offsetS: (p * per) / rate, durationS: +(pcm.length / rate).toFixed(2) });
  }
  onProgress("Compressed", 1);
  return parts;
}
