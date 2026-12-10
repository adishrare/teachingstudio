/**
 * Figures on the slides and PDFs shown in class, found automatically so a class note can show the
 * figure itself (cropped from its slide) instead of the whole slide.
 *
 *  - PDF: pdf.js's drawing operations give where each picture and each drawn shape lands on the page.
 *    Shapes close together are merged into one drawing; slide backgrounds, rules, underlines and
 *    template decorations (the same box on many pages: logos, header bars) are dropped; text labels
 *    that touch a figure are pulled into its box.
 *  - PPTX: the pictures on each slide (with their position) from ppt/slides/slideN.xml.
 *
 * Boxes are fractions of the page, [x0, y0, x1, y1] from the top-left corner. Each page keeps at most
 * MAX_PER_PAGE figures, largest first, numbered 1, 2, … in reading order. The AI is told what each
 * figure is near ("words") and where it is, and refers to it as {"page": "m3fa2c-p4", "figure": 2};
 * the box itself is written into the note, so the note shows the same crop later.
 */
import type { MaterialItem, WorkspaceState } from "./store";

export type Box = [number, number, number, number];

export interface SlideFigure {
  /** 1-based, in reading order on its page. */
  n: number;
  box: Box;
  kind: "image" | "drawing";
  /** Text inside or touching the figure (labels, a "Fig. 2 …" caption), at most 140 characters. */
  words: string;
}

export interface RawMark {
  box: Box;
  kind: "image" | "drawing";
  /** How many marks were merged into this one (1 when not merged). */
  count?: number;
}

export interface TextMark {
  box: Box;
  text: string;
}

export const MAX_PER_PAGE = 4;
const MAX_TOTAL = 120;

// ---------------------------------------------------------------------------------------------
// Pure geometry (unit-tested)
// ---------------------------------------------------------------------------------------------

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const area = (b: Box) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const union = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const grow = (b: Box, d: number): Box => [b[0] - d, b[1] - d, b[2] + d, b[3] + d];
const touches = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const inter = (a: Box, b: Box) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
export const iou = (a: Box, b: Box) => {
  const i = inter(a, b);
  return i ? i / (area(a) + area(b) - i) : 0;
};
const round3 = (b: Box): Box => b.map((v) => Math.round(clamp01(v) * 1000) / 1000) as Box;

/** A mark that is page furniture, not a figure: the page background, a thin rule or underline, a dot. */
export function isFurniture(m: RawMark): boolean {
  const w = m.box[2] - m.box[0];
  const h = m.box[3] - m.box[1];
  if (w <= 0 || h <= 0) return true;
  if (area(m.box) > 0.82) return true; // background, full-slide frame
  if (m.kind === "image") return w < 0.04 || h < 0.04; // bullets, icons
  return false; // small drawn shapes may belong to a diagram; judged after merging
}

/**
 * Marks drawn at (nearly) the same place on many pages are the template: logos, header bars, footers.
 * `pages` holds each page's marks; a box repeating on at least 40% of pages (and 3 pages) is dropped.
 */
export function dropRepeated(pages: RawMark[][]): RawMark[][] {
  if (pages.length < 4) return pages;
  const need = Math.max(3, Math.ceil(pages.length * 0.4));
  return pages.map((marks, pi) =>
    marks.filter((m) => {
      let seen = 0;
      for (let q = 0; q < pages.length && seen < need; q++) {
        if (q === pi) {
          seen++;
          continue;
        }
        if (pages[q]!.some((o) => iou(o.box, m.box) > 0.9)) seen++;
      }
      return seen < need;
    })
  );
}

/** Merge marks that touch (within `gap` of the page) into groups; repeat until nothing changes. */
export function mergeMarks(marks: RawMark[], gap = 0.015): RawMark[] {
  let groups: RawMark[] = marks.map((m) => ({ ...m, box: [...m.box] as Box, count: m.count ?? 1 }));
  for (let changed = true; changed; ) {
    changed = false;
    const out: RawMark[] = [];
    for (const g of groups) {
      const hit = out.find((o) => touches(grow(o.box, gap), g.box));
      if (hit) {
        hit.box = union(hit.box, g.box);
        hit.count = (hit.count ?? 1) + (g.count ?? 1);
        if (g.kind === "image") hit.kind = "image";
        changed = true;
      } else out.push(g);
    }
    groups = out;
  }
  return groups;
}

