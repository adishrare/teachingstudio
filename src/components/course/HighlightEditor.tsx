"use client";

/** The teacher selects part of an answer and attaches a comment to it (AS-26). */
import { useRef, useState } from "react";
import { addHighlight, removeHighlight, segments, type Highlight } from "@/lib/highlights";

/** Character offsets of the current selection inside `root`'s text, or null when nothing in it is selected. */
function selectionIn(root: HTMLElement): { start: number; end: number } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.startContainer) || !root.contains(r.endContainer)) return null;
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(r.startContainer, r.startOffset);
  const start = before.toString().length;
  return { start, end: start + r.toString().length };
}

export function HighlightEditor({ text, highlights, onChange }: { text: string; highlights: Highlight[]; onChange: (next: Highlight[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");

  function add() {
    if (!range) return setError("Select some of the answer text first.");
    const r = addHighlight(highlights, range.start, range.end, comment, text.length);
    if (r.error) return setError(r.error);
    onChange(r.list);
    setRange(null);
    setComment("");
    setError("");
    window.getSelection()?.removeAllRanges();
  }

  return (
    <div className="space-y-2">
      <p className="text-muted">Select words in the answer below, then write a comment on them. The student sees these with the result.</p>
      <div
        ref={box}
        data-testid="highlight-text"
        onMouseUp={() => box.current && setRange(selectionIn(box.current))}
        onKeyUp={() => box.current && setRange(selectionIn(box.current))}
        tabIndex={0}
        className="whitespace-pre-wrap rounded-lg bg-white p-3 dark:bg-dark-card"
      >
        {segments(text, highlights).map((p, i) =>
          p.index >= 0 ? (
            <mark key={i} className="rounded bg-amber-200 px-0.5 dark:bg-amber-700/60" title={highlights[p.index]?.comment}>
              {p.text}
              <sup className="ml-0.5 font-bold">{p.index + 1}</sup>
            </mark>
          ) : (
            <span key={i}>{p.text}</span>
          )
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input type="text" aria-label="Comment on the selected text" placeholder={range ? "Comment on the selected text…" : "Select text first, then comment…"} value={comment} onChange={(e) => setComment(e.target.value)} className="min-w-[14rem] flex-1 rounded-lg bg-white px-3 py-1.5 dark:bg-dark-card" />
        <button type="button" onClick={add} className="rounded-lg bg-slate px-3 py-1.5 font-bold text-white">
          Comment on selection
        </button>
      </div>
      {error && <p role="alert" className="font-bold text-rose">{error}</p>}
      {highlights.length > 0 && (
        <ol aria-label="Comments on this answer" className="list-decimal space-y-1 pl-5">
          {highlights.map((h, i) => (
            <li key={i}>
              <em>“{text.slice(h.start, h.end).slice(0, 60)}{h.end - h.start > 60 ? "…" : ""}”</em>: {h.comment}{" "}
              <button type="button" onClick={() => onChange(removeHighlight(highlights, i))} className="font-bold text-rose underline">
                Remove
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
