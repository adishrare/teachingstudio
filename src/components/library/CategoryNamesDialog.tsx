"use client";

/** Library: rename, add and delete categories. The choices are this person's own. */
import { useEffect, useState } from "react";
import { Plus, RotateCcw, Trash2, X } from "lucide-react";
import { CATEGORIES, MAX_CUSTOM, knownTopics, OTHER_CATEGORY, categoryNameProblems, defaultName, getCategoryPrefs, isCustomId, newCustomId, parseKeywords, type CategoryPrefs } from "@/lib/library-categories";

interface Row { id: string; name: string; keywords: string; }

export function CategoryNamesDialog({ counts, onSave, onClose }: { counts: Map<string, number>; onSave: (p: CategoryPrefs) => Promise<void>; onClose: () => void }) {
  const start = getCategoryPrefs();
  const [rows, setRows] = useState<Row[]>(() => [
    ...CATEGORIES.filter((c) => !start.hidden.includes(c.id)).map((c) => ({ id: c.id, name: start.names[c.id]?.trim() || c.name, keywords: "" })),
    ...knownTopics().filter((t) => !start.hidden.includes(t.id)).map((t) => ({ id: t.id, name: start.names[t.id]?.trim() || t.name, keywords: "" })),
    ...start.custom.map((c) => ({ id: c.id, name: c.name, keywords: c.keywords.join(", ") })),
    { id: OTHER_CATEGORY.id, name: start.names[OTHER_CATEGORY.id]?.trim() || OTHER_CATEGORY.name, keywords: "" },
  ]);
  const [hidden, setHidden] = useState<string[]>(start.hidden);
  const [newName, setNewName] = useState("");
  const [newWords, setNewWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const problems = categoryNameProblems(rows.map((r) => ({ id: r.id, name: r.name })));
  const moved = (id: string) => counts.get(id) ?? 0;
  const custom = rows.filter((r) => isCustomId(r.id)).length;

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const set = (id: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));
  function add() {
    const name = newName.trim();
    if (!name || custom >= MAX_CUSTOM) return;
    const other = rows.findIndex((r) => r.id === OTHER_CATEGORY.id);
    const row = { id: newCustomId(), name, keywords: newWords };
    setRows((rs) => [...rs.slice(0, other), row, ...rs.slice(other)]);
    setNewName("");
    setNewWords("");
  }
  function remove(id: string) {
    setRows((rs) => rs.filter((r) => r.id !== id));
    if (!isCustomId(id)) setHidden((h) => [...h, id]);
  }
  function restore(id: string) {
    setHidden((h) => h.filter((x) => x !== id));
    const other = rows.findIndex((r) => r.id === OTHER_CATEGORY.id);
    setRows((rs) => [...rs.slice(0, other), { id, name: defaultName(id), keywords: "" }, ...rs.slice(other)]);
  }

  async function save() {
    setBusy(true);
    setError("");
    const names: Record<string, string> = {};
    for (const r of rows) if (!isCustomId(r.id)) names[r.id] = r.name.trim();
    try {
      await onSave({ names, hidden, custom: rows.filter((r) => isCustomId(r.id)).map((r) => ({ id: r.id, name: r.name.trim(), keywords: parseKeywords(r.keywords) })) });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }

  const input = "min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink dark:bg-dark-bg dark:text-dark-text";
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Edit categories" data-testid="category-dialog">
      <div className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-xl dark:bg-dark-card">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-black">Edit categories</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 hover:bg-mist dark:hover:bg-dark-bg"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-3 text-sm text-muted">Rename a category, add your own, or delete the ones you do not need. Books from a deleted category are sorted again into the others, or into Other.</p>
        <ul className="space-y-2" data-testid="category-rows">
          {rows.map((r) => (
            <li key={r.id} className="rounded-xl border border-line p-2" data-testid="category-row">
              <div className="flex items-center gap-2">
                <input aria-label={`Name of ${isCustomId(r.id) ? "your category" : defaultName(r.id)}`} value={r.name} maxLength={60} onChange={(e) => set(r.id, { name: e.target.value })} className={input} data-testid={`cat-name-${r.id}`} />
                <span className="w-8 text-right text-xs text-muted" title="Books in it">{moved(r.id)}</span>
                {!isCustomId(r.id) && r.id !== OTHER_CATEGORY.id && <button type="button" disabled={r.name === defaultName(r.id)} onClick={() => set(r.id, { name: defaultName(r.id) })} className="rounded-lg border border-line p-1.5 disabled:opacity-30" aria-label={`Use the suggested name for ${defaultName(r.id)}`} title={`Back to “${defaultName(r.id)}”`}><RotateCcw className="h-4 w-4" /></button>}
                {r.id !== OTHER_CATEGORY.id && <button type="button" onClick={() => remove(r.id)} className="rounded-lg border border-line p-1.5 text-rose" aria-label={`Delete ${r.name || "category"}`} title="Delete this category" data-testid={`cat-delete-${r.id}`}><Trash2 className="h-4 w-4" /></button>}
              </div>
              {isCustomId(r.id) && <input aria-label={`Words that sort books into ${r.name}`} placeholder="Words that put a book here automatically, separated by commas (optional)" value={r.keywords} onChange={(e) => set(r.id, { keywords: e.target.value })} className={`${input} mt-2 w-full text-xs`} />}
              {r.id !== OTHER_CATEGORY.id && moved(r.id) > 0 && <p className="mt-1 text-[11px] text-muted">Deleting it sorts its {moved(r.id)} {moved(r.id) === 1 ? "book" : "books"} again.</p>}
            </li>
          ))}
        </ul>

        <div className="mt-4 rounded-xl border border-dashed border-line p-3">
          <p className="mb-2 text-sm font-black">Add a category</p>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Name of the new category" placeholder="Name, for example Lecture notes" maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} className={input} data-testid="new-cat-name" />
            <input aria-label="Words for the new category" placeholder="Words (optional), e.g. lecture, notes" value={newWords} onChange={(e) => setNewWords(e.target.value)} className={input} data-testid="new-cat-words" />
            <button type="button" onClick={add} disabled={!newName.trim() || custom >= MAX_CUSTOM} className="inline-flex items-center gap-1.5 rounded-xl bg-slate px-4 py-2 text-sm font-black text-white disabled:opacity-40" data-testid="new-cat-add"><Plus className="h-4 w-4" /> Add</button>
          </div>
          <p className="mt-1 text-[11px] text-muted">{custom >= MAX_CUSTOM ? `You can have ${MAX_CUSTOM} of your own categories.` : "Without words, you put books in it by hand in the book's details."}</p>
        </div>

        {hidden.length > 0 && (
          <div className="mt-4" data-testid="deleted-cats">
            <p className="mb-1 text-sm font-black">Deleted suggested categories</p>
            <ul className="flex flex-wrap gap-2">
              {hidden.map((id) => <li key={id}><button type="button" onClick={() => restore(id)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-xs font-bold" aria-label={`Bring back ${defaultName(id)}`}><RotateCcw className="h-3.5 w-3.5" /> {defaultName(id)}</button></li>)}
            </ul>
          </div>
        )}

        {problems.length > 0 && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-xs font-semibold text-rose" data-testid="cat-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-rose">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2 text-sm font-bold">Cancel</button>
          <button type="button" onClick={save} disabled={busy || problems.length > 0} className="rounded-xl bg-slate px-5 py-2 text-sm font-black text-white disabled:opacity-40" data-testid="cat-save">{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
