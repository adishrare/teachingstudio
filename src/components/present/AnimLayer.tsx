"use client";

/**
 * One animation of a PDF page, played over the slide at the place it has in the PDF. The frames are
 * drawn once (from the frame file, see pdf-animations.ts) at the size they are shown, kept as
 * pictures, and swapped at the animation's own speed. It never takes mouse clicks, so a click on the
 * slide still turns the page.
 */
import { useEffect, useRef, useState } from "react";
import { frameAt, type PdfAnimation } from "@/lib/pdf-animations";

type FrameDoc = import("pdfjs-dist").PDFDocumentProxy;

export function AnimLayer({
  anim,
  view,
  frames,
  cache,
  play,
}: {
  anim: PdfAnimation;
  /** The slide's own box, [x0, y0, x1, y1] in PDF units. */
  view: number[];
  frames: FrameDoc;
  /** Drawn frames kept between visits to the page: "id:width" → pictures. */
  cache: Map<string, ImageBitmap[]>;
  play: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [bitmaps, setBitmaps] = useState<ImageBitmap[] | null>(null);
  const playRef = useRef(play);
  playRef.current = play;
  const [vw, vh] = [view[2]! - view[0]!, view[3]! - view[1]!];
  const style = {
    left: `${(((anim.rect[0] - view[0]!) / vw) * 100).toFixed(3)}%`,
    top: `${(((view[3]! - anim.rect[3]) / vh) * 100).toFixed(3)}%`,
    width: `${(((anim.rect[2] - anim.rect[0]) / vw) * 100).toFixed(3)}%`,
    height: `${(((anim.rect[3] - anim.rect[1]) / vh) * 100).toFixed(3)}%`,
  };

  // Draw the frames at the size they are shown.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    let live = true;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.min(1600, Math.max(64, Math.round(c.getBoundingClientRect().width * dpr)));
    const key = `${anim.id}:${Math.round(w / 100)}`;
    const hit = cache.get(key);
    if (hit) {
      setBitmaps(hit);
      return;
    }
    (async () => {
      const out: ImageBitmap[] = [];
      for (const n of anim.framePages) {
        const p = await frames.getPage(n);
        const scale = w / (p.view[2]! - p.view[0]!);
        const vp = p.getViewport({ scale });
        const off = document.createElement("canvas");
        off.width = Math.max(1, Math.floor(vp.width));
        off.height = Math.max(1, Math.floor(vp.height));
        await p.render({ canvas: off, canvasContext: off.getContext("2d")!, viewport: vp }).promise;
        if (!live) return;
        out.push(await createImageBitmap(off));
        if (out.length === 1) setBitmaps([out[0]!]); // the first frame at once
      }
      if (!live) return;
      cache.set(key, out);
      setBitmaps(out);
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [anim, frames, cache]);

  // Play: time moves only while `play` is on, so pausing holds the frame.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !bitmaps?.length) return;
    c.width = bitmaps[0]!.width;
    c.height = bitmaps[0]!.height;
    const g = c.getContext("2d")!;
    let raf = 0;
    let last = performance.now();
    let t = 0;
    let shown = -1;
    const tick = (now: number) => {
      if (playRef.current) t += (now - last) / 1000;
      last = now;
      const i = Math.min(frameAt(anim, anim.framePages.length, t), bitmaps.length - 1);
      if (i !== shown && bitmaps[i]) {
        g.clearRect(0, 0, c.width, c.height);
        g.drawImage(bitmaps[i]!, 0, 0, c.width, c.height);
        shown = i;
        c.dataset.frame = String(i);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [bitmaps, anim]);

  return <canvas ref={canvas} data-animation={anim.id} aria-hidden="true" className="pointer-events-none absolute" style={style} />;
}
