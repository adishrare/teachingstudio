/** ST-9: adjustable text size. The whole app scales because its sizes are in rem. Stored on this phone only. */
export const TEXT_SIZES = [
  { id: "normal", label: "Normal", percent: 100 },
  { id: "large", label: "Large", percent: 115 },
  { id: "larger", label: "Larger", percent: 130 },
] as const;
export type TextSizeId = (typeof TEXT_SIZES)[number]["id"];
const KEY = "ts_text_size";

export function readTextSize(): TextSizeId {
  try {
    const v = window.localStorage.getItem(KEY);
    return TEXT_SIZES.some((s) => s.id === v) ? (v as TextSizeId) : "normal";
  } catch { return "normal"; }
}
export function applyTextSize(id: TextSizeId): void {
  const p = TEXT_SIZES.find((s) => s.id === id)?.percent ?? 100;
  document.documentElement.style.fontSize = p === 100 ? "" : `${p}%`;
}
export function saveTextSize(id: TextSizeId): void {
  try { window.localStorage.setItem(KEY, id); } catch { /* storage may be blocked */ }
  applyTextSize(id);
}
export const nextTextSize = (id: TextSizeId): TextSizeId => TEXT_SIZES[(TEXT_SIZES.findIndex((s) => s.id === id) + 1) % TEXT_SIZES.length]!.id;
