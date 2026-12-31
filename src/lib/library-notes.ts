/** Library reader: bookmarks and highlights (with comments), and where reading stopped. */
import { getSupabaseClient } from "./supabase";

export type NoteKind = "bookmark" | "highlight";
export type NoteColor = "yellow" | "green" | "blue" | "pink";
export const COLORS: NoteColor[] = ["yellow", "green", "blue", "pink"];
/** Soft fills for a highlight, and a solid dot for the colour buttons. */
export const COLOR_FILL: Record<NoteColor, string> = { yellow: "rgba(250,204,21,0.40)", green: "rgba(74,222,128,0.40)", blue: "rgba(96,165,250,0.40)", pink: "rgba(244,114,182,0.40)" };
export const COLOR_DOT: Record<NoteColor, string> = { yellow: "#facc15", green: "#4ade80", blue: "#60a5fa", pink: "#f472b6" };

/** A box on a PDF page as fractions of the page: [x, y, width, height]. */
export type Rect = [number, number, number, number];

export interface Note {
  id: string;
  itemId: string;
  kind: NoteKind;
  location: string;
  page: number | null;
  label: string;
  quote: string;
  comment: string;
  color: NoteColor;
  rects: Rect[];
  createdAt: string;
}

type Row = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : "");

export function noteFromRow(r: Row): Note {
  const rects = Array.isArray(r.rects) ? (r.rects as unknown[]).filter((x): x is Rect => Array.isArray(x) && x.length === 4 && x.every((n) => typeof n === "number")) : [];
  return {
    id: s(r.id), itemId: s(r.item_id), kind: r.kind === "highlight" ? "highlight" : "bookmark", location: s(r.location), page: typeof r.page === "number" ? r.page : null,
    label: s(r.label), quote: s(r.quote), comment: s(r.comment), color: (COLORS as string[]).includes(s(r.color)) ? (r.color as NoteColor) : "yellow", rects, createdAt: s(r.created_at),
  };
}

export const noteToRow = (n: Note): Row => ({
  id: n.id, item_id: n.itemId, kind: n.kind, location: n.location, page: n.page, label: n.label || null, quote: n.quote.slice(0, 3000) || null,
  comment: n.comment.slice(0, 3000) || null, color: n.color, rects: n.rects.length ? n.rects : null,
});

export interface NoteStore {
  list(itemId: string): Promise<Note[]>;
  add(n: Note): Promise<void>;
  update(n: Note): Promise<void>;
  remove(id: string): Promise<void>;
  /** Remember where reading stopped. */
  position(itemId: string, location: string): Promise<void>;
}

const supabaseNotes = (): NoteStore | null => {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const check = (e: { message: string } | null) => {
    if (e) throw new Error(e.message.includes("library_annotations") ? "Notes are not set up yet. Ask the administrator to run migration 093." : e.message);
  };
  return {
    async list(itemId) {
      const { data, error } = await sb.from("library_annotations").select("*").eq("item_id", itemId).order("created_at").limit(5000);
      check(error);
      return (data ?? []).map((r) => noteFromRow(r as Row));
    },
    async add(n) { check((await sb.from("library_annotations").insert(noteToRow(n))).error); },
    async update(n) {
      const row = noteToRow(n);
      delete row.id; delete row.item_id;
      check((await sb.from("library_annotations").update(row).eq("id", n.id)).error);
    },
    async remove(id) { check((await sb.from("library_annotations").delete().eq("id", id)).error); },
    async position(itemId, location) {
      await sb.from("library_items").update({ last_location: location.slice(0, 600), last_read_at: new Date().toISOString() }).eq("id", itemId);
    },
  };
};

const KEY = "ts_library_notes";
const localNotes = (): NoteStore => {
  const read = (): Note[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Note[]; } catch { return []; } };
  const write = (l: Note[]) => localStorage.setItem(KEY, JSON.stringify(l));
  return {
    async list(itemId) { return read().filter((n) => n.itemId === itemId); },
    async add(n) { write([...read(), n]); },
    async update(n) { write(read().map((x) => (x.id === n.id ? n : x))); },
    async remove(id) { write(read().filter((x) => x.id !== id)); },
    async position(itemId, location) { localStorage.setItem(`ts_library_pos_${itemId}`, location); },
  };
};

export const getNoteStore = (): NoteStore => supabaseNotes() ?? localNotes();
export const localPosition = (itemId: string): string => { try { return localStorage.getItem(`ts_library_pos_${itemId}`) ?? ""; } catch { return ""; } };

/** Turn the boxes of a selection (screen pixels) into fractions of the page box, merging boxes on the same line. Pure and tested. */
export function rectsToFractions(boxes: { left: number; top: number; width: number; height: number }[], page: { left: number; top: number; width: number; height: number }): Rect[] {
  if (!page.width || !page.height) return [];
  const out: Rect[] = [];
  for (const b of boxes) {
    if (b.width < 1 || b.height < 1) continue;
    const r: Rect = [(b.left - page.left) / page.width, (b.top - page.top) / page.height, b.width / page.width, b.height / page.height];
    const clamped: Rect = [Math.max(0, Math.min(1, r[0])), Math.max(0, Math.min(1, r[1])), Math.min(1, r[2]), Math.min(1, r[3])];
    const prev = out[out.length - 1];
    // same line and touching or overlapping: widen the previous box
    if (prev && Math.abs(prev[1] - clamped[1]) < 0.004 && Math.abs(prev[3] - clamped[3]) < 0.006 && clamped[0] <= prev[0] + prev[2] + 0.004) {
      const right = Math.max(prev[0] + prev[2], clamped[0] + clamped[2]);
      prev[2] = right - Math.min(prev[0], clamped[0]);
      prev[0] = Math.min(prev[0], clamped[0]);
    } else out.push(clamped);
  }
  return out;
}

/** A short name for a note in the side list. */
export function noteTitle(n: Note): string {
  if (n.label) return n.label;
  if (n.quote) return n.quote.length > 90 ? `${n.quote.slice(0, 90)}…` : n.quote;
  return n.page ? `Page ${n.page}` : "Bookmark";
}