/** Whether a merged group is big enough to be a figure (not a bullet glyph, a rule or a table line). */
export function isFigureSized(m: RawMark): boolean {
  const w = m.box[2] - m.box[0];
  const h = m.box[3] - m.box[1];
  if (area(m.box) > 0.82) return false;
  if (m.kind === "image") return area(m.box) >= 0.012 && w >= 0.06 && h >= 0.06;
  return area(m.box) >= 0.025 && w >= 0.1 && h >= 0.08;
}

/** "right half, upper", "centre", "left, lower" — for the AI, so it can match "this diagram on the right". */
export function where(b: Box): string {
  const cx = (b[0] + b[2]) / 2;
  const cy = (b[1] + b[3]) / 2;
  const h = cx < 0.4 ? "left" : cx > 0.6 ? "right" : "centre";
  const v = cy < 0.38 ? "upper" : cy > 0.62 ? "lower" : "";
  return [h, v].filter(Boolean).join(", ");
}

/**
 * One page's figures from its raw marks and text: drop furniture, merge, keep figure-sized groups,
 * pull touching text labels into each box, keep the largest MAX_PER_PAGE, number them in reading order.
 */
export function pageFigures(marks: RawMark[], text: TextMark[]): SlideFigure[] {
  const textIn = (b: Box) => text.reduce((n, t) => n + inter(t.box, b), 0) / Math.max(1e-6, area(b));
  let groups = mergeMarks(marks.filter((m) => !isFurniture(m)))
    .filter(isFigureSized)
    // A lone shape is a coloured band or a text box, and a shape mostly covered by text is a text box
    // with a background: neither is a figure. A real drawing has many strokes and a few labels.
    .filter((g) => g.kind === "image" || ((g.count ?? 1) > 1 || area(g.box) >= 0.05) && textIn(g.box) < 0.3);
  // A drawing that covers a picture (arrows and labels over a photo) is one figure.
  groups = mergeMarks(groups, 0.005);
  groups.sort((a, b) => area(b.box) - area(a.box));
  groups = groups.slice(0, MAX_PER_PAGE);

  const out = groups.map((g) => {
    let box = g.box;
    const words: string[] = [];
    // Labels inside the figure or touching its edge (axis names, component values, its caption).
    for (const t of text) {
      const inside = inter(t.box, box) / Math.max(1e-6, area(t.box)) > 0.5;
      const near = touches(grow(box, 0.012), t.box) && t.box[2] - t.box[0] < 0.6 && !/^\s*fig(ure)?\.?\s*\d/i.test(t.text);
      if (inside || near) {
        if (near && !inside && t.box[2] - t.box[0] < (box[2] - box[0]) * 1.3) box = union(box, t.box);
        words.push(t.text);
      }
    }
    // Below the figure: a caption line starting "Fig". It tells the AI what the figure is, but stays
    // out of the crop: the note gives every figure its own numbered caption.
    const cap: TextMark | undefined = text.find((t) => /^\s*fig(ure)?\.?\s*\d/i.test(t.text) && t.box[1] >= box[3] - 0.03 && t.box[1] - box[3] < 0.08 && t.box[0] < box[2] && t.box[2] > box[0]);
    if (cap) {
      if (!words.includes(cap.text)) words.push(cap.text);
    }
    let out = grow(box, 0.01);
    if (cap && out[3] > cap.box[1] - 0.004) out = [out[0], out[1], out[2], Math.max(box[1] + 0.02, cap.box[1] - 0.004)];
    return { kind: g.kind, box: round3(out), words: words.join(" ").replace(/\s+/g, " ").trim().slice(0, 140) };
  });
  // Reading order: top to bottom, then left to right (rows within 8% of the page).
  out.sort((a, b) => (Math.abs(a.box[1] - b.box[1]) < 0.08 ? a.box[0] - b.box[0] : a.box[1] - b.box[1]));
  return out.map((f, i) => ({ n: i + 1, ...f }));
}

/** One line per figure for the AI: `#2 drawing, right half (38% of the slide): "Vs R1 C Fig. 3 RC circuit"`. */
export function figureLines(figs: SlideFigure[]): string {
  return figs
    .map((f) => {
      const pct = Math.round(area(f.box) * 100);
      return `#${f.n} ${f.kind === "image" ? "picture" : "drawing"}, ${where(f.box)} (${pct}% of the page)${f.words ? `: "${f.words.replace(/"/g, "'")}"` : ""}`;
    })
    .join("; ");
}

