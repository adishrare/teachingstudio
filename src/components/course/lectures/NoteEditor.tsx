"use client";

/**
 * Review and publish a class note (SM-28 to SM-31). The AI draft is kept as it was written; the
 * teacher's version is saved beside it, so their edits can later improve the style card (SM-26).
 * Only an approved note can be shown to students.
 */
import { Download, Printer, Sparkles, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { ClassNoteView, type FigureBox, type SlideResolver, type SlideSource } from "@/components/notes/ClassNoteView";
import { generateNote, NoteAiError, resolvePageId, updateNote, type ClassNote, type LectureRecording, type NoteStage } from "@/lib/class-notes";
import { getFile } from "@/lib/material-storage";
import { currentVersion } from "@/lib/materials";
import { noteWords } from "@/lib/note-markdown";
import type { WorkspaceState } from "@/lib/store";
import { LecturePlayer, type PlayerHandle } from "./LecturePlayer";
import { NoteFiguresPanel } from "./NoteFiguresPanel";
import { printReport } from "@/components/reports/print";
import { downloadText, inputCls, primaryBtn, secondaryBtn } from "../ui";

import { stageText } from "@/lib/class-notes";
export { stageText };

/**
 * Finds the slide a note refers to: the PDF page (the viewer crops it to the figure's box), the picture
 * on a .pptx slide that the box marks, or the page's text when there is no file to draw.
 */
export function slideResolver(state: Pick<WorkspaceState, "materials" | "materialTexts">): SlideResolver {
  return async (pageId: string, box?: FigureBox): Promise<SlideSource> => {
    const hit = resolvePageId(pageId, state.materials);
    if (!hit) return null;
    const v = currentVersion(hit.item);
    if (v && /pdf/i.test(v.mimeType)) {
      try {
        return { kind: "pdf", blob: await getFile(v.storagePath), page: hit.page, title: hit.item.title };
      } catch {
        /* fall back to the slide's text */
      }
    }
    if (v && box && (/\.pptx$/i.test(v.fileName) || /presentationml/.test(v.mimeType))) {
      try {
        const { pptxFigureImage } = await import("@/lib/slide-figures");
        const img = await pptxFigureImage(await getFile(v.storagePath), hit.page, box);
        if (img) return { kind: "image", blob: img, page: hit.page, title: hit.item.title };
      } catch {
        /* fall back to the slide's text */
      }
    }
    const t = state.materialTexts.filter((x) => x.materialId === hit.item.id).sort((a, b) => b.version - a.version)[0];
    const text = t?.pages[hit.page - 1];
    return text ? { kind: "text", text, page: hit.page, title: hit.item.title } : null;
  };
}

export function useSlideResolver(state: WorkspaceState) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback(slideResolver(state), [state.materials, state.materialTexts]);
}

