/**
 * Speech clean-up before transcription (5.1): a lecture recorded in a classroom carries fan and
 * projector hum, room boom and a voice whose loudness changes as the teacher walks. Whisper copes
 * better with a steady, band-limited voice. Everything here is plain arithmetic on 16 kHz mono
 * samples, so it runs in any browser and in unit tests.
 *
 * Steps, each gentle so speech is never cut:
 *   1. remove DC, rumble and 50 Hz mains hum (a notch at 50 Hz and two cascaded high-pass filters at
 *      100 Hz, 24 dB/octave; voice fundamentals are above that);
 *   2. remove hiss above 7 kHz (low-pass; speech information for recognition is below it);
 *   3. lift the consonant band around 2.5 kHz by 3 dB (clarity of t/s/k sounds);
 *   4. a soft downward expander: frames near the noise floor are lowered by up to 9 dB, never muted;
 *   5. slow levelling towards a steady speech loudness (max +18 dB, so a distant voice comes up);
 *   6. a peak limiter so nothing clips.
 */

export const STT_RATE = 16000;

type Coeffs = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** RBJ audio-EQ-cookbook biquads. */
export function biquad(kind: "highpass" | "lowpass" | "peak" | "notch", f: number, q: number, rate = STT_RATE, gainDb = 0): Coeffs {
  const w = (2 * Math.PI * f) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (kind === "highpass") {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (kind === "lowpass") {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (kind === "notch") {
    b0 = 1; b1 = -2 * cos; b2 = 1;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    const A = Math.pow(10, gainDb / 40);
    b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Filter in place (direct form I). */
export function applyBiquad(x: Float32Array, c: Coeffs): Float32Array {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const x0 = x[i]!;
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    x[i] = y0;
  }
  return x;
}

/** RMS of each 20 ms frame. */
export function frameRms(x: Float32Array, rate = STT_RATE, frameS = 0.02): Float32Array {
  const n = Math.max(1, Math.round(rate * frameS));
  const out = new Float32Array(Math.ceil(x.length / n));
  for (let f = 0; f < out.length; f++) {
    let s = 0;
    const end = Math.min(x.length, (f + 1) * n);
    for (let i = f * n; i < end; i++) s += x[i]! * x[i]!;
    out[f] = Math.sqrt(s / Math.max(1, end - f * n));
  }
  return out;
}

function percentile(a: Float32Array, p: number): number {
  const sorted = Float32Array.from(a).sort();
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))] ?? 0;
}

const dbToGain = (db: number) => Math.pow(10, db / 20);

/**
 * Per-frame gain, smoothed (fast to open, slow to close) and applied sample by sample with linear
 * interpolation, so there are no clicks or "pumping".
 */
function applyFrameGains(x: Float32Array, gains: Float32Array, rate: number, frameS = 0.02): void {
  const n = Math.max(1, Math.round(rate * frameS));
  for (let f = 0; f < gains.length; f++) {
    const g0 = gains[f]!;
    const g1 = gains[f + 1] ?? g0;
    const end = Math.min(x.length, (f + 1) * n);
    for (let i = f * n; i < end; i++) x[i]! *= g0 + ((g1 - g0) * (i - f * n)) / n;
  }
}

function smooth(target: Float32Array, attack: number, release: number): Float32Array {
  const out = new Float32Array(target.length);
  let g = target[0] ?? 1;
  for (let i = 0; i < target.length; i++) {
    const t = target[i]!;
    g += (t - g) * (t > g ? attack : release);
    out[i] = g;
  }
  return out;
}

export interface CleanReport {
  noiseDb: number;
  speechDb: number;
  /** Speech above noise, in dB, before cleaning. */
  snrDb: number;
}

