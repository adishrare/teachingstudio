import type { Rect } from "@/lib/library-notes";

/** What a reading view can be told to do. */
export interface ViewerHandle {
  next: () => void;
  prev: () => void;
  /** A PDF page number, or an EPUB place (CFI) or chapter address. */
  goto: (target: string) => void;
  /** Scroll the page up (negative) or down (positive) by this many pixels. */
  scrollBy?: (dy: number) => void;
  /** The place being read now: the PDF page or the EPUB CFI, and a short name for it. */
  here?: () => { location: string; page: number | null; label: string };
}

/** Words the reader has selected and may turn into a highlight. */
export type PendingSelection =
  | { kind: "pdf"; page: number; rects: Rect[]; quote: string; location: string }
  | { kind: "epub"; quote: string; location: string };

export interface TocEntry { label: string; href: string; depth: number; /** PDF only: the page this entry opens. */ page?: number }

/** What the pointer does on a PDF page: nothing (select words), draw, rub out strokes, or capture a figure. */
export interface Tool { kind: "none" | "pen" | "eraser" | "rub" | "capture"; color: string; width: number }
