"use client";

/**
 * Lectures and class notes (CA-19 to CA-21, SM-19 to SM-32):
 * record or upload → transcribe (free: Groq Whisper Large v3; paid, only on request) → correct the transcript → AI class note in the
 * teacher's style from the transcript and the slides (Gemini) → review → publish to Study Materials.
 */
import { DriveNote } from "@/components/DriveNote";
import { FileText, Headphones, Mic, NotebookPen, Palette, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { JOB_EVENT, aiJobs, askToNotify, type AiJob } from "@/lib/ai-jobs";
import { driveCourse } from "@/lib/google-drive";
import { updateNotePdf } from "@/components/notes/note-material";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import {
  addSegment,
  classNoteMaterial,
  createNote,
  deleteAudioOnly,
  deleteNote,
  deleteRecording,
  fmtTime,
  isOnline,
  listNotes,
  listRecordings,
  noteInputs,
  noteTitle,
  paidMinutesThisMonth,
  recordingSeconds,
  transcriptionProviders,
  transcriptState,
  transcriptToText,
  updateNote,
  type ClassNote,
  type LectureRecording,
  type Provider,
} from "@/lib/class-notes";
import { generateMastery } from "@/lib/mastery";
import { getSupabaseClient } from "@/lib/supabase";
import { deleteCode } from "@/lib/continuous-assessment";
import { listPending, removePending } from "@/lib/lecture-audio";
import { topicTree } from "@/lib/materials";
import type { Course, WorkspaceState } from "@/lib/store";
import { LecturePlayer } from "./lectures/LecturePlayer";
import { NewLecture } from "./lectures/NewLecture";
import { NoteEditor } from "./lectures/NoteEditor";
import { StyleDialog } from "./lectures/StyleDialog";
import { TranscriptEditor } from "./lectures/TranscriptEditor";
import { dangerQuietBtn, inputCls, primaryBtn, quietBtn, secondaryBtn, sectionTitle } from "./ui";

type Props = {
  course: Course;
  state: WorkspaceState;
  onApply: (fn: (prev: WorkspaceState) => WorkspaceState) => void;
};

export function LectureNotesPanel({ course, state, onApply }: Props) {
  const [recordings, setRecordings] = useState<LectureRecording[] | null>(null);
  const [notes, setNotes] = useState<ClassNote[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [jobs, setJobs] = useState<AiJob[]>([]);
  const [providers, setProviders] = useState<{ free: boolean; paid: boolean }>({ free: true, paid: false });
  const [paidMinutes, setPaidMinutes] = useState<number | null>(null);
  const [cleanAudio, setCleanAudio] = useState(true);
  const [messages, setMessages] = useState<Record<string, { ok: boolean; text: string }>>({});
  const [transcriptOf, setTranscriptOf] = useState<LectureRecording | null>(null);
  const [setupFor, setSetupFor] = useState<LectureRecording | null>(null);
  const [editing, setEditing] = useState<ClassNote | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const [listening, setListening] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [confirm, setConfirm] = useState<{ kind: "recording" | "audio" | "note"; id: string; label: string; code: string } | null>(null);
  const online = isOnline();
  const topicName = useMemo(() => new Map(topicTree(state, course.id).flatMap((g) => g.topics.map((t) => [t.id, t.title] as const))), [state, course.id]);

  const refresh = useCallback(async () => {
    try {
      const [r, n] = await Promise.all([listRecordings(course.id), listNotes(course.id)]);
      setRecordings(r);
      setNotes(n);
      setWaiting((await listPending(course.id)).length);
      setError(null);
    } catch (e) {
      setRecordings([]);
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [course.id]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const say = (id: string, ok: boolean, text: string) => setMessages((m) => ({ ...m, [id]: { ok, text } }));

  // Background work: progress from the job runner; when a job of this course ends, show the result here.
  useEffect(() => {
    try {
      setCleanAudio(localStorage.getItem("eduloom:clean-audio") !== "off");
    } catch {
      /* default on */
    }
    const r = aiJobs();
    setJobs(r.jobs());
    const off = r.subscribe(setJobs);
    const on = (e: Event) => {
      const j = (e as CustomEvent<AiJob>).detail;
      if (j.courseId !== course.id) return;
      if (j.status === "failed") say(j.recordingId, false, j.error ?? "The AI work stopped.");
      else if (j.kind === "transcribe") say(j.recordingId, true, "Transcribed. Check the transcript for mis-heard technical words, then write the class note.");
      else
        say(
          j.recordingId,
          true,
          `Class note written. Open it below to review and publish.${j.pdfTopics?.length ? " It was also added to Study Materials as a PDF under its topic, hidden from students until you publish it." : ""}`
        );
      void refresh();
      if (j.provider === "paid") void paidMinutesThisMonth().then(setPaidMinutes);
    };
    window.addEventListener(JOB_EVENT, on);
    return () => {
      off();
      window.removeEventListener(JOB_EVENT, on);
    };
  }, [course.id, refresh]);

  useEffect(() => {
    if (!online) return;
    void transcriptionProviders(course.id).then(setProviders);
    void paidMinutesThisMonth().then(setPaidMinutes);
  }, [course.id, online]);

  const jobFor = (recId: string) => jobs.find((j) => j.recordingId === recId && (j.status === "running" || j.status === "queued"));

  /** Transcription runs in the background; the teacher can leave this page. */
  function transcribe(rec: LectureRecording, force = false, provider: Provider = "free") {
    askToNotify();
    setMessages(({ [rec.id]: _drop, ...rest }) => rest);
    aiJobs().enqueue({
      kind: "transcribe",
      courseId: course.id,
      courseCode: course.code,
      recordingId: rec.id,
      title: rec.title || "Lecture",
      lectureDate: rec.lectureDate,
      provider,
      clean: cleanAudio,
      force,
    });
  }

  function writeInBackground(rec: LectureRecording, note: { materialIds: string[]; instruction: string }) {
    askToNotify();
    setMessages(({ [rec.id]: _drop, ...rest }) => rest);
    aiJobs().enqueue({
      kind: "note",
      courseId: course.id,
      courseCode: course.code,
      recordingId: rec.id,
      title: rec.title || "Lecture",
      lectureDate: rec.lectureDate,
      provider: "free",
      clean: cleanAudio,
      force: false,
      note: { materialIds: note.materialIds, topicIds: rec.topicIds, instruction: note.instruction },
    });
  }

  function setClean(on: boolean) {
    setCleanAudio(on);
    try {
      localStorage.setItem("eduloom:clean-audio", on ? "on" : "off");
    } catch {
      /* not kept */
    }
  }

  async function uploadWaiting() {
    const parts = await listPending(course.id);
    for (const p of parts) {
      const rec = recordings?.find((r) => r.id === p.recordingId);
      if (!rec) continue;
      try {
        await addSegment(rec, p.idx, p.blob, p.offsetS, p.durationS, undefined, driveCourse(course));
        await removePending(p.recordingId, p.idx);
      } catch (e) {
        setError(`A waiting part could not be uploaded yet: ${e instanceof Error ? e.message : String(e)}`);
        break;
      }
    }
    await refresh();
  }

  async function publish(note: ClassNote, md: string, visible: boolean) {
    const existing = note.materialItemId ? state.materials.find((m) => m.id === note.materialItemId) : undefined;
    const sort = Math.max(0, ...state.materials.filter((m) => m.courseId === course.id).map((m) => m.sortOrder)) + 1;
    const item = classNoteMaterial(note, md, sort, visible, existing);
    onApply((prev) => ({
      ...prev,
      materials: prev.materials.some((m) => m.id === item.id) ? prev.materials.map((m) => (m.id === item.id ? item : m)) : [...prev.materials, item],
    }));
    await updateNote(note.id, { approvedMd: md, status: "approved", materialItemId: item.id });
    // The note's PDF in Study Materials (added for a topic without material) gets the approved text.
    const rec = recordings?.find((r) => r.id === note.recordingId);
    await updateNotePdf(state, { id: note.id, courseId: course.id, date: rec?.lectureDate ?? "" }, md, visible, onApply).catch(() => false);
    // The Mastery check (20 objective questions) is written from the published note, in the background.
    if (getSupabaseClient()) void generateMastery(course.id, note.id).catch(() => undefined);
    const next = { ...note, approvedMd: md, status: "approved" as const, materialItemId: item.id };
    setEditing(next);
    await refresh();
  }

  async function doDelete() {
    if (!confirm) return;
    const c = confirm;
    setConfirm(null);
    try {
      if (c.kind === "note") {
        const n = notes.find((x) => x.id === c.id);
        await deleteNote(c.id);
        if (n?.materialItemId) onApply((prev) => ({ ...prev, materials: prev.materials.filter((m) => m.id !== n.materialItemId) }));
      } else {
        const rec = recordings?.find((r) => r.id === c.id);
        if (rec) await (c.kind === "audio" ? deleteAudioOnly(rec) : deleteRecording(rec));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    await refresh();
  }

  const editingRecording = editing?.recordingId ? (recordings?.find((r) => r.id === editing.recordingId) ?? null) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Lectures and class notes</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Record a lecture with a Bluetooth or any microphone, or upload a recording. EduLoom transcribes it with Whisper Large v3, then writes a class note in your teaching style from
            what you said and the slides you showed, with equations, graphs and diagrams. You check it and publish it to Study Materials.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setStyleOpen(true)} className={secondaryBtn}>
            <Palette className="h-4 w-4" /> My teaching style
          </button>
          {!adding && (
            <button type="button" onClick={() => setAdding(true)} className={primaryBtn}>
              <Mic className="h-4 w-4" /> Add a lecture
            </button>
          )}
        </div>
      </div>

      {online && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-line bg-white px-4 py-3 text-sm dark:bg-dark-card">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={cleanAudio} onChange={(e) => setClean(e.target.checked)} />
            Clean the audio before transcribing
            <span className="text-xs text-muted">(removes hum and hiss, evens out the volume)</span>
          </label>
          <DriveNote what="recordings" />
          <span className="text-xs text-muted">
            Paid transcription: {providers.paid ? "set up, used only when you choose it" : "not set up"}
            {providers.paid && paidMinutes !== null ? ` · ${paidMinutes} min this month` : ""}
          </span>
        </div>
      )}

      {!online && (
        <p className="rounded-lg bg-sky-tint p-3 text-sm">
          Local preview: you can record, listen and write notes yourself. Transcription and AI notes need the online system (Supabase with the “class-notes” function).
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">
          {error}
        </p>
      )}
      {waiting > 0 && (
        <p className="flex flex-wrap items-center gap-3 rounded-lg bg-butter-tint p-3 text-sm">
          {waiting} recorded part{waiting === 1 ? " is" : "s are"} waiting in this browser to be uploaded.
          <button type="button" onClick={uploadWaiting} className={secondaryBtn}>
            <UploadCloud className="h-4 w-4" /> Upload now
          </button>
        </p>
      )}

      {adding && (
        <NewLecture
          course={course}
          state={state}
          onCancel={() => setAdding(false)}
          onDone={async (rec, now) => {
            setAdding(false);
            await refresh();
            if (now) {
              const fresh = (await listRecordings(course.id)).find((r) => r.id === rec.id);
              if (fresh) void transcribe(fresh);
            }
          }}
        />
      )}

      <section aria-labelledby="lectures-list" className="space-y-3">
        <h3 id="lectures-list" className={sectionTitle}>
          Lectures
        </h3>
        {recordings === null && <p className="text-sm text-muted">Loading…</p>}
        {recordings?.length === 0 && !adding && <p className="text-sm text-muted">No lectures yet. Use “Add a lecture” to record one or upload a recording.</p>}
        <ul className="space-y-3">
          {recordings?.map((rec) => {
            const st = transcriptState(rec);
            const job = jobFor(rec.id);
            const stage = job ? job.stage || "Waiting to start…" : null;
            const msg = messages[rec.id];
            const recNotes = notes.filter((n) => n.recordingId === rec.id);
            const hasAudio = rec.segments.some((s) => s.storagePath);
            const langs = [...new Set(rec.segments.map((s) => s.detectedLanguage).filter(Boolean))];
            return (
              <li key={rec.id} className="rounded-2xl border border-line bg-white p-4 dark:bg-dark-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">{rec.title || "Lecture"}</p>
                    <p className="text-xs text-muted">
                      {new Date(`${rec.lectureDate}T00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · {fmtTime(recordingSeconds(rec))} ·{" "}
                      {rec.segments.length} part{rec.segments.length === 1 ? "" : "s"} · {rec.source === "uploaded" ? "uploaded" : "recorded"}
                      {langs.length ? ` · heard: ${langs.join(", ")}` : ""}
                    </p>
                    {rec.topicIds.length > 0 && <p className="mt-1 text-xs text-muted">Topics: {rec.topicIds.map((t) => topicName.get(t) ?? "a removed topic").join("; ")}</p>}
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${st === "done" ? "bg-sage-tint" : st === "partial" ? "bg-butter-tint" : "bg-mist"}`}
                    aria-label={`Transcript: ${st === "done" ? "ready" : st === "partial" ? "partly done" : "not yet"}`}
                  >
                    {st === "done" ? "Transcript ready" : st === "partial" ? "Transcript partly done" : "Not transcribed"}
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap gap-2">
                  {st !== "done" && hasAudio && online && (
                    <>
                      <button type="button" onClick={() => transcribe(rec, false, "free")} disabled={Boolean(stage)} className={primaryBtn}>
                        <FileText className="h-4 w-4" /> {st === "partial" ? "Finish with free transcription" : "Free transcription"}
                      </button>
                      <button
                        type="button"
                        onClick={() => transcribe(rec, false, "paid")}
                        disabled={Boolean(stage) || !providers.paid}
                        title={providers.paid ? "Uses your paid speech-to-text account" : "Not set up: add PAID_TRANSCRIPTION_API_KEY in Supabase (Edge Functions → Secrets)"}
                        className={secondaryBtn}
                      >
                        <FileText className="h-4 w-4" /> {st === "partial" ? "Finish with paid transcription" : "Paid transcription"}
                      </button>
                    </>
                  )}
                  {st !== "none" && (
                    <button type="button" onClick={() => setTranscriptOf(rec)} className={secondaryBtn}>
                      <FileText className="h-4 w-4" /> Transcript
                    </button>
                  )}
                  {(st === "done" || (online && hasAudio)) && (
                    <button type="button" onClick={() => setSetupFor(rec)} disabled={Boolean(stage)} className={st === "done" ? primaryBtn : secondaryBtn}>
                      <NotebookPen className="h-4 w-4" /> Write class note
                    </button>
                  )}
                  {st === "none" && !(online && hasAudio) && (
                    <button type="button" onClick={() => setSetupFor(rec)} className={secondaryBtn}>
                      <NotebookPen className="h-4 w-4" /> Write the note myself
                    </button>
                  )}
                  {hasAudio && (
                    <button type="button" onClick={() => setListening((x) => (x === rec.id ? null : rec.id))} className={quietBtn} aria-expanded={listening === rec.id}>
                      <Headphones className="h-4 w-4" /> Listen
                    </button>
                  )}
                  {st === "done" && hasAudio && online && (
                    <span className="inline-flex items-center gap-1">
                      <button type="button" onClick={() => transcribe(rec, true, "free")} disabled={Boolean(stage)} className={quietBtn}>
                        <RefreshCw className="h-4 w-4" /> Transcribe again (free)
                      </button>
                      {providers.paid && (
                        <button type="button" onClick={() => transcribe(rec, true, "paid")} disabled={Boolean(stage)} className={quietBtn}>
                          <RefreshCw className="h-4 w-4" /> Transcribe again (paid)
                        </button>
                      )}
                    </span>
                  )}
                  {hasAudio && st === "done" && online && (
                    <button
                      type="button"
                      onClick={() => setConfirm({ kind: "audio", id: rec.id, label: rec.title, code: deleteCode(rec.title || "AUDIO") })}
                      className={dangerQuietBtn}
                    >
                      Delete audio, keep transcript
                    </button>
                  )}
                  <button type="button" onClick={() => setConfirm({ kind: "recording", id: rec.id, label: rec.title, code: deleteCode(rec.title || "LECTURE") })} className={dangerQuietBtn}>
                    <Trash2 className="h-4 w-4" /> Delete
                  </button>
                </div>

                {listening === rec.id && (
                  <div className="mt-3">
                    <LecturePlayer recording={rec} />
                  </div>
                )}
                {(stage || msg) && (
                  <p role="status" className={`mt-3 rounded-lg p-2.5 text-sm ${msg && !msg.ok && !stage ? "bg-peach-tint text-rose" : "bg-sky-tint"}`}>
                    {stage ? `${stage} You can leave this page; you will be told when it is done.` : msg?.text}
                  </p>
                )}

                {recNotes.length > 0 && (
                  <ul aria-label="Class notes of this lecture" className="mt-3 space-y-1 border-t border-line pt-3">
                    {recNotes.map((n) => (
                      <li key={n.id} className="flex flex-wrap items-center gap-2 text-sm">
                        <NotebookPen className="h-4 w-4 text-muted" />
                        <button type="button" onClick={() => setEditing(n)} className="font-medium underline decoration-line underline-offset-4 hover:decoration-clay">
                          {noteTitle(n.approvedMd ?? n.draftMd, "Class note")}
                        </button>
                        <span className={`rounded-full px-2 py-0.5 text-xs ${n.status === "approved" ? "bg-sage-tint" : "bg-butter-tint"}`}>
                          {n.status === "approved" ? "Published" : "Draft"}
                        </span>
                        <button type="button" onClick={() => setConfirm({ kind: "note", id: n.id, label: noteTitle(n.draftMd, "note"), code: deleteCode("NOTE") })} className={dangerQuietBtn}>
                          Delete
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {setupFor && (
        <NoteSetup
          rec={setupFor}
          course={course}
          state={state}
          online={online}
          onClose={() => setSetupFor(null)}
          onWriteWithAi={(note) => writeInBackground(setupFor, note)}
          onCreated={async (n) => {
            setSetupFor(null);
            await refresh();
            setEditing(n);
          }}
        />
      )}
      {transcriptOf && (
        <TranscriptEditor
          recording={transcriptOf}
          onClose={() => setTranscriptOf(null)}
          onSaved={async () => {
            setTranscriptOf(null);
            say(transcriptOf.id, true, "Transcript saved. Write the class note again to use your corrections.");
            await refresh();
          }}
        />
      )}
      {editing && <NoteEditor note={editing} recording={editingRecording} state={state} onClose={() => setEditing(null)} onChanged={refresh} onPublish={publish} />}
      {styleOpen && <StyleDialog courseId={course.id} onClose={() => setStyleOpen(false)} />}
      {confirm && (
        <ConfirmDeleteDialog
          title={confirm.kind === "note" ? "Delete this class note?" : confirm.kind === "audio" ? "Delete the audio?" : "Delete this lecture?"}
          message={
            confirm.kind === "note"
              ? "The note and its published copy in Study Materials are deleted. Students will no longer see it."
              : confirm.kind === "audio"
                ? "The audio files are deleted to free storage. The transcript and notes are kept, but the ▶ time links will no longer play."
                : "The recording, its audio and its transcript are deleted. Class notes already written are kept."
          }
          code={confirm.code}
          confirmLabel="Delete"
          onConfirm={doDelete}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  );
}

/** Choose the inputs and write the note (SM-20): with AI, or by hand from the transcript. */
function NoteSetup({
  rec,
  course,
  state,
  online,
  onClose,
  onCreated,
  onWriteWithAi,
}: {
  rec: LectureRecording;
  course: Course;
  state: WorkspaceState;
  online: boolean;
  onClose: () => void;
  onCreated: (n: ClassNote) => void;
  onWriteWithAi: (note: { materialIds: string[]; instruction: string }) => void;
}) {
  const offered = noteInputs(state, course.id, rec.topicIds);
  const others = state.materials.filter((m) => m.courseId === course.id && m.kind === "file" && !offered.includes(m));
  const [chosen, setChosen] = useState<string[]>(offered.map((m) => m.id));
  const [instruction, setInstruction] = useState("");
  const transcribed = transcriptState(rec) === "done";
  const canTranscribe = rec.segments.some((s) => s.storagePath);

  /** The note is written in the background; the dialog closes at once. */
  function withAi() {
    onWriteWithAi({ materialIds: chosen, instruction });
    onClose();
  }

  async function byHand() {
    const segs = rec.segments.flatMap((s) => s.transcript ?? []);
    const draft = [
      `# ${rec.title || "Class note"}`,
      `*${rec.lectureDate} · ${course.code}*`,
      "",
      "## After this lecture you should be able to",
      "- ",
      "",
      "## Main ideas",
      "",
      "## Summary",
      "",
      "## Practice questions",
      "1. ",
      ...(segs.length ? ["", "## Transcript (delete this section when the note is ready)", "", "```text", transcriptToText(segs), "```"] : []),
    ].join("\n");
    const n = await createNote({ courseId: course.id, recordingId: rec.id, topicIds: rec.topicIds, materialIds: chosen, instruction: "", draftMd: draft, model: "" });
    onCreated(n);
  }

  const box = (m: (typeof offered)[number]) => (
    <label key={m.id} className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={chosen.includes(m.id)} onChange={(e) => setChosen((p) => (e.target.checked ? [...p, m.id] : p.filter((x) => x !== m.id)))} />
      {m.title}
    </label>
  );

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="note-setup-title" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-3">
      <div className="max-h-[90vh] w-full max-w-xl overflow-auto rounded-2xl bg-white p-6 shadow-xl dark:bg-dark-card">
        <h2 id="note-setup-title" className="text-lg font-bold">
          Class note: {rec.title}
        </h2>
        <p className="mt-1 text-xs text-muted">The note is written from the transcript and the slides or files you showed in class. Choose them below.</p>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">Slides and files shown in this lecture</legend>
          <div className="mt-2 max-h-48 space-y-1 overflow-auto rounded-lg border border-line p-3">
            {offered.length ? offered.map(box) : <p className="text-xs text-muted">No files on this lecture's topics. The note will be written from the transcript alone.</p>}
            {others.length > 0 && (
              <details className="pt-1">
                <summary className="cursor-pointer text-xs text-muted">Other files of this course</summary>
                <div className="mt-1 space-y-1">{others.map(box)}</div>
              </details>
            )}
          </div>
        </fieldset>
        <label className="mt-4 flex flex-col gap-1 text-sm font-medium">
          Instruction (optional)
          <textarea value={instruction} onChange={(e) => setInstruction(e.target.value)} rows={3} maxLength={1000} className={inputCls} placeholder="For example: include all three solved problems; add the derivation from the board; keep it to 4 pages" />
        </label>
        <p className="mt-3 text-xs text-muted">
          {transcribed
            ? "The note is written in the background: you can close this and keep working. You will be told when it is ready."
            : "The lecture is transcribed first (free transcription), then the note is written, all in the background."}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          {online && (transcribed || canTranscribe) && (
            <button type="button" onClick={withAi} className={primaryBtn}>
              <NotebookPen className="h-4 w-4" /> {transcribed ? "Write with AI" : "Transcribe and write with AI"}
            </button>
          )}
          <button type="button" onClick={byHand} className={secondaryBtn}>
            Write it myself
          </button>
          <button type="button" onClick={onClose} className={quietBtn}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