/** Clean 16 kHz mono speech. Returns a new array; the input is not changed. */
export function cleanSpeech(input: Float32Array, rate = STT_RATE): { samples: Float32Array; report: CleanReport } {
  const x = Float32Array.from(input);
  if (x.length < rate / 10) return { samples: x, report: { noiseDb: -120, speechDb: -120, snrDb: 0 } };

  // 1–3: band-limit to the speech range and lift the consonants a little.
  applyBiquad(x, biquad("notch", 50, 8, rate));
  applyBiquad(x, biquad("highpass", 100, 0.541, rate));
  applyBiquad(x, biquad("highpass", 100, 1.307, rate));
  applyBiquad(x, biquad("lowpass", 7000, 0.707, rate));
  applyBiquad(x, biquad("peak", 2500, 1.0, rate, 3));

  const rms = frameRms(x, rate);
  const floor = Math.max(1e-5, percentile(rms, 0.1));
  const speech = Math.max(floor, percentile(rms, 0.9));
  const toDb = (v: number) => 20 * Math.log10(Math.max(1e-6, v));
  const report = { noiseDb: toDb(floor), speechDb: toDb(speech), snrDb: toDb(speech) - toDb(floor) };

  // Speech frames: clearly above the noise floor. With no clear floor (steady sound throughout),
  // every frame counts as speech and the expander is skipped.
  const hasFloor = report.snrDb >= 10;
  const isSpeech = (f: number) => !hasFloor || toDb(rms[f]!) > toDb(floor) + 10;

  // 4: soft expander. Frames within 6 dB of the floor go down by up to 9 dB, never to silence.
  if (hasFloor) {
    const expand = new Float32Array(rms.length);
    for (let f = 0; f < rms.length; f++) {
      const over = toDb(rms[f]!) - toDb(floor);
      expand[f] = over >= 6 ? 1 : dbToGain(-9 * (1 - Math.max(0, over) / 6));
    }
    applyFrameGains(x, smooth(expand, 0.6, 0.08), rate);
  }

  // 5: slow levelling of speech towards -20 dBFS (at most +18 dB, at most -10 dB). The speech level is
  // the 80th percentile of speech frames in a 3-second window, worked out every half second, so a
  // word's fading tail or a short cough does not swing the gain; between sentences it is held.
  const target = dbToGain(-20);
  const BLOCK = 25; // frames = 0.5 s
  const HALF = 75; // frames = 1.5 s each side
  const blocks = Math.ceil(rms.length / BLOCK);
  const liftB = new Float32Array(blocks).fill(NaN);
  for (let b = 0; b < blocks; b++) {
    const centre = b * BLOCK + BLOCK / 2;
    const vals: number[] = [];
    for (let f = Math.max(0, Math.floor(centre - HALF)); f < Math.min(rms.length, Math.ceil(centre + HALF)); f++) if (isSpeech(f)) vals.push(rms[f]!);
    if (vals.length < 10) continue;
    vals.sort((p, q) => p - q);
    const lvl = vals[Math.floor(0.8 * (vals.length - 1))]!;
    liftB[b] = Math.min(dbToGain(18), Math.max(dbToGain(-10), target / Math.max(1e-6, lvl)));
  }
  let held = liftB.find((v) => !Number.isNaN(v)) ?? 1;
  const lift = new Float32Array(rms.length);
  for (let f = 0; f < rms.length; f++) {
    const v = liftB[Math.floor(f / BLOCK)]!;
    if (!Number.isNaN(v)) held = v;
    lift[f] = held;
  }
  applyFrameGains(x, smooth(lift, 0.02, 0.3), rate);

  // 6: peak limiter.
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!));
  if (peak > 0.97) {
    const k = 0.97 / peak;
    for (let i = 0; i < x.length; i++) {
      const v = x[i]! * k;
      x[i] = Math.abs(v) > 0.9 ? Math.sign(v) * (0.9 + 0.07 * Math.tanh((Math.abs(v) - 0.9) / 0.07)) : v;
    }
  }
  return { samples: x, report };
}

/**
 * Cut points for services that take short requests (≤ maxS seconds): each cut is placed at the
 * quietest 20 ms frame between minS and maxS, so words are not split.
 */
export function splitAtPauses(x: Float32Array, rate = STT_RATE, maxS = 28, minS = 18): { start: number; end: number }[] {
  const rms = frameRms(x, rate);
  const frame = Math.round(rate * 0.02);
  const out: { start: number; end: number }[] = [];
  let start = 0;
  while (start < x.length) {
    if (x.length - start <= maxS * rate) {
      out.push({ start, end: x.length });
      break;
    }
    const lo = Math.floor((start + minS * rate) / frame);
    const hi = Math.floor((start + maxS * rate) / frame);
    let best = hi;
    for (let f = lo; f <= hi && f < rms.length; f++) if (rms[f]! < rms[best]!) best = f;
    const end = Math.min(x.length, best * frame);
    out.push({ start, end });
    start = end;
  }
  return out;
}

/** Decode any audio the browser can play to 16 kHz mono. */
export async function decodeMono16k(blob: Blob): Promise<Float32Array> {
  const ctx = new AudioContext({ sampleRate: STT_RATE });
  try {
    const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
    const mono = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const d = audio.getChannelData(c);
      for (let i = 0; i < d.length; i++) mono[i]! += d[i]! / audio.numberOfChannels;
    }
    return mono;
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/** Float samples → 16-bit PCM. */
export function toInt16(f: Float32Array): Int16Array {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) {
    const v = Math.max(-1, Math.min(1, f[i]!));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
}

/** 16 kHz mono MP3 (lamejs, loaded only when needed). Yields to the page now and then. */
export async function encodeMp3(x: Float32Array, kbps = 48, rate = STT_RATE, onProgress?: (fraction: number) => void): Promise<Blob> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const pcm = toInt16(x);
  const enc = new Mp3Encoder(1, rate, kbps);
  const out: Uint8Array[] = [];
  const step = 1152 * 40;
  for (let i = 0; i < pcm.length; i += step) {
    const b = enc.encodeBuffer(pcm.subarray(i, i + step));
    if (b.length) out.push(new Uint8Array(b));
    if ((i / step) % 20 === 0) {
      onProgress?.(i / pcm.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const end = enc.flush();
  if (end.length) out.push(new Uint8Array(end));
  return new Blob(out as BlobPart[], { type: "audio/mpeg" });
}
