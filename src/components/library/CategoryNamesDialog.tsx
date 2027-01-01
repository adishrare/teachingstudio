"use client";

/** Library: rename the categories the app suggests. The names are this person's own. */
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { allCategories, categoryName, categoryNameProblems, defaultName } from "@/lib/library-categories";

export function CategoryNamesDialog({ counts, onSave, onClose }: { counts: Map<string, number>; onSave: (names: Record<string, string>) => Promise<void>; onClose: () => void }) {
  const cats = allCategories();
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(cats.map((c) => [c.id, categoryName(c.id)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const problems = categoryNameProblems(names);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  async function save() {
    setBusy(true);
    setError("");
    try { await onSave(names); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Rename categories" data-testid="category-dialog">
      <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl dark:bg-dark-card">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-black">Rename categories</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 hover:bg-mist dark:hover:bg-dark-bg"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-3 text-sm text-muted">The app suggests these names. Change any of them. Your books stay in the same categories and new books are still sorted automatically.</p>
        <ul className="space-y-2">
          {cats.map((c) => (
            <li key={c.id} className="flex items-center gap-2">
              <input aria-label={`Name for ${defaultName(c.id)}`} value={names[c.id] ?? ""} maxLength={60} onChange={(e) => setNames({ ...names, [c.id]: e.target.value })} className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink dark:bg-dark-bg dark:text-dark-text" data-testid={`cat-name-${c.id}`} />
              <span className="w-10 text-right text-xs text-muted">{counts.get(c.id) ?? 0}</span>
              <button type="button" disabled={(names[c.id] ?? "") === defaultName(c.id)} onClick={() => setNames({ ...names, [c.id]: defaultName(c.id) })} className="rounded-lg border border-line px-2 py-1.5 text-xs font-bold disabled:opacity-30" title={`Back to “${defaultName(c.id)}”`}>Reset</button>
            </li>
          ))}
        </ul>
        {problems.length > 0 && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs font-semibold text-rose" data-testid="cat-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm font-bold">Cancel</button>
          <button type="button" onClick={save} disabled={busy || problems.length > 0} className="rounded-xl bg-slate px-5 py-2 text-sm font-black text-white disabled:opacity-40" data-testid="cat-save">{busy ? "Saving…" : "Save names"}</button>
        </div>
      </div>
    </div>
  );
}
