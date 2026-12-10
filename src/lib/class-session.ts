/**
 * A class taught from the app (CA-16 to CA-21): "Start presentation" starts the class, every slide
 * change is timed (SM-22), and "End class" stops the presentation and the recording, keeps the slide
 * timeline with the lecture, and marks the taught topics as covered on that date in the lesson plan.
 */
import type { SyllabusTopic } from "./store";

export interface SlideMark {
  /** Seconds from the start of the class (the recording's time when audio is recorded). */
  t: number;
  /** 1-based slide or page number. */
  page: number;
}

/** A slide shown for less than this is only being passed through, not taught. */
export const FLIP_SECONDS = 2;
export const MAX_MARKS = 2000;

/**
 * Add a slide change to the timeline. Quick flips through slides replace each other (only the slide
 * that stays on screen counts); showing the same slide again is no change.
 */
export function logSlide(log: SlideMark[], t: number, page: number): SlideMark[] {
  const time = Math.max(0, Math.round(t * 10) / 10);
  const last = log[log.length - 1];
  if (last && last.page === page) return log;
  if (last && time - last.t < FLIP_SECONDS && log.length > 1) {
    const before = log[log.length - 2]!;
    const rest = log.slice(0, -1);
    return before.page === page ? rest : [...rest, { t: last.t, page }];
  }
  if (last && time - last.t < FLIP_SECONDS) return [{ t: last.t, page }];
  return log.length >= MAX_MARKS ? log : [...log, { t: time, page }];
}

/** How many different slides were shown. */
export const slidesShown = (log: SlideMark[]) => new Set(log.map((m) => m.page)).size;

/** The chosen syllabus topics, marked as covered on `date` (the lesson plan's "Actual date covered"). */
export function markCovered(topics: SyllabusTopic[], ids: string[], date: string): SyllabusTopic[] {
  const set = new Set(ids);
  return topics.map((t) => (set.has(t.id) && t.actualDate !== date ? { ...t, actualDate: date } : t));
}

/** "52 min", "1 h 05 min". */
export function classLength(seconds: number): string {
  if (seconds < 60) return "under a minute";
  const m = Math.max(0, Math.round(seconds / 60));
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`;
}

/** Whether a material can be presented: "pdf" in the built-in presenter, "slides" in PowerPoint. */
export function presentable(v: { fileName: string; mimeType: string } | undefined): "pdf" | "slides" | null {
  if (!v) return null;
  if (/pdf/i.test(v.mimeType) || /\.pdf$/i.test(v.fileName)) return "pdf";
  if (/\.(pptx?|key|odp)$/i.test(v.fileName) || /presentation|powerpoint|keynote/i.test(v.mimeType)) return "slides";
  return null;
}
