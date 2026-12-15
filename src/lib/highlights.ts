/** Comments on highlighted parts of an answer (AS-26): offsets into the student's answer text. */
export interface Highlight {
  start: number;
  end: number;
  comment: string;
}

export const MAX_HIGHLIGHTS = 40;
export const MAX_COMMENT = 500;

const clip = (c: string) => c.replace(/\s+/g, " ").trim().slice(0, MAX_COMMENT);

/** Keeps only well-formed, non-overlapping highlights inside the text, in order. */
export function normalizeHighlights(list: Highlight[] | undefined, textLength: number): Highlight[] {
  const out: Highlight[] = [];
  for (const h of [...(list ?? [])].sort((a, b) => a.start - b.start)) {
    const start = Math.max(0, Math.floor(h.start));
    const end = Math.min(textLength, Math.floor(h.end));
    const comment = clip(h.comment ?? "");
    if (!(end > start) || !comment) continue;
    if (out.length && start < out[out.length - 1]!.end) continue;
    out.push({ start, end, comment });
    if (out.length >= MAX_HIGHLIGHTS) break;
  }
  return out;
}

/** Adds a comment on the selected range; refuses an overlap with an existing one. */
export function addHighlight(list: Highlight[] | undefined, start: number, end: number, comment: string, textLength: number): { list: Highlight[]; error?: string } {
  const have = normalizeHighlights(list, textLength);
  const s = Math.max(0, Math.min(start, end));
  const e = Math.min(textLength, Math.max(start, end));
  if (e - s < 1) return { list: have, error: "Select some of the answer text first." };
  if (!clip(comment)) return { list: have, error: "Write the comment for the selected text." };
  if (have.length >= MAX_HIGHLIGHTS) return { list: have, error: `At most ${MAX_HIGHLIGHTS} comments on one answer.` };
  if (have.some((h) => s < h.end && e > h.start)) return { list: have, error: "That part already has a comment. Remove it first, or select other text." };
  return { list: normalizeHighlights([...have, { start: s, end: e, comment }], textLength) };
}

export const removeHighlight = (list: Highlight[] | undefined, index: number): Highlight[] => (list ?? []).filter((_, i) => i !== index);

/** The text cut into pieces; `index` is the highlight a piece belongs to, or -1. */
export function segments(text: string, list: Highlight[] | undefined): { text: string; index: number }[] {
  const hs = normalizeHighlights(list, text.length);
  const out: { text: string; index: number }[] = [];
  let at = 0;
  hs.forEach((h, i) => {
    if (h.start > at) out.push({ text: text.slice(at, h.start), index: -1 });
    out.push({ text: text.slice(h.start, h.end), index: i });
    at = h.end;
  });
  if (at < text.length) out.push({ text: text.slice(at), index: -1 });
  return out;
}

/** Database form: [{s, e, c}]. */
export const toRow = (list: Highlight[] | undefined) => (list ?? []).map((h) => ({ s: h.start, e: h.end, c: h.comment }));
export function fromRow(raw: unknown): Highlight[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => ({ start: Number((x as { s?: unknown })?.s), end: Number((x as { e?: unknown })?.e), comment: String((x as { c?: unknown })?.c ?? "") }))
    .filter((h) => Number.isFinite(h.start) && Number.isFinite(h.end));
}
