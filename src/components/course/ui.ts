/** Shared class names for course panels, so every screen uses the same quiet controls. */
export const inputCls =
  "rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-clay focus:outline-none disabled:opacity-50 dark:bg-dark-bg";
export const smallInputCls =
  "rounded-md border border-line bg-white px-2 py-1 text-sm text-ink focus:border-clay focus:outline-none disabled:opacity-50 dark:bg-dark-bg";
export const primaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40";
export const secondaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold text-ink hover:border-clay disabled:opacity-40 dark:bg-dark-bg";
export const quietBtn =
  "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-mist hover:text-ink disabled:opacity-40";
export const dangerQuietBtn =
  "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-peach-tint hover:text-rose disabled:opacity-40";
export const sectionTitle = "text-base font-bold";
export const thCls = "py-2 pr-3 text-left text-xs font-semibold text-muted";
export const tdCls = "py-2 pr-3 align-middle";

/** Save a text file in the browser (CSV opens in Excel). */
export function downloadText(fileName: string, text: string, type = "text/csv;charset=utf-8") {
  const blob = new Blob(["﻿" + text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Parse a mark typed into a cell: empty → null; otherwise a non-negative number. */
export function parseMark(v: string): number | null {
  const t = v.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}
