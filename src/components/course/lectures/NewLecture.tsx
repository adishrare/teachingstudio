"use client";

/**
 * Record a lecture now, or upload one recorded on another device (CA-19, CA-20).
 * A Bluetooth microphone paired through the computer's or phone's Bluetooth settings is listed with
 * the other microphones. Each 10-minute part is uploaded as soon as it ends; a part that cannot be
 * uploaded waits in this browser and is retried.
 */
import { driveCourse } from "@/lib/google-drive";
import { Bluetooth, Mic, Pause, Play, Square, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { addSegment, createRecording, fmtTime, type Language, type LectureRecording } from "@/lib/class-notes";
import {
  AUDIO_ACCEPT,
  LectureRecorder,
  listInputs,
  prepareUpload,
  removePending,
  savePending,
  supportsRecording,
  type AudioInput,
} from "@/lib/lecture-audio";
import { topicTree } from "@/lib/materials";
import type { Course, WorkspaceState } from "@/lib/store";
import { inputCls, primaryBtn, secondaryBtn } from "../ui";

type PartState = { idx: number; status: "uploading" | "saved" | "waiting"; progress: number };

const today = () => new Date().toLocaleDateString("en-CA");

export function NewLecture({
  course,
  state,
  onDone,
  onCancel,
}: {
  course: Course;
  state: WorkspaceState;
  onDone: (rec: LectureRecording, transcribeNow: boolean) => void;
  onCancel: () => void;
}) {
  const tree = topicTree(state, course.id);
  const [mode, setMode] = useState<"record" | "upload">(supportsRecording() ? "record" : "upload");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today());
  const [topicIds, setTopicIds] = useState<string[]>([]);
  const [language, setLanguage] = useState<Language>("auto");
  const [inputs, setInputs] = useState<AudioInput[] | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"setup" | "recording" | "paused" | "finishing" | "done">("setup");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [parts, setParts] = useState<PartState[]>([]);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const recRef = useRef<LectureRecording | null>(null);
  const recorder = useRef<LectureRecorder | null>(null);
  const pending = useRef<Promise<void>[]>([]);

  useEffect(() => {
    if (phase !== "recording" && phase !== "paused") return;
    const t = setInterval(() => setElapsed(recorder.current?.elapsed() ?? 0), 500);
    return () => clearInterval(t);
  }, [phase]);

  // Leaving the page while recording would lose the current part.
  useEffect(() => {
    if (phase !== "recording" && phase !== "paused") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  const topicTitles = tree.flatMap((g) => g.topics).filter((t) => topicIds.includes(t.id)).map((t) => t.title);
  const lectureTitle = () => title.trim() || topicTitles.join(", ").slice(0, 200) || `Lecture of ${date}`;

  async function findMics() {
    setError(null);
    try {
      const list = await listInputs();
      setInputs(list);
      const bt = list.find((d) => d.bluetooth);
      if (bt) setDeviceId(bt.deviceId);
    } catch {
      setError("Microphone access was refused. Allow the microphone for this site in the browser's settings, then try again.");
    }
  }

  function setPart(idx: number, patch: Partial<PartState>) {
    setParts((prev) => {
      const has = prev.some((p) => p.idx === idx);
      const next = has ? prev.map((p) => (p.idx === idx ? { ...p, ...patch } : p)) : [...prev, { idx, status: "uploading" as const, progress: 0, ...patch }];
      return next.sort((a, b) => a.idx - b.idx);
    });
  }

  function storePart(blob: Blob, idx: number, offsetS: number, durationS: number) {
    const rec = recRef.current!;
    setPart(idx, { status: "uploading", progress: 0 });
    const job = (async () => {
      try {
        await addSegment(rec, idx, blob, offsetS, durationS, (f) => setPart(idx, { progress: f }), driveCourse(course));
        setPart(idx, { status: "saved", progress: 1 });
      } catch {
        await savePending({ recordingId: rec.id, courseId: rec.courseId, idx, offsetS, durationS, blob }).catch(() => undefined);
        setPart(idx, { status: "waiting" });
        // One more try after a short wait (a dropped connection often comes back).
        await new Promise((r) => setTimeout(r, 15000));
        try {
          await addSegment(rec, idx, blob, offsetS, durationS, undefined, driveCourse(course));
          await removePending(rec.id, idx).catch(() => undefined);
          setPart(idx, { status: "saved", progress: 1 });
        } catch {
          /* stays waiting; the list offers "Upload waiting parts" */
        }
      }
    })();
    pending.current.push(job);
  }

  async function start() {
    setError(null);
    try {
      recRef.current = await createRecording({ courseId: course.id, lectureDate: date, title: lectureTitle(), topicIds, language, source: "recorded" });
      // Browser tests shorten the parts (seconds instead of 10 minutes) to check uploads during recording.
      const testSeconds = Number(sessionStorage.getItem("ts_test_segment_seconds")) || undefined;
      const r = new LectureRecorder({
        deviceId: deviceId || undefined,
        segmentSeconds: testSeconds,
        onSegment: storePart,
        onLevel: setLevel,
        onError: (m) => setError(m),
      });
      await r.start();
      recorder.current = r;
      setPhase("recording");
    } catch (e) {
      setError(
        e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError")
          ? "Microphone access was refused. Allow the microphone for this site in the browser's settings, then try again."
          : e instanceof DOMException && e.name === "NotFoundError"
            ? "That microphone is not connected. Check the Bluetooth connection and press Find microphones again."
            : e instanceof Error
              ? e.message
              : String(e)
      );
    }
  }

  async function end() {
    setPhase("finishing");
    await recorder.current?.stop();
    await Promise.all(pending.current);
    setPhase("done");
  }

  async function upload(file: File) {
    setError(null);
    try {
      setUploadStage("Checking the file");
      const prepared = await prepareUpload(file, (s, f) => setUploadStage(`${s} (${Math.round(f * 100)}%)`));
      recRef.current = await createRecording({ courseId: course.id, lectureDate: date, title: lectureTitle(), topicIds, language, source: "uploaded" });
      for (let i = 0; i < prepared.length; i++) {
        const p = prepared[i]!;
        setUploadStage(`Uploading part ${i + 1} of ${prepared.length}`);
        storePart(p.blob, i, p.offsetS, p.durationS);
        await pending.current[pending.current.length - 1];
      }
      setUploadStage(null);
      setPhase("done");
    } catch (e) {
      setUploadStage(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const live = phase === "recording" || phase === "paused" || phase === "finishing";
  const waiting = parts.filter((p) => p.status === "waiting").length;

  return (
    <section aria-label="New lecture" className="space-y-4 rounded-2xl border border-line bg-white p-5 dark:bg-dark-card">
      {phase === "setup" && (
        <>
          <div role="tablist" aria-label="How to add the lecture" className="flex gap-2">
            {supportsRecording() && (
              <button type="button" role="tab" aria-selected={mode === "record"} onClick={() => setMode("record")} className={mode === "record" ? primaryBtn : secondaryBtn}>
                <Mic className="h-4 w-4" /> Record now
              </button>
            )}
            <button type="button" role="tab" aria-selected={mode === "upload"} onClick={() => setMode("upload")} className={mode === "upload" ? primaryBtn : secondaryBtn}>
              <Upload className="h-4 w-4" /> Upload a recording
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_10rem_12rem]">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Lecture title
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={topicTitles.join(", ") || "For example: Z-transform and its ROC"} className={inputCls} maxLength={200} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Date
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Language spoken
              <select value={language} onChange={(e) => setLanguage(e.target.value as Language)} className={inputCls}>
                <option value="auto">Detect (English, Bengali or mixed)</option>
                <option value="en">English</option>
                <option value="bn">Bengali</option>
                <option value="hi">Hindi</option>
              </select>
            </label>
          </div>

          {tree.length > 0 && (
            <fieldset>
              <legend className="text-sm font-medium">Topics taught</legend>
              <div className="mt-2 max-h-44 space-y-2 overflow-auto rounded-lg border border-line p-3">
                {tree.map((g) => (
                  <div key={g.module}>
                    <p className="text-xs font-semibold text-muted">{g.module}</p>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {g.topics.map((t) => (
                        <label key={t.id} className="flex items-center gap-1.5 text-sm">
                          <input
                            type="checkbox"
                            checked={topicIds.includes(t.id)}
                            onChange={(e) => setTopicIds((p) => (e.target.checked ? [...p, t.id] : p.filter((x) => x !== t.id)))}
                          />
                          {t.title}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
          )}

          {mode === "record" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-sm font-medium">
                  Microphone
                  <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className={inputCls} disabled={!inputs}>
                    <option value="">{inputs ? "The system's default microphone" : "Press Find microphones"}</option>
                    {inputs?.map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                        {d.bluetooth ? " (Bluetooth)" : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={findMics} className={secondaryBtn}>
                  <Bluetooth className="h-4 w-4" /> Find microphones
                </button>
              </div>
              <p className="text-xs text-muted">
                To use a Bluetooth microphone, pair it first in the Bluetooth settings of this computer or phone, then press Find microphones. Keep this page open and the
                device awake while recording; the audio is saved every 10 minutes.
              </p>
              <p className="rounded-lg bg-sky-tint p-3 text-xs">Tell the class that the lecture is being recorded. Student names heard in the recording are removed before the transcript is sent to AI.</p>
              <button type="button" onClick={start} className={primaryBtn}>
                <Mic className="h-4 w-4" /> Start recording
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="flex flex-col gap-1 text-sm font-medium">
                Recording file
                <input
                  type="file"
                  accept={AUDIO_ACCEPT}
                  disabled={uploadStage !== null}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void upload(f);
                    e.target.value = "";
                  }}
                  className="text-sm"
                />
              </label>
              <p className="text-xs text-muted">MP3, M4A, WAV, OGG, WebM or FLAC from a phone, a voice recorder or a Bluetooth recorder. Files over 24 MB are compressed here first.</p>
              {uploadStage && (
                <p role="status" className="text-sm font-semibold">
                  {uploadStage}…
                </p>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">
              {error}
            </p>
          )}
          <button type="button" onClick={onCancel} className="text-sm font-semibold text-muted underline underline-offset-4">
            Cancel
          </button>
        </>
      )}

      {live && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <span className={`inline-flex h-3 w-3 rounded-full ${phase === "recording" ? "animate-pulse bg-rose" : "bg-muted"}`} aria-hidden="true" />
            <p className="text-sm font-semibold">{phase === "recording" ? "Recording" : phase === "paused" ? "Paused" : "Saving the last part"}</p>
            <p className="font-heading text-3xl font-bold tabular-nums" aria-label={`Recorded ${fmtTime(elapsed)}`}>
              {fmtTime(elapsed)}
            </p>
            <div className="h-2 w-40 overflow-hidden rounded-full bg-mist" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
              <div className="h-full rounded-full bg-slate transition-[width] duration-100" style={{ width: `${Math.round(level * 100)}%` }} />
            </div>
          </div>
          <p className="text-sm text-muted">{recRef.current?.title}</p>
          <div className="flex flex-wrap gap-2">
            {phase === "recording" && (
              <button type="button" onClick={() => (recorder.current?.pause(), setPhase("paused"))} className={secondaryBtn}>
                <Pause className="h-4 w-4" /> Pause
              </button>
            )}
            {phase === "paused" && (
              <button type="button" onClick={() => (recorder.current?.resume(), setPhase("recording"))} className={secondaryBtn}>
                <Play className="h-4 w-4" /> Resume
              </button>
            )}
            <button type="button" onClick={end} disabled={phase === "finishing"} className={primaryBtn}>
              <Square className="h-4 w-4" /> End lecture
            </button>
          </div>
          <PartsList parts={parts} />
          {error && (
            <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">
              {error}
            </p>
          )}
        </div>
      )}

      {phase === "done" && recRef.current && (
        <div className="space-y-3">
          <p className="text-sm font-semibold" role="status">
            Lecture saved: {parts.filter((p) => p.status === "saved").length} part{parts.length === 1 ? "" : "s"}
            {waiting ? `, ${waiting} waiting to upload (they are kept in this browser and can be uploaded from the list)` : ""}.
          </p>
          <PartsList parts={parts} />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onDone(recRef.current!, true)} className={primaryBtn} disabled={waiting > 0}>
              Transcribe now
            </button>
            <button type="button" onClick={() => onDone(recRef.current!, false)} className={secondaryBtn}>
              Later
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function PartsList({ parts }: { parts: PartState[] }) {
  if (!parts.length) return null;
  return (
    <ul aria-label="Audio parts" className="flex flex-wrap gap-2 text-xs">
      {parts.map((p) => (
        <li key={p.idx} className="rounded-full border border-line px-2.5 py-1">
          Part {p.idx + 1}: {p.status === "saved" ? "saved" : p.status === "waiting" ? "waiting to upload" : `uploading ${Math.round(p.progress * 100)}%`}
        </li>
      ))}
    </ul>
  );
}