// ---------------------------------------------------------------------------------------------
// PDF (browser: pdf.js)
// ---------------------------------------------------------------------------------------------

type Mat = [number, number, number, number, number, number];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** A user-space rectangle under matrix `m`, as a page-fraction box (viewport `vt`, size w × h). */
function toBox(m: Mat, vt: Mat, w: number, h: number, x0: number, y0: number, x1: number, y1: number): Box {
  const full = mul(vt, m);
  const pts = [apply(full, x0, y0), apply(full, x1, y0), apply(full, x0, y1), apply(full, x1, y1)];
  const xs = pts.map((p) => p[0] / w);
  const ys = pts.map((p) => p[1] / h);
  return [clamp01(Math.min(...xs)), clamp01(Math.min(...ys)), clamp01(Math.max(...xs)), clamp01(Math.max(...ys))];
}

async function loadPdf(blob: Blob) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
  } as Parameters<typeof pdfjs.getDocument>[0]).promise;
  return { pdfjs, doc };
}

/** Raw marks and text of every page (at most `maxPages`) of a PDF. */
export async function pdfMarks(blob: Blob, maxPages = 120): Promise<{ marks: RawMark[][]; text: TextMark[][] }> {
  const { pdfjs, doc } = await loadPdf(blob);
  const OPS = pdfjs.OPS as Record<string, number>;
  const paintOps = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].filter((x) => x !== undefined));
  const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat].filter((x) => x !== undefined));
  const marks: RawMark[][] = [];
  const text: TextMark[][] = [];
  try {
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const vt = vp.transform as Mat;
      const ops = await page.getOperatorList();
      const pm: RawMark[] = [];
      let ctm: Mat = [1, 0, 0, 1, 0, 0];
      const stack: Mat[] = [];
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i]!;
        const args = ops.argsArray[i] as unknown[];
        if (fn === OPS.save) stack.push(ctm);
        else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
        else if (fn === OPS.transform) ctm = mul(ctm, args as unknown as Mat);
        else if (fn === OPS.paintFormXObjectBegin) {
          stack.push(ctm);
          const m = args?.[0] as Mat | undefined;
          if (m && m.length === 6) ctm = mul(ctm, Array.from(m) as Mat);
        } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
        else if (imageOps.has(fn)) pm.push({ kind: "image", box: toBox(ctm, vt, vp.width, vp.height, 0, 0, 1, 1) });
        else if (fn === OPS.constructPath) {
          // [paint op, path data, [minX, minY, maxX, maxY]]; a path that only clips is not drawn.
          const op = args?.[0] as number;
          const mm = args?.[2] as ArrayLike<number> | null | undefined;
          if (!paintOps.has(op) || !mm || mm.length < 4 || !Number.isFinite(mm[0]!)) continue;
          pm.push({ kind: "drawing", box: toBox(ctm, vt, vp.width, vp.height, mm[0]!, mm[1]!, mm[2]!, mm[3]!) });
        }
        if (pm.length > 4000) break; // a page of thousands of shapes (a dense plot) is plenty
      }
      marks.push(pm);
      const tc = await page.getTextContent();
      const tm: TextMark[] = [];
      for (const it of tc.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
        const s = (it.str ?? "").trim();
        if (!s || !it.transform) continue;
        const t = it.transform as Mat;
        const fh = it.height || Math.hypot(t[2], t[3]) || 10;
        const b = toBox([1, 0, 0, 1, 0, 0], vt, vp.width, vp.height, t[4], t[5] - fh * 0.2, t[4] + (it.width ?? 0), t[5] + fh * 0.9);
        tm.push({ box: b, text: s });
      }
      text.push(tm);
      page.cleanup();
    }
  } finally {
    void doc.cleanup?.();
    void (doc as unknown as { loadingTask?: { destroy(): Promise<void> } }).loadingTask?.destroy();
  }
  return { marks, text };
}

export async function pdfFigures(blob: Blob): Promise<SlideFigure[][]> {
  const { marks, text } = await pdfMarks(blob);
  const kept = dropRepeated(marks.map((m) => m.filter((x) => !isFurniture(x))));
  return kept.map((m, i) => pageFigures(m, text[i] ?? []));
}

// ---------------------------------------------------------------------------------------------
// PPTX (browser: JSZip)
// ---------------------------------------------------------------------------------------------

const SHOWABLE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;

export interface PptxPicture {
  box: Box;
  media: string;
}

const num = (s: string | undefined) => (s === undefined ? NaN : Number(s));

