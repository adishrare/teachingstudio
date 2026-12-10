/**
 * Where the pages of a class-note PDF end (src/components/notes/note-pdf.tsx). Pure, so it is
 * unit-tested: positions are canvas pixel rows of the note drawn as one tall picture.
 */

/** The row (in canvas pixels) to cut at: the lowest near-white row at or above `y`, searching up to `range`. */
export function cutRow(isBlank: (row: number) => boolean, y: number, range: number): number {
  for (let r = y; r > y - range && r > 0; r--) if (isBlank(r)) return r;
  return y;
}

export interface Block {
  top: number;
  bottom: number;
  /** Must not be split across pages (a figure, an equation, a table row, a box, a heading). */
  keep: boolean;
  heading: boolean;
}

/**
 * Where to end each page (in canvas pixels): at the lowest block boundary that fits, where no block
 * that must stay whole is cut and no heading is left alone at the foot of the page. When the best
 * boundary would leave more than 40% of the page empty and the block in the way may be split (a long
 * paragraph or list), `fallback(limit)` cuts between its lines instead.
 */
export function pageBreaks(total: number, pageH: number, blocks: Block[], fallback: (limit: number) => number): number[] {
  const cuts: number[] = [];
  const headings = blocks.filter((b) => b.heading);
  const body = blocks.filter((b) => !b.heading);
  const valid = (c: number) => {
    if (blocks.some((b) => b.keep && b.top < c - 1 && b.bottom > c + 1)) return false;
    // A heading must have some of its section on the same page.
    for (const h of headings) {
      if (h.top >= c || h.bottom > c + 1) continue;
      if (!body.some((b) => b.top >= h.bottom - 1 && b.bottom <= c + 1)) return false;
    }
    return true;
  };
  let y = 0;
  for (let guard = 0; total - y > pageH && guard < 500; guard++) {
    const limit = y + pageH;
    let best = -1;
    for (const b of blocks) {
      const c = Math.ceil(b.bottom) + 1;
      if (c <= y + pageH * 0.1 || c > limit || c <= best) continue;
      if (valid(c)) best = c;
    }
    const straddler = blocks.find((b) => b.top < limit && b.bottom > limit && !b.keep && !b.heading);
    if (best < 0 || (best < y + pageH * 0.6 && straddler)) {
      const f = fallback(limit);
      best = f > y + pageH * 0.3 ? f : best > 0 ? best : limit;
    }
    cuts.push(best);
    y = best;
  }
  return cuts;
}
