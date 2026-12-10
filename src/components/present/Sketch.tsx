"use client";

/**
 * A transparent drawing layer over the presenter: pen and eraser with mouse, touch or a stylus.
 * Strokes are kept as fractions of the screen so they survive a resize, and are redrawn from the
 * list, which also gives Undo. The strokes live in `store` (by `layer`), so a board or a slide keeps
 * its writing when the teacher goes away and comes back.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import type { Stroke } from "./boards";

export interface SketchHandle {
  undo(): void;
  clear(): void;
}

export const Sketch = forwardRef<
  SketchHandle,
  {
    layer: string;
    store: Map<string, Stroke[]>;
    /** Whether the teacher can draw now (pen or eraser chosen); otherwise the layer only shows. */
    active: boolean;
    color: string;
    size: number;
    erase: boolean;
    /** Called when a stroke is added or removed, so the toolbar can enable Undo and Clear. */
    onChange?: (count: number) => void;
  }
>(function Sketch({ layer, store, active, color, size, erase, onChange }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);

  const strokes = useCallback(() => {
    let s = store.get(layer);
    if (!s) store.set(layer, (s = []));
    return s;
  }, [store, layer]);

  const paint = useCallback(
    (s: Stroke, from = 0) => {
      const c = canvas.current;
      if (!c || !s.pts.length) return;
      const g = c.getContext("2d")!;
      const w = c.width;
      const h = c.height;
      g.save();
      g.globalCompositeOperation = s.erase ? "destination-out" : "source-over";
      g.strokeStyle = s.color;
      g.fillStyle = s.color;
      g.lineCap = "round";
      g.lineJoin = "round";
      const px = (s.size * w) / 1000 * (s.erase ? 3 : 1);
      g.lineWidth = px;
      const pt = (i: number): [number, number] => [s.pts[i]![0] * w, s.pts[i]![1] * h];
      if (s.pts.length === 1) {
        const [x, y] = pt(0);
        g.beginPath();
        g.arc(x, y, px / 2, 0, Math.PI * 2);
        g.fill();
      } else {
        g.beginPath();
        const [x0, y0] = pt(Math.max(0, from - 1));
        g.moveTo(x0, y0);
        for (let i = Math.max(1, from); i < s.pts.length; i++) {
          const [x, y] = pt(i);
          g.lineTo(x, y);
        }
        g.stroke();
      }
      g.restore();
    },
    []
  );

  const redraw = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    for (const s of strokes()) paint(s);
  }, [paint, strokes]);

  // Size the canvas to its box and redraw (also when the layer changes).
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const fit = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.max(1, Math.floor(r.width * dpr));
      c.height = Math.max(1, Math.floor(r.height * dpr));
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    onChange?.(strokes().length);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, redraw]);

  useImperativeHandle(
    ref,
    () => ({
      undo() {
        strokes().pop();
        redraw();
        onChange?.(strokes().length);
      },
      clear() {
        store.set(layer, []);
        redraw();
        onChange?.(0);
      },
    }),
    [strokes, redraw, store, layer, onChange]
  );

  const at = (e: React.PointerEvent): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };

  return (
    <canvas
      ref={canvas}
      data-sketch={layer}
      aria-label={active ? "Drawing area" : undefined}
      aria-hidden={active ? undefined : true}
      className="absolute inset-0 h-full w-full"
      style={{ touchAction: "none", pointerEvents: active ? "auto" : "none", cursor: active ? (erase ? "cell" : "crosshair") : "default" }}
      onPointerDown={(e) => {
        if (!active) return;
        e.stopPropagation();
        canvas.current!.setPointerCapture(e.pointerId);
        const s: Stroke = { color, size, erase, pts: [at(e)] };
        live.current = s;
        strokes().push(s);
        paint(s);
      }}
      onPointerMove={(e) => {
        const s = live.current;
        if (!s) return;
        const before = s.pts.length;
        // A fast stroke arrives as several events in one frame.
        const evs = (e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) as PointerEvent[];
        const r = canvas.current!.getBoundingClientRect();
        for (const ev of evs) s.pts.push([Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))]);
        paint(s, before);
      }}
      onPointerUp={() => {
        if (live.current) onChange?.(strokes().length);
        live.current = null;
      }}
      onPointerCancel={() => {
        live.current = null;
      }}
    />
  );
});
