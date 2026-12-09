"use client";

/**
 * Trash: items deleted without the two-step confirmation, kept for 7 days. Restore puts them back where
 * they were; after 7 days they are removed for good (with any files) the next time the app is opened.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, RotateCcw, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { removeFiles } from "@/lib/material-storage";
import type { WorkspaceState } from "@/lib/store";
import { TRASH_DAYS, TRASH_KIND_LABEL, daysLeft, deleteForever, restoreFromTrash, trashOrigin } from "@/lib/trash";
import { canTeach, getCurrentUser, loadWorkspace, persistWorkspace, useWorkspaceHolder } from "@/lib/workspace";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function TrashPage() {
  const router = useRouter();
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    async function init() {
      const user = await getCurrentUser();
      if (!user) return router.push("/login/");
      if (!canTeach(user)) return router.push("/student/");
      try {
        setState(await loadWorkspace(user));
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      }
    }
    void init();
  }, [router]);

  useWorkspaceHolder(state, (next) => {
    setState(next);
    persistWorkspace(next);
  });

  if (loadError) return <LoadErrorScreen message={loadError} />;
  if (!state) return <LoadingScreen />;

  const save = (next: WorkspaceState) => {
    setState(next);
    persistWorkspace(next);
  };
  const courseName = (id: string) => {
    const c = state.courses.find((x) => x.id === id);
    return c ? `${c.code} · ${c.name}` : "Deleted course";
  };

  function restore(id: string) {
    const r = restoreFromTrash(state!, id);
    if (r.ok) save(r.state);
    setMsg({ ok: r.ok, text: r.message });
  }

  function removeNow(ids: string[]) {
    let next = state!;
    const files: string[] = [];
    for (const id of ids) {
      const r = deleteForever(next, id);
      next = r.state;
      files.push(...r.files);
    }
    save(next);
    if (files.length) void removeFiles(files).catch(() => undefined);
    setConfirmId(null);
    setMsg({ ok: true, text: ids.length === 1 ? "Deleted for good." : "The Trash is empty." });
  }

  const items = [...state.trash].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));

  return (
    <AppShell title="Trash" userName={state.profile.fullName}>
      <div className="mx-auto max-w-4xl space-y-5">
        <button
          type="button"
          onClick={() => router.push(trashOrigin())}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black">Trash</h1>
            <p className="text-sm text-muted">
              Deleted items are kept here for {TRASH_DAYS} days so you can restore them. After that they are deleted for good.
            </p>
          </div>
          {items.length > 0 &&
            (confirmId === "all" ? (
              <span className="inline-flex items-center gap-2 text-xs">
                <span className="font-semibold text-rose">Delete all {items.length} for good?</span>
                <button type="button" onClick={() => removeNow(items.map((t) => t.id))} className="rounded-lg bg-rose px-3 py-1.5 font-bold text-white">
                  Yes, empty the Trash
                </button>
                <button type="button" onClick={() => setConfirmId(null)} className="rounded-lg border border-line px-3 py-1.5 font-bold">
                  Cancel
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirmId("all")} className="rounded-xl border border-line bg-white px-3 py-2 text-xs font-bold text-rose hover:bg-peach-tint dark:bg-dark-card">
                Empty Trash
              </button>
            ))}
        </div>

        {msg && (
          <p role="status" className={`rounded-xl px-4 py-2.5 text-sm font-semibold ${msg.ok ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"}`}>
            {msg.text}
          </p>
        )}

        {items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-white p-10 text-center dark:bg-dark-card">
            <Trash2 className="mx-auto h-8 w-8 text-stone" aria-hidden="true" />
            <p className="mt-2 font-bold">The Trash is empty</p>
            <p className="text-sm text-muted">Attendance days, topics, rubrics, study materials and other items you delete appear here for {TRASH_DAYS} days.</p>
          </div>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white dark:bg-dark-card" aria-label="Deleted items">
            {items.map((t) => {
              const left = daysLeft(t);
              return (
                <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold" title={t.label}>{t.label}</p>
                    <p className="text-xs text-muted">
                      <span className="mr-2 rounded bg-mist px-1.5 py-0.5 font-semibold text-ink dark:bg-dark-bg dark:text-dark-text">{TRASH_KIND_LABEL[t.kind]}</span>
                      {courseName(t.courseId)} · deleted {when(t.deletedAt)}
                    </p>
                  </div>
                  <span className={`text-xs font-semibold ${left <= 1 ? "text-rose" : "text-muted"}`}>
                    {left <= 0 ? "Deleted for good at next opening" : left === 1 ? "1 day left" : `${left} days left`}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => restore(t.id)}
                      aria-label={`Restore ${t.label}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Restore
                    </button>
                    {confirmId === t.id ? (
                      <button type="button" onClick={() => removeNow([t.id])} className="rounded-lg bg-rose px-3 py-1.5 text-xs font-bold text-white">
                        Confirm delete for good
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmId(t.id)}
                        aria-label={`Delete ${t.label} for good`}
                        className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-rose hover:bg-peach-tint"
                      >
                        Delete now
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </AppShell>
  );
}
