"use client";

/**
 * The transcript, editable (SM-23): correct mis-heard words — above all technical terms and names —
 * then write the note again. Each line keeps its time; "Replace everywhere" fixes a term in one go.
 */
import { X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { replaceTerm, saveTranscript, textToTranscript, transcriptToText, type LectureRecording, type Seg } from "@/lib/class-notes";
import { LecturePlayer, type PlayerHandle } from "./LecturePlayer";
import { inputCls, primaryBtn, secondaryBtn, smallInputCls } from "../ui";

export function TranscriptEditor({ recording, onClose, onSaved }: { recording: LectureRecording; onClose: () => void; onSaved: () => void }) {
  const original = useMemo<Seg[]>(() => recording.segments.flatMap((s) => s.transcript ?? []), [recording]);
  const [text, setText] = useState(() => transcriptToText(original));
  const [find, setFind] = useState("");
  const [by, setBy] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const player = useRef<PlayerHandle | null>(null);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const unclear = (text.match(/^\[[0-9:]+ \?\]/gm) ?? []).length;

  function replaceAll() {
    const r = replaceTerm(textToTranscript(text, original), find, by);
    setText(transcriptToText(r.segs));
    setNote(r.count ? `Replaced ${r.count} time${r.count === 1 ? "" : "s"}.` : `"${find}" was not found.`);
  }

  /** Play from the time on the line where the cursor is. */
  function playLine() {
    const a = area.current;
    if (!a) return;
    const before = a.value.slice(0, a.selectionStart);
    const line = a.value.slice(before.lastIndexOf("\n") + 1).split("\n")[0] ?? "";
    const m = line.match(/^\[(\d{1,2}(?::\d{2}){1,2})/);
    if (m) player.current?.seek(m[1]!.split(":").reduce((n, x) => n * 60 + Number(x), 0));
  }

  async function save() {
    setSaving(true);
    try {
      await saveTranscript(recording, textToTranscript(text, original));
      onSaved();
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Transcript" className="fixed inset-0 z-50 flex items-stretch justify-center bg-ink/50 p-2 sm:p-6">
      <div className="flex w-full max-w-4xl flex-col gap-3 rounded-2xl bg-white p-5 shadow-xl dark:bg-dark-card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Transcript: {recording.title}</h2>
            <p className="text-xs text-muted">
              Correct mis-heard words, then save. Lines marked “?” were unclear to Whisper ({unclear}). Put the cursor on a line and press “Play this line” to hear it.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-muted hover:bg-mist">
            <X className="h-5 w-5" />
          </button>
        </div>
        <LecturePlayer ref={player} recording={recording} />
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs font-medium">
            Mis-heard word
            <input value={find} onChange={(e) => setFind(e.target.value)} className={smallInputCls} placeholder="for example: four year" />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium">
            Correct word
            <input value={by} onChange={(e) => setBy(e.target.value)} className={smallInputCls} placeholder="Fourier" />
          </label>
          <button type="button" onClick={replaceAll} disabled={!find.trim()} className={secondaryBtn}>
            Replace everywhere
          </button>
          <button type="button" onClick={playLine} className={secondaryBtn}>
            Play this line
          </button>
          {note && (
            <span role="status" className="text-xs text-muted">
              {note}
            </span>
          )}
        </div>
        <textarea
          ref={area}
          aria-label="Transcript text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={`${inputCls} min-h-[40vh] flex-1 font-mono text-[13px] leading-6`}
          spellCheck
        />
        <div className="flex gap-2">
          <button type="button" onClick={save} disabled={saving} className={primaryBtn}>
            {saving ? "Saving…" : "Save transcript"}
          </button>
          <button type="button" onClick={onClose} className={secondaryBtn}>
            Close without saving
          </button>
        </div>
      </div>
    </div>
  );
}
