"use client";

/**
 * The slide figures of a class note, listed for the teacher: reword a caption, choose another figure
 * of the same slide (or the whole page), or remove one. The figures of each slide are read from the
 * teacher's own files only when they ask to change one.
 */
import { ImageIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { getFile } from "@/lib/material-storage";
import { listSlideFigures, removeSlideFigure, setSlideCaption, setSlideFigure } from "@/lib/note-figures";
import { figureLines, figuresForMaterials, type FigureMap } from "@/lib/slide-figures";
import type { WorkspaceState } from "@/lib/store";
import { inputCls, secondaryBtn } from "../ui";

export function NoteFiguresPanel({ md, onChange, materialIds, state }: { md: string; onChange: (md: string) => void; materialIds: string[]; state: WorkspaceState }) {
  const figs = useMemo(() => listSlideFigures(md), [md]);
  const [open, setOpen] = useState(false);
  const [map, setMap] = useState<FigureMap | null>(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (!figs.length) return null;

  async function load() {
    if (map || loading) return;
    setLoading(true);
    setProblem(null);
    try {
      setMap(await figuresForMaterials(materialIds, state, (p) => getFile(p)));
    } catch {
      setProblem("The figures on your slides could not be read just now.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="border-b border-line bg-white px-4 py-2 text-sm dark:bg-dark-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          void load();
        }}
        className="flex items-center gap-2 font-semibold"
      >
        <ImageIcon className="h-4 w-4" aria-hidden /> Figures from your slides ({figs.length})
      </button>
      {open && (
        <ul className="mt-2 max-h-64 space-y-2 overflow-auto">
          {figs.map((f, k) => {
            const options = map?.[f.page] ?? [];
            const value = f.figure !== undefined && options.some((o) => o.n === f.figure) ? String(f.figure) : f.box ? "" : "page";
            return (
              <li key={f.index} className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-2">
                <p className="w-full text-xs text-muted">
                  Figure {k + 1} in the note · slide {f.page}
                  {f.figure !== undefined ? `, figure ${f.figure}` : ", whole page"}
                </p>
                <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-xs font-medium">
                  Caption
                  <input defaultValue={f.caption} maxLength={300} onBlur={(e) => e.target.value !== f.caption && onChange(setSlideCaption(md, f.index, e.target.value))} className={inputCls} />
                </label>
                <label className="flex min-w-[12rem] flex-col gap-1 text-xs font-medium">
                  Figure shown
                  <select
                    className={inputCls}
                    value={value}
                    disabled={loading || !map}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "page") return onChange(setSlideFigure(md, f.index, null));
                      const o = options.find((x) => String(x.n) === v);
                      if (o) onChange(setSlideFigure(md, f.index, { n: o.n, box: o.box }));
                    }}
                  >
                    <option value="page">Whole slide</option>
                    {options.map((o) => (
                      <option key={o.n} value={String(o.n)}>
                        Figure {o.n}: {figureLines([o]).replace(/^#\d+ /, "").slice(0, 60)}
                      </option>
                    ))}
                    {value === "" && <option value="">Current figure</option>}
                  </select>
                </label>
                <button type="button" onClick={() => onChange(removeSlideFigure(md, f.index))} className={secondaryBtn}>
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {open && loading && <p className="mt-1 text-xs text-muted">Reading the figures on your slides…</p>}
      {open && problem && <p className="mt-1 text-xs text-rose">{problem}</p>}
    </div>
  );
}