/**
 * The pictures of one slide's XML with their boxes. Group shapes are followed (their child offset and
 * extent map the children onto the slide). `rels` maps relationship ids to media paths.
 */
export function pptxSlidePictures(xml: string, rels: Record<string, string>, slideW: number, slideH: number): PptxPicture[] {
  const out: PptxPicture[] = [];
  type Tf = { ox: number; oy: number; sx: number; sy: number };
  const walk = (frag: string, tf: Tf) => {
    // Top-level children of this fragment: groups (recurse) and pictures.
    let i = 0;
    while (i < frag.length) {
      const g = frag.indexOf("<p:grpSp>", i);
      const pic = frag.indexOf("<p:pic>", i);
      if (g < 0 && pic < 0) break;
      if (g >= 0 && (pic < 0 || g < pic)) {
        const end = matchingClose(frag, g, "p:grpSp");
        const body = frag.slice(g + 9, end);
        const x = body.match(/<a:xfrm[^>]*>([\s\S]*?)<\/a:xfrm>/)?.[1] ?? "";
        const off = x.match(/<a:off x="(-?\d+)" y="(-?\d+)"/);
        const ext = x.match(/<a:ext cx="(\d+)" cy="(\d+)"/);
        const choff = x.match(/<a:chOff x="(-?\d+)" y="(-?\d+)"/);
        const chext = x.match(/<a:chExt cx="(\d+)" cy="(\d+)"/);
        let inner = tf;
        if (off && ext && choff && chext && num(chext[1]) > 0 && num(chext[2]) > 0) {
          const sx = num(ext[1]) / num(chext[1]);
          const sy = num(ext[2]) / num(chext[2]);
          inner = { ox: tf.ox + tf.sx * (num(off[1]) - num(choff[1]) * sx), oy: tf.oy + tf.sy * (num(off[2]) - num(choff[2]) * sy), sx: tf.sx * sx, sy: tf.sy * sy };
        }
        walk(body.replace(/^[\s\S]*?<\/p:grpSpPr>/, ""), inner);
        i = end + 10;
      } else {
        const end = frag.indexOf("</p:pic>", pic);
        const body = frag.slice(pic, end < 0 ? frag.length : end);
        const embed = body.match(/<a:blip[^>]*r:embed="([^"]+)"/)?.[1];
        const off = body.match(/<a:off x="(-?\d+)" y="(-?\d+)"/);
        const ext = body.match(/<a:ext cx="(\d+)" cy="(\d+)"/);
        const media = embed ? rels[embed] : undefined;
        if (media && off && ext && SHOWABLE.test(media)) {
          const x0 = tf.ox + tf.sx * num(off[1]);
          const y0 = tf.oy + tf.sy * num(off[2]);
          const x1 = x0 + tf.sx * num(ext[1]);
          const y1 = y0 + tf.sy * num(ext[2]);
          out.push({ media, box: [clamp01(x0 / slideW), clamp01(y0 / slideH), clamp01(x1 / slideW), clamp01(y1 / slideH)] });
        }
        i = (end < 0 ? frag.length : end) + 8;
      }
    }
  };
  walk(xml, { ox: 0, oy: 0, sx: 1, sy: 1 });
  return out;
}

function matchingClose(s: string, start: number, tag: string): number {
  let depth = 0;
  const open = new RegExp(`<${tag}>|</${tag}>`, "g");
  open.lastIndex = start;
  for (let m = open.exec(s); m; m = open.exec(s)) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return m.index;
  }
  return s.length;
}

/** Relationship id → media path ("ppt/media/image3.png") from a slide's .rels file. */
export function pptxRels(relsXml: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = m[0].match(/Id="([^"]+)"/)?.[1];
    const target = m[0].match(/Target="([^"]+)"/)?.[1];
    if (!id || !target || /TargetMode="External"/.test(m[0])) continue;
    out[id] = target.startsWith("/") ? target.slice(1) : `ppt/${target.replace(/^\.\.\//, "")}`;
  }
  return out;
}

async function pptxZip(blob: Blob) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const pres = (await zip.file("ppt/presentation.xml")?.async("string")) ?? "";
  const sz = pres.match(/<p:sldSz cx="(\d+)" cy="(\d+)"/);
  const W = sz ? Number(sz[1]) : 12192000;
  const H = sz ? Number(sz[2]) : 6858000;
  const slides = Object.keys(zip.files)
    .map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  return { zip, W, H, slides };
}

