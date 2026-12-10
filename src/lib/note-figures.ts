/**
 * Editing the slide figures of a class note without touching its text: list them, change which figure
 * of a slide is shown (or show the whole page), reword a caption, or remove one. A slide figure is a
 * fenced block in the note:
 *
 *   ```slide
 *   {"page": "m3fa2c-p4", "figure": 2, "caption": "…", "box": [x0, y0, x1, y1]}
 *   ```
 *
 * These functions only rewrite those blocks; everything else in the note is returned unchanged.
 */
import type { Box } from "./slide-figures";

export interface NoteSlideFigure {
  /** 0-based position among the slide blocks of the note. */
  index: number;
  page: string;
  figure?: number;
  caption: string;
  box?: Box;
}

const SLIDE = /^```slide[^\n]*\n([\s\S]*?)^```[ \t]*$/gm;

function parse(body: string): Record<string, unknown> | null {
  try {
    const d = JSON.parse(body) as unknown;
    return d && typeof d === "object" && !Array.isArray(d) ? (d as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const isBox = (b: unknown): b is Box => Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === "number" && Number.isFinite(v));

/** The slide figures of a note, in order. A block whose JSON cannot be read is skipped. */
export function listSlideFigures(md: string): NoteSlideFigure[] {
  const out: NoteSlideFigure[] = [];
  let index = 0;
  for (const m of md.matchAll(SLIDE)) {
    const d = parse(m[1]!);
    const i = index++;
    if (!d) continue;
    out.push({
      index: i,
      page: String(d.page ?? ""),
      figure: d.figure === undefined || d.figure === null ? undefined : Number(d.figure),
      caption: String(d.caption ?? ""),
      box: isBox(d.box) ? d.box : undefined,
    });
  }
  return out;
}

function rewrite(md: string, index: number, fn: (d: Record<string, unknown>) => Record<string, unknown> | null): string {
  let i = 0;
  return md.replace(SLIDE, (all, body: string) => {
    if (i++ !== index) return all;
    const d = parse(body);
    if (!d) return all;
    const next = fn(d);
    return next ? "```slide\n" + JSON.stringify(next) + "\n```" : "";
  });
}

/** Show figure `n` of its page, cut to `box`; with no figure, the whole page. */
export function setSlideFigure(md: string, index: number, pick: { n: number; box: Box } | null): string {
  return rewrite(md, index, (d) => {
    const next = { ...d };
    if (pick) {
      next.figure = pick.n;
      next.box = pick.box;
    } else {
      delete next.figure;
      delete next.box;
    }
    return next;
  });
}

export function setSlideCaption(md: string, index: number, caption: string): string {
  return rewrite(md, index, (d) => ({ ...d, caption: caption.replace(/\s+/g, " ").trim().slice(0, 300) }));
}

/** Remove the figure and the blank line it leaves behind. */
export function removeSlideFigure(md: string, index: number): string {
  return rewrite(md, index, () => null).replace(/\n{3,}/g, "\n\n");
}
