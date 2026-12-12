"use client";

/** Extra study material from a collaborator: a link, a note or a file. It reaches students when the teacher shares it. */
import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { addCollabMaterial, collabMaterials, removeCollabMaterial, type CollabMaterial } from "@/lib/collab";

const input = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";
const btn = "rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

export function MaterialsTab({ courseId }: { courseId: string }) {
  const [items, setItems] = useState<CollabMaterial[] | null>(null);
  const [kind, setKind] = useState<"link" | "note" | "file">("link");
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setItems(await collabMaterials(courseId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [courseId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await addCollabMaterial(courseId, { kind, title: title.trim(), url: kind === "link" ? url.trim() : undefined, note: kind === "note" ? note : undefined, file: file ?? undefined }, setProgress);
      setTitle(""); setUrl(""); setNote(""); setFile(null); setProgress(0);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-5">
      <form onSubmit={add} className="space-y-3 rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
        <h2 className="text-base font-bold">Add study material</h2>
        <div role="tablist" aria-label="Kind of material" className="inline-flex rounded-lg border border-line p-0.5 text-sm">
          {(["link", "note", "file"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={`rounded-md px-3 py-1 font-semibold ${kind === k ? "bg-slate text-white" : "text-muted"}`}>
              {k === "link" ? "Link" : k === "note" ? "Note" : "File"}
            </button>
          ))}
        </div>
        <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Title" maxLength={200} className={input} />
        {kind === "link" && <input required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" aria-label="Link" className={input} />}
        {kind === "note" && <textarea required value={note} onChange={(e) => setNote(e.target.value)} rows={6} placeholder="Write the note. Equations in LaTeX between $ signs." aria-label="Note" className={`${input} leading-6`} />}
        {kind === "file" && (
          <div className="text-sm">
            <input required type="file" aria-label="File" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <p className="mt-1 text-xs text-muted">Up to 25 MB.</p>
          </div>
        )}
        {busy && kind === "file" && progress > 0 && <progress value={progress} max={1} className="w-full" aria-label="Upload progress" />}
        {error && <p role="alert" className="text-sm text-rose">{error}</p>}
        <p className="text-xs text-muted">Students see it after the course teacher shares it.</p>
        <div className="flex justify-end"><button type="submit" className={btn} disabled={busy}>{busy ? "Adding…" : "Add"}</button></div>
      </form>
      {items === null ? <p className="text-sm text-muted">Loading…</p> : items.length === 0 ? (
        <p className="text-center text-sm text-muted">You have not added any material yet.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white p-4 text-sm dark:bg-dark-card">
              <div className="min-w-0 flex-1">
                <strong className="block truncate">{m.title}</strong>
                <span className="text-xs text-muted">{m.kind === "file" ? (m.fileName ?? "File") : m.kind === "link" ? (m.url ?? "Link") : "Note"} · {m.shared ? "Shared with students" : "Waiting for the teacher"}</span>
              </div>
              {!m.shared && (
                <button type="button" aria-label={`Remove ${m.title}`} className="rounded-lg border border-line px-3 py-1.5 hover:bg-mist" onClick={async () => { if (window.confirm(`Remove "${m.title}"?`)) { try { await removeCollabMaterial(m.id); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } void load(); } }}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