async function pptxPictures(blob: Blob): Promise<{ zip: Awaited<ReturnType<typeof pptxZip>>["zip"]; pics: PptxPicture[][] }> {
  const { zip, W, H, slides } = await pptxZip(blob);
  const pics: PptxPicture[][] = [];
  for (const m of slides) {
    const xml = (await zip.file(m[0])!.async("string")) ?? "";
    const relsXml = (await zip.file(`ppt/slides/_rels/slide${m[1]}.xml.rels`)?.async("string")) ?? "";
    pics.push(pptxSlidePictures(xml, pptxRels(relsXml), W, H));
  }
  return { zip, pics };
}

export async function pptxFigures(blob: Blob, slideTexts: string[] = []): Promise<SlideFigure[][]> {
  const { pics } = await pptxPictures(blob);
  // A picture used on many slides (a logo) is the template.
  const uses = new Map<string, number>();
  for (const p of pics) for (const m of new Set(p.map((x) => x.media))) uses.set(m, (uses.get(m) ?? 0) + 1);
  const limit = pics.length >= 4 ? Math.max(3, Math.ceil(pics.length * 0.4)) : Infinity;
  return pics.map((p, i) => {
    const marks: RawMark[] = p.filter((x) => (uses.get(x.media) ?? 0) < limit).map((x) => ({ kind: "image", box: x.box }));
    const figs = pageFigures(marks, []);
    const words = (slideTexts[i] ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
    return figs.map((f) => ({ ...f, words: f.words || (words ? `slide text: ${words}` : "") }));
  });
}

/** The picture of a .pptx slide (1-based) that best matches `box`, as an image file. */
export async function pptxFigureImage(blob: Blob, slide: number, box: Box): Promise<Blob | null> {
  const { zip, pics } = await pptxPictures(blob);
  const list = pics[slide - 1] ?? [];
  let best: PptxPicture | null = null;
  let score = 0;
  for (const p of list) {
    const s = iou(p.box, box) + (inter(p.box, box) / Math.max(1e-6, area(p.box))) * 0.5;
    if (s > score) {
      score = s;
      best = p;
    }
  }
  if (!best || score < 0.3) return null;
  const f = zip.file(best.media);
  if (!f) return null;
  const ext = best.media.split(".").pop()!.toLowerCase();
  const type = ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : `image/${ext}`;
  return new Blob([await f.async("arraybuffer")], { type });
}

// ---------------------------------------------------------------------------------------------
// Materials of a note
// ---------------------------------------------------------------------------------------------

/** Page-id label of a material (as in the class-notes function). */
const label = (id: string) => `m${id.replace(/[^0-9a-f]/gi, "").slice(0, 5).toLowerCase()}`;

export type FigureMap = Record<string, SlideFigure[]>;

/**
 * The figures of the chosen materials, by page id ("m3fa2c-p4"), for the note request. Materials that
 * cannot be read are skipped: the note is still written, with whole slides where needed.
 */
export async function figuresForMaterials(
  materialIds: string[],
  state: Pick<WorkspaceState, "materials" | "materialTexts">,
  getFile: (path: string) => Promise<Blob>
): Promise<FigureMap> {
  const out: FigureMap = {};
  let total = 0;
  for (const id of materialIds) {
    const item = state.materials.find((m) => m.id === id) as MaterialItem | undefined;
    if (!item || item.kind !== "file") continue;
    const v = item.versions.find((x) => x.version === item.currentVersion);
    if (!v) continue;
    const isPdf = /pdf/i.test(v.mimeType) || /\.pdf$/i.test(v.fileName);
    const isPptx = /\.pptx$/i.test(v.fileName) || /presentationml/.test(v.mimeType);
    if (!isPdf && !isPptx) continue;
    try {
      const blob = await getFile(v.storagePath);
      const texts = state.materialTexts.filter((t) => t.materialId === id).sort((a, b) => b.version - a.version)[0]?.pages ?? [];
      const pages = isPdf ? await pdfFigures(blob) : await pptxFigures(blob, texts);
      const lab = label(id);
      pages.forEach((figs, i) => {
        if (!figs.length || total >= MAX_TOTAL) return;
        const keep = figs.slice(0, Math.min(figs.length, MAX_TOTAL - total));
        out[pages.length > 1 ? `${lab}-p${i + 1}` : lab] = keep;
        total += keep.length;
      });
    } catch {
      /* unreadable file: no figures from it */
    }
  }
  return out;
}
