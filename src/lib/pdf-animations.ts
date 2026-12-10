/**
 * Animations inside a PDF made with the LaTeX `animate` package (the ones that only play in Adobe
 * Acrobat), found and played in the presenter.
 *
 * `animate` stores an animation as a row of hidden button widgets ("0.0", "0.1", … one per frame,
 * each holding the frame as a drawing) beside a visible widget ("anm0") that Acrobat's JavaScript
 * swaps the frames into. Browsers do not run that JavaScript, so we read the structure ourselves:
 * where the animation sits on the page, its frames, its speed and whether it loops, from the script.
 * The frames are put on extra pages of a copy of the file (never saved or sent anywhere) so that
 * pdf.js can draw each one to a picture.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, PDFHexString, decodePDFRawStream } from "pdf-lib";

export interface PdfAnimation {
  /** The widget name in the file, "anm0". */
  id: string;
  /** 1-based page of the original file. */
  page: number;
  /** Where it sits on the page, in PDF units: [x0, y0, x1, y1], origin bottom-left. */
  rect: [number, number, number, number];
  fps: number;
  loop: boolean;
  /** Plays forward then backward. */
  palindrome: boolean;
  /** Starts by itself (the author asked for autoplay). */
  autoplay: boolean;
  /** 1-based page numbers, in the frame file, of the frames in order. */
  framePages: number[];
}

export interface AnimationScan {
  animations: PdfAnimation[];
  /** A copy of the file with each frame on its own extra page; null when there is no animation. */
  frameFile: Uint8Array | null;
}

export interface AnimateScript {
  fps: number;
  loop: boolean;
  palindrome: boolean;
  autoplay: boolean;
}

/** Speed and behaviour from the JavaScript the `animate` package writes (the page-open script). */
export function parseAnimateScript(js: string, n: string): AnimateScript | null {
  const fps = js.match(new RegExp(`a${n}_fps=([0-9.]+)`));
  if (!fps) return null;
  const f = Number(fps[1]);
  return {
    fps: Number.isFinite(f) && f > 0 ? Math.min(60, f) : 12,
    loop: new RegExp(`a${n}_seekFrame\\(0\\);a${n}_setFps\\(`).test(js),
    palindrome: new RegExp(`a${n}_seekFrame\\(a${n}_idx-1\\);a${n}_playLeft\\(\\)`).test(js),
    autoplay: new RegExp(`if\\(a${n}_playsRight\\)\\{a${n}_playFwd\\(\\);\\}`).test(js),
  };
}

const num = (v: unknown) => (v instanceof PDFNumber ? v.asNumber() : NaN);

function text(v: unknown): string {
  if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
  if (v instanceof PDFRawStream) return new TextDecoder("latin1").decode(decodePDFRawStream(v).decode());
  if (v instanceof PDFStream) return "";
  return "";
}

/** Find the animations of a PDF and build the file of frames. Never throws: a file we cannot read has none. */
export async function scanAnimations(bytes: Uint8Array): Promise<AnimationScan> {
  const none: AnimationScan = { animations: [], frameFile: null };
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
    const ctx = doc.context;
    const pages = doc.getPages();
    type Found = { page: number; id: string; rect: [number, number, number, number]; frames: { k: number; ref: PDFRef; bbox: number[] }[]; js: string };
    const found: Found[] = [];

    pages.forEach((pg, pi) => {
      const annots = pg.node.Annots();
      if (!annots) return;
      const byName = new Map<string, PDFDict>();
      let js = "";
      for (let i = 0; i < annots.size(); i++) {
        const a = annots.lookupMaybe(i, PDFDict);
        if (!a) continue;
        const t = a.lookupMaybe(PDFName.of("T"), PDFString, PDFHexString);
        if (t) byName.set(t.decodeText(), a);
        const aa = a.lookupMaybe(PDFName.of("AA"), PDFDict);
        if (aa) for (const k of ["PO", "PV"]) {
          const action = aa.lookupMaybe(PDFName.of(k), PDFDict);
          const s = action?.lookup(PDFName.of("JS"));
          if (s && !js.includes(text(s).slice(0, 80))) js += "\n" + text(s);
        }
      }
      for (const [name, widget] of byName) {
        const m = name.match(/^anm(\d+)$/);
        if (!m) continue;
        const r = widget.lookupMaybe(PDFName.of("Rect"), PDFArray);
        const rect = r ? ([0, 1, 2, 3].map((i) => num(r.lookup(i))) as [number, number, number, number]) : null;
        if (!rect || rect.some((v) => !Number.isFinite(v))) continue;
        const frames: Found["frames"] = [];
        for (let k = 0; ; k++) {
          const fw = byName.get(`${m[1]}.${k}`);
          if (!fw) break;
          const ap = fw.lookupMaybe(PDFName.of("AP"), PDFDict);
          const ref = ap?.get(PDFName.of("N"));
          const stream = ap?.lookupMaybe(PDFName.of("N"), PDFStream);
          if (!(ref instanceof PDFRef) || !stream) break;
          const bb = stream.dict.lookupMaybe(PDFName.of("BBox"), PDFArray);
          const bbox = bb ? [0, 1, 2, 3].map((i) => num(bb.lookup(i))) : [0, 0, rect[2] - rect[0], rect[3] - rect[1]];
          frames.push({ k, ref, bbox });
        }
        if (frames.length >= 2) found.push({ page: pi + 1, id: name, rect, frames, js });
      }
    });
    if (!found.length) return none;

    const animations: PdfAnimation[] = [];
    for (const f of found) {
      const n = f.id.replace("anm", "");
      const s = parseAnimateScript(f.js, n) ?? { fps: 12, loop: true, palindrome: false, autoplay: true };
      const framePages: number[] = [];
      for (const fr of f.frames) {
        const [x0, y0, x1, y1] = fr.bbox as [number, number, number, number];
        const page = doc.addPage([Math.max(1, x1 - x0), Math.max(1, y1 - y0)]);
        page.node.set(PDFName.of("MediaBox"), ctx.obj([x0, y0, x1, y1]));
        page.node.set(PDFName.of("Resources"), ctx.obj({ XObject: { Fm0: fr.ref } }));
        page.node.set(PDFName.of("Contents"), ctx.register(ctx.stream("/Fm0 Do")));
        framePages.push(doc.getPageCount());
      }
      animations.push({ id: f.id, page: f.page, rect: f.rect, ...s, framePages });
    }
    return { animations, frameFile: await doc.save({ useObjectStreams: false }) };
  } catch {
    return none;
  }
}

/** Which frame to show `t` seconds after the animation started, for forward, looping or back-and-forth play. */
export function frameAt(a: Pick<PdfAnimation, "fps" | "loop" | "palindrome">, count: number, t: number): number {
  if (count < 2) return 0;
  const step = Math.floor(Math.max(0, t) * a.fps);
  if (a.palindrome) {
    const cycle = 2 * (count - 1);
    const i = a.loop ? step % cycle : Math.min(step, cycle);
    return i < count ? i : cycle - i;
  }
  return a.loop ? step % count : Math.min(step, count - 1);
}