export function NoteEditor({
  note,
  recording,
  state,
  onClose,
  onChanged,
  onPublish,
}: {
  note: ClassNote;
  recording: LectureRecording | null;
  state: WorkspaceState;
  onClose: () => void;
  onChanged: () => void;
  onPublish: (note: ClassNote, md: string, visible: boolean) => Promise<void>;
}) {
  const [md, setMd] = useState(note.approvedMd ?? note.draftMd);
  const [saved, setSaved] = useState(md);
  const [view, setView] = useState<"both" | "edit" | "preview">("both");
  const [busy, setBusy] = useState<string | null>(null);
  const [stage, setStage] = useState<NoteStage | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [rewrite, setRewrite] = useState(false);
  const [instruction, setInstruction] = useState(note.instruction);
  const [visible, setVisible] = useState(true);
  const player = useRef<PlayerHandle | null>(null);
  const resolveSlide = useSlideResolver(state);
  const dirty = md !== saved;

  const checks = useMemo(
    () => ({
      ai: (md.match(/^>\s*\[!ai\]/gim) ?? []).length,
      unclear: (md.match(/^>\s*\[!unclear/gim) ?? []).length,
      figures: (md.match(/^```figure/gm) ?? []).length,
      words: noteWords(md),
    }),
    [md]
  );

  async function save() {
    setBusy("save");
    try {
      await updateNote(note.id, { approvedMd: md });
      setSaved(md);
      setMessage({ ok: true, text: "Saved." });
      onChanged();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  async function regenerate() {
    if (!recording) return;
    setBusy("ai");
    setMessage(null);
    try {
      const r = await generateNote(
        { courseId: note.courseId, recordingId: recording.id, materialIds: note.materialIds, topicIds: note.topicIds, instruction, replaceNoteId: note.status === "draft" ? note.id : undefined },
        setStage
      );
      if (note.status === "draft") await updateNote(note.id, { approvedMd: null });
      setMd(r.markdown);
      setSaved(r.markdown);
      setRewrite(false);
      setMessage({ ok: true, text: "Written again. Your earlier edits were replaced." });
      onChanged();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof NoteAiError || e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      setStage(null);
    }
  }

  async function publish() {
    setBusy("publish");
    try {
      await onPublish(note, md, visible);
      setSaved(md);
      setMessage({ ok: true, text: visible ? "Approved and published in Study Materials: students can now read it." : "Approved and added to Study Materials, hidden from students." });
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  function print() {
    printReport("note-print-area", { title: "Class note", subtitle: (md.match(/^#\s+(.+)$/m)?.[1] ?? "").trim() });
  }

  const title = (md.match(/^#\s+(.+)$/m)?.[1] ?? "Class note").trim();

  return (
    <div role="dialog" aria-modal="true" aria-label={`Class note: ${title}`} className="fixed inset-0 z-50 flex flex-col bg-mist dark:bg-dark-bg">
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-white px-4 py-3 dark:bg-dark-card">
        <div className="mr-auto min-w-0">
          <p className="truncate text-sm font-bold">{title}</p>
          <p className="text-xs text-muted">
            {note.status === "approved" ? "Approved" : "Draft, not yet visible to students"} · {checks.words} words{note.model ? ` · written by ${note.model}` : ""}
            {dirty ? " · unsaved changes" : ""}
          </p>
        </div>
        <div role="tablist" aria-label="View" className="flex rounded-lg border border-line text-xs">
          {(["edit", "both", "preview"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`px-3 py-1.5 ${view === v ? "bg-slate text-white" : ""} ${v === "both" ? "hidden lg:block" : ""}`}>
              {v === "edit" ? "Edit" : v === "both" ? "Side by side" : "Preview"}
            </button>
          ))}
        </div>
        <button type="button" onClick={save} disabled={!dirty || busy !== null} className={secondaryBtn}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
        {recording && (
          <button type="button" onClick={() => setRewrite((x) => !x)} disabled={busy !== null} className={secondaryBtn}>
            <Sparkles className="h-4 w-4" /> Write again
          </button>
        )}
        <button type="button" onClick={print} className={secondaryBtn} aria-label="Print or save as PDF">
          <Printer className="h-4 w-4" /> PDF
        </button>
        <button type="button" onClick={() => downloadText(`${title.replace(/[^\w\s-]/g, "").trim() || "class-note"}.md`, md, "text/markdown;charset=utf-8")} className={secondaryBtn} aria-label="Download as Markdown">
          <Download className="h-4 w-4" />
        </button>
        <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-muted hover:bg-mist">
          <X className="h-5 w-5" />
        </button>
      </header>

      {rewrite && (
        <div className="flex flex-wrap items-end gap-2 border-b border-line bg-white px-4 py-3 dark:bg-dark-card">
          <label className="flex min-w-[18rem] flex-1 flex-col gap-1 text-xs font-medium">
            Instruction for the AI (optional)
            <input value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={1000} className={inputCls} placeholder="For example: include all three solved problems; keep it to 4 pages" />
          </label>
          <button type="button" onClick={regenerate} disabled={busy !== null} className={primaryBtn}>
            Write the note again
          </button>
          <p className="w-full text-xs text-muted">This replaces the current text, including your edits. Correct the transcript first if words were mis-heard.</p>
        </div>
      )}

      {(stage || message) && (
        <p role="status" className={`px-4 py-2 text-sm ${message && !message.ok ? "bg-peach-tint text-rose" : "bg-sky-tint"}`}>
          {stage ? stageText(stage) : message?.text}
        </p>
      )}

      {recording && (
        <div className="border-b border-line bg-white px-4 py-2 dark:bg-dark-card">
          <LecturePlayer ref={player} recording={recording} compact />
        </div>
      )}

      <NoteFiguresPanel md={md} onChange={setMd} materialIds={note.materialIds} state={state} />

      <div className={`grid min-h-0 flex-1 gap-0 ${view === "both" ? "lg:grid-cols-2" : ""}`}>
        {view !== "preview" && (
          <textarea
            aria-label="Note text (Markdown)"
            value={md}
            onChange={(e) => setMd(e.target.value)}
            spellCheck
            className={`min-h-0 resize-none border-0 border-r border-line bg-white p-4 font-mono text-[13px] leading-6 text-ink focus:outline-none dark:bg-dark-card ${view === "both" ? "hidden lg:block" : ""}`}
          />
        )}
        {view !== "edit" && (
          <div className="min-h-0 overflow-auto bg-white p-5 dark:bg-dark-card sm:p-8">
            <div id="note-print-area" className="print-area">
              <ClassNoteView md={md} resolveSlide={resolveSlide} onSeek={recording ? (t) => player.current?.seek(t) : undefined} />
            </div>
          </div>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-3 border-t border-line bg-white px-4 py-3 dark:bg-dark-card">
        <p className="mr-auto text-xs text-muted">
          Before publishing, check {checks.ai} “Added by AI” box{checks.ai === 1 ? "" : "es"}, {checks.unclear} unclear passage{checks.unclear === 1 ? "" : "s"} and {checks.figures} figure
          {checks.figures === 1 ? "" : "s"} to add.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
          Show to students now
        </label>
        <button type="button" onClick={publish} disabled={busy !== null} className={primaryBtn}>
          {busy === "publish" ? "Publishing…" : note.status === "approved" ? "Publish changes" : "Approve and publish"}
        </button>
      </footer>
    </div>
  );
}
