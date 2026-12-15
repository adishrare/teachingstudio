"use client";

/**
 * Teach a class from the app (CA-16 to CA-22, SM-22).
 *
 * "Start presentation" on a PDF or slide file in Study Materials starts the class:
 *  - a PDF opens full screen in the built-in presenter (next/previous with the keyboard, a clicker or
 *    the mouse; slide number; laser pointer; black or white screen), and every slide change is timed;
 *  - a PowerPoint/Keynote file is opened in the computer's presentation app (a browser cannot run it),
 *    while this screen keeps the class clock, the recording and the End class button;
 *  - the lecture audio is recorded (if chosen) in 10-minute parts that upload during the class.
 * "End class" stops the presentation and the recording, keeps the slide timeline with the lecture,
 * marks the chosen topics as covered on that date in the lesson plan, and offers the class note now or
 * later and the class's assessment.
 */
import Link from "next/link";
import { ChevronLeft, ChevronRight, Eraser, Expand, Mic, MousePointer2, Palette, Pause, Pencil, Play, Square, Trash2, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { aiJobs } from "@/lib/ai-jobs";
import { addSegment, createRecording, fmtTime, noteInputs, saveClassLog, type Language, type LectureRecording } from "@/lib/class-notes";
import { classLength, logSlide, markCovered, presentable, slidesShown, type SlideMark } from "@/lib/class-session";
import { driveCourse } from "@/lib/google-drive";
import { LectureRecorder, listInputs, removePending, savePending, supportsRecording, type AudioInput } from "@/lib/lecture-audio";
import { getFile, saveBlob } from "@/lib/material-storage";
import { currentVersion, topicTree } from "@/lib/materials";
import type { Course, MaterialItem, WorkspaceState } from "@/lib/store";
import { inputCls, primaryBtn, secondaryBtn } from "../course/ui";
import { BOARDS, boardById, defaultPen, PENS, SIZES, type Stroke } from "./boards";
import { Sketch, type SketchHandle } from "./Sketch";
import { AnimLayer } from "./AnimLayer";
import { scanAnimations, type PdfAnimation } from "@/lib/pdf-animations";

type Phase = "setup" | "live" | "ending" | "ended";
/** The board on screen (an id from BOARDS), or null when the slides are showing. */
type Blank = null | string;
type PenMode = "none" | "pen" | "eraser";
type PdfDoc = Awaited<ReturnType<typeof import("pdfjs-dist").getDocument>["promise"]>;

const today = () => new Date().toLocaleDateString("en-CA");

export function ClassPresenter({
  course,
  state,
  material,
  onApply,
  onClose,
}: {
  course: Course;
  state: WorkspaceState;
  material: MaterialItem;
  onApply: (fn: (prev: WorkspaceState) => WorkspaceState) => void;
  onClose: () => void;
}) {
  const version = currentVersion(material);
  const kind = presentable(version);
  const syllabus = topicTree(state, course.id);
  const syllabusIds = new Set(state.topics.filter((t) => t.courseId === course.id && t.kind !== "lab").map((t) => t.id));

  const [phase, setPhase] = useState<Phase>("setup");
  const [date, setDate] = useState(today());
  const [topicIds, setTopicIds] = useState<string[]>(() => material.topicIds.filter((id) => syllabusIds.has(id)));
  const [record, setRecord] = useState(supportsRecording());
  const [language, setLanguage] = useState<Language>("auto");
  const [inputs, setInputs] = useState<AudioInput[] | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [recError, setRecError] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);

  // The class
  const [startedAt, setStartedAt] = useState<number>(0);
  const [clock, setClock] = useState(0);
  const [level, setLevel] = useState(0);
  const [partsSaved, setPartsSaved] = useState(0);
  const [partsWaiting, setPartsWaiting] = useState(0);
  const [summary, setSummary] = useState<{ seconds: number; slides: number; topics: string[]; logNote?: string; recording: LectureRecording | null } | null>(null);
  const recRef = useRef<LectureRecording | null>(null);
  const recorder = useRef<LectureRecorder | null>(null);
  const pending = useRef<Promise<void>[]>([]);
  const logRef = useRef<SlideMark[]>([]);

  // The presenter
  const root = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [blank, setBlank] = useState<Blank>(null);
  const [laser, setLaser] = useState(false);
  // Animations inside the PDF (made with the LaTeX animate package), found after the file is opened.
  const [anims, setAnims] = useState<{ list: PdfAnimation[]; frames: PdfDoc } | null>(null);
  const [animOn, setAnimOn] = useState<Record<string, boolean>>({});
  const [pageView, setPageView] = useState<number[] | null>(null);
  const animCache = useRef(new Map<string, ImageBitmap[]>());
  const animCount = useRef(0);
  const toggleAnimRef = useRef<() => void>(() => undefined);
  const [pen, setPen] = useState<PenMode>("none");
  const [penColor, setPenColor] = useState("red");
  const [penSize, setPenSize] = useState<(typeof SIZES)[number]["id"]>("m");
  const [inkCount, setInkCount] = useState(0);
  const penChosen = useRef(false);
  const ink = useRef(new Map<string, Stroke[]>());
  const sketch = useRef<SketchHandle | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [barVisible, setBarVisible] = useState(true);
  const [typed, setTyped] = useState("");
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const now = useCallback(() => (recorder.current ? recorder.current.elapsed() : (Date.now() - startedAt) / 1000), [startedAt]);

  // The class clock.
  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => setClock(Math.floor((Date.now() - startedAt) / 1000)), 500);
    return () => clearInterval(t);
  }, [phase, startedAt]);

  // Leaving the page during the class would lose the recording's current part.
  useEffect(() => {
    if (phase !== "live") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  // Draw the current slide to fit the screen, sharp on high-density displays.
  useEffect(() => {
    if (!doc || !canvas.current || phase !== "live") return;
    let live = true;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    const draw = async () => {
      const p = await doc.getPage(page);
      if (!live || !canvas.current) return;
      const box = canvas.current.closest("[data-slide-box]")!.getBoundingClientRect();
      setPageView(p.view);
      const vp1 = p.getViewport({ scale: 1 });
      const fit = Math.min(box.width / vp1.width, box.height / vp1.height);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const vp = p.getViewport({ scale: fit * dpr });
      const c = canvas.current;
      const off = document.createElement("canvas");
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      task = p.render({ canvas: off, canvasContext: off.getContext("2d")!, viewport: vp }) as unknown as { cancel(): void; promise: Promise<void> };
      try {
        await task.promise;
      } catch {
        return; // replaced by a newer slide
      }
      if (!live) return;
      c.width = off.width;
      c.height = off.height;
      c.style.width = `${Math.floor(vp.width / dpr)}px`;
      c.style.height = `${Math.floor(vp.height / dpr)}px`;
      c.getContext("2d")!.drawImage(off, 0, 0);
      c.dataset.page = String(page);
    };
    void draw();
    const onResize = () => void draw();
    window.addEventListener("resize", onResize);
    return () => {
      live = false;
      task?.cancel();
      window.removeEventListener("resize", onResize);
    };
  }, [doc, page, phase]);

  // Each visit to a slide starts its animation again, as the author set it.
  useEffect(() => {
    setAnimOn({});
  }, [page]);

  const openBoard = useCallback((id: string) => {
    const def = boardById(id);
    if (!def) return;
    setBlank(id);
    setPen("pen");
    if (!penChosen.current) setPenColor(defaultPen(def));
  }, []);
  // Leaving the board ends writing, so a click on the slide goes on to the next slide again.
  useEffect(() => {
    if (!blank) setPen("none");
  }, [blank]);

  const go = useCallback(
    (to: number) => {
      if (!pages) return;
      const n = Math.min(pages, Math.max(1, to));
      setBlank(null);
      setPage((cur) => {
        if (n !== cur) logRef.current = logSlide(logRef.current, now(), n);
        return n;
      });
    },
    [pages, now]
  );

  // Keyboard and presentation clickers (they send arrow / Page keys).
  useEffect(() => {
    if (phase !== "live" || kind !== "pdf" || confirmEnd) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, select, textarea")) return;
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "Z")) {
        sketch.current?.undo();
        e.preventDefault();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[0-9]$/.test(k)) return setTyped((t) => (t + k).slice(-4));
      if (k === "Enter" && typed) {
        go(Number(typed));
        setTyped("");
        return;
      }
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "n", "N", "Enter"].includes(k)) go(page + 1);
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p", "P"].includes(k)) go(page - 1);
      else if (k === "Home") go(1);
      else if (k === "End") go(pages);
      else if (k === "b" || k === "B" || k === ".") (blank === "black" ? setBlank(null) : openBoard("black"));
      else if (k === "w" || k === "W" || k === ",") (blank === "white" ? setBlank(null) : openBoard("white"));
      else if ((k === "a" || k === "A") && animCount.current) toggleAnimRef.current();
      else if (k === "d" || k === "D") setPen((m) => (m === "pen" ? "none" : "pen"));
      else if (k === "e" || k === "E") setPen((m) => (m === "eraser" ? "pen" : "eraser"));
      else if (k === "l" || k === "L") setLaser((x) => !x);
      else return;
      e.preventDefault();
      setTyped("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, kind, page, pages, blank, typed, go, confirmEnd, openBoard]);

  function wake() {
    setBarVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setBarVisible(false), 3000);
  }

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

  function storePart(blob: Blob, idx: number, offsetS: number, durationS: number) {
    const rec = recRef.current!;
    const job = (async () => {
      try {
        await addSegment(rec, idx, blob, offsetS, durationS, undefined, driveCourse(course));
        setPartsSaved((n) => n + 1);
      } catch {
        await savePending({ recordingId: rec.id, courseId: rec.courseId, idx, offsetS, durationS, blob }).catch(() => undefined);
        setPartsWaiting((n) => n + 1);
        await new Promise((r) => setTimeout(r, 15000));
        try {
          await addSegment(rec, idx, blob, offsetS, durationS, undefined, driveCourse(course));
          await removePending(rec.id, idx).catch(() => undefined);
          setPartsWaiting((n) => n - 1);
          setPartsSaved((n) => n + 1);
        } catch {
          /* stays waiting; Lectures and class notes offers "Upload waiting parts" */
        }
      }
    })();
    pending.current.push(job);
  }

  const topicTitles = () => syllabus.flatMap((g) => g.topics).filter((t) => topicIds.includes(t.id)).map((t) => t.title);

  /** Start presentation = start of the class. */
  async function start() {
    if (!version || !kind) return;
    setError(null);
    setRecError(null);
    // Full screen must be asked for in the click itself.
    if (kind === "pdf") root.current?.requestFullscreen?.().catch(() => undefined);
    let blob: Blob;
    try {
      blob = await getFile(version.storagePath);
    } catch (e) {
      document.fullscreenElement && void document.exitFullscreen().catch(() => undefined);
      setError(`The file could not be opened: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (kind === "pdf") {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const d = await pdfjs.getDocument({
          data: bytes.slice(),
          cMapUrl: "/pdfjs/cmaps/",
          cMapPacked: true,
          standardFontDataUrl: "/pdfjs/standard_fonts/",
        } as Parameters<typeof pdfjs.getDocument>[0]).promise;
        setDoc(d);
        setPages(d.numPages);
        // Animations are looked for in the background; the slides can be shown at once.
        void scanAnimations(bytes).then(async (scan) => {
          if (!scan.frameFile || !scan.animations.length) return;
          const frames = await pdfjs.getDocument({ data: scan.frameFile, cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/" } as Parameters<typeof pdfjs.getDocument>[0]).promise;
          setAnims({ list: scan.animations, frames });
        });
      } catch {
        document.fullscreenElement && void document.exitFullscreen().catch(() => undefined);
        setError("This PDF could not be read for presenting.");
        return;
      }
    } else {
      // The presentation app opens the downloaded file; the class runs here meanwhile.
      saveBlob(blob, version.fileName);
    }

    const t0 = Date.now();
    setStartedAt(t0);
    logRef.current = kind === "pdf" ? [{ t: 0, page: 1 }] : [];
    setPage(1);
    if (record) {
      try {
        const title = topicTitles().join(", ").slice(0, 200) || material.title.slice(0, 200);
        recRef.current = await createRecording({ courseId: course.id, lectureDate: date, title, topicIds, language, source: "recorded" });
        const testSeconds = Number(sessionStorage.getItem("ts_test_segment_seconds")) || undefined;
        const r = new LectureRecorder({ deviceId: deviceId || undefined, segmentSeconds: testSeconds, onSegment: storePart, onLevel: setLevel, onError: (m) => setRecError(m) });
        await r.start();
        recorder.current = r;
      } catch (e) {
        recorder.current = null;
        setRecError(
          e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError")
            ? "The microphone was not allowed, so this class is not being recorded."
            : `The recording could not start (${e instanceof Error ? e.message : String(e)}). The class continues without it.`
        );
      }
    }
    setPhase("live");
    wake();
  }

  /** End class: stop presenting and recording, keep the slide timeline, mark the topics covered. */
  async function end() {
    setConfirmEnd(false);
    setPhase("ending");
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    await recorder.current?.stop();
    await Promise.all(pending.current);
    const log = logRef.current;
    let logNote: string | undefined;
    const rec = recRef.current;
    if (rec && recorder.current) {
      const r = await saveClassLog(rec.id, { materialId: material.id, slideLog: log, startedAt: new Date(startedAt).toISOString(), endedAt: new Date().toISOString() }).catch((e) => ({
        saved: false,
        reason: e instanceof Error ? e.message : String(e),
      }));
      if (!r.saved) logNote = r.reason;
      rec.materialId = material.id;
      rec.slideLog = log;
    }
    if (topicIds.length) onApply((prev) => ({ ...prev, topics: markCovered(prev.topics, topicIds, date) }));
    void doc?.cleanup?.();
    setSummary({ seconds, slides: slidesShown(log), topics: topicTitles(), logNote, recording: rec && recorder.current ? rec : null });
    setPhase("ended");
  }

  function writeNote() {
    const rec = summary?.recording;
    if (!rec) return;
    const inputs = noteInputs(state, course.id, rec.topicIds).map((m) => m.id);
    aiJobs().enqueue({
      kind: "note",
      courseId: course.id,
      courseCode: course.code,
      recordingId: rec.id,
      title: rec.title || "Lecture",
      lectureDate: rec.lectureDate,
      provider: "free",
      clean: true,
      force: false,
      note: { materialIds: [...new Set([material.id, ...inputs])].slice(0, 20), topicIds: rec.topicIds, instruction: "" },
    });
    onClose();
  }

  const recording = Boolean(recorder.current) && phase === "live";
  const pageAnims = anims ? anims.list.filter((a) => a.page === page) : [];
  const animPlaying = pageAnims.some((a) => animOn[a.id] ?? a.autoplay);
  const toggleAnim = () => setAnimOn((m) => Object.fromEntries(pageAnims.map((a) => [a.id, !(m[a.id] ?? a.autoplay)])) as Record<string, boolean>);
  animCount.current = pageAnims.length;
  toggleAnimRef.current = toggleAnim;
  const board = boardById(blank);
  const penHex = PENS.find((x) => x.id === penColor)?.color ?? "#ef4444";
  const penPx = SIZES.find((x) => x.id === penSize)?.px ?? 6;

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={phase === "live" ? `Presenting ${material.title}` : "Start presentation"}
      className={`fixed inset-0 z-50 ${phase === "live" && kind === "pdf" ? "bg-black" : "flex items-center justify-center overflow-auto bg-ink/60 p-4"}`}
    >
      {phase === "setup" && (
        <section className="w-full max-w-2xl space-y-4 rounded-2xl bg-white p-6 shadow-xl dark:bg-dark-card">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">Start the class</h2>
              <p className="text-sm text-muted">{material.title}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-muted hover:bg-mist">
              <X className="h-5 w-5" />
            </button>
          </div>
          {kind === "slides" && (
            <p className="rounded-lg bg-sky-tint p-3 text-sm">
              PowerPoint and Keynote files open in the presentation app on this computer; the class clock, the recording and <strong>End class</strong> stay on this screen.
              For the built-in presenter, which also times every slide for the class note, upload a PDF export of the slides.
            </p>
          )}
          {!kind && <p className="rounded-lg bg-peach-tint p-3 text-sm text-rose">Only PDF and slide files can be presented.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Date of the class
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
          {syllabus.length > 0 && (
            <fieldset>
              <legend className="text-sm font-medium">Topics taught in this class (marked as covered when the class ends)</legend>
              <div className="mt-2 max-h-44 space-y-2 overflow-auto rounded-lg border border-line p-3">
                {syllabus.map((g) => (
                  <div key={g.module}>
                    <p className="text-xs font-semibold text-muted">{g.module}</p>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {g.topics.filter((t) => syllabusIds.has(t.id)).map((t) => (
                        <label key={t.id} className="flex items-center gap-1.5 text-sm">
                          <input type="checkbox" checked={topicIds.includes(t.id)} onChange={(e) => setTopicIds((p) => (e.target.checked ? [...p, t.id] : p.filter((x) => x !== t.id)))} />
                          {t.title}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </fieldset>
          )}
          {supportsRecording() && (
            <div className="space-y-2 rounded-lg border border-line p-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} />
                Record the lecture audio (for the transcript and the class note)
              </label>
              {record && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-sm font-medium">
                    Microphone
                    <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)} className={inputCls} disabled={!inputs}>
                      <option value="">{inputs ? "The system's default microphone" : "The system's default microphone (or press Find microphones)"}</option>
                      {inputs?.map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label}
                          {d.bluetooth ? " (Bluetooth)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="button" onClick={findMics} className={secondaryBtn}>
                    <Mic className="h-4 w-4" /> Find microphones
                  </button>
                </div>
              )}
              {record && <p className="text-xs text-muted">Tell the class that the lecture is being recorded. Keep this window open until you press End class.</p>}
            </div>
          )}
          {error && (
            <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={start} disabled={!kind} className={primaryBtn}>
              {kind === "slides" ? "Open in the presentation app and start the class" : "Start presentation"}
            </button>
            <button type="button" onClick={onClose} className={secondaryBtn}>
              Cancel
            </button>
          </div>
          {kind === "pdf" && (
            <p className="text-xs text-muted">
              Keys: → or a clicker for the next slide, ← back, type a number and Enter to jump, B black board, W white board (more colours under Board), D pen, E eraser, A play or pause an animation, L laser pointer, Ctrl+Z to undo a line.
            </p>
          )}
        </section>
      )}

      {phase === "live" && kind === "pdf" && (
        <div
          className="relative flex h-full w-full items-center justify-center overflow-hidden"
          style={{ cursor: laser ? "none" : barVisible ? "default" : "none" }}
          onMouseMove={(e) => {
            if (e.buttons && pen !== "none") return; // drawing: keep the bar out of the way
            wake();
            if (laser) setPointer({ x: e.clientX, y: e.clientY });
          }}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("[data-bar]")) return;
            if (blank || pen !== "none") return;
            go(e.clientX < window.innerWidth * 0.25 ? page - 1 : page + 1);
          }}
        >
          <div data-slide-box className="flex h-full w-full items-center justify-center">
            <div className="relative">
              <canvas ref={canvas} aria-label={`Slide ${page} of ${pages}`} role="img" />
              {anims &&
                pageView &&
                pageAnims.map((a) => <AnimLayer key={`${page}:${a.id}`} anim={a} view={pageView} frames={anims.frames} cache={animCache.current} play={animOn[a.id] ?? a.autoplay} />)}
            </div>
          </div>
          {board && <div className="absolute inset-0" style={{ background: board.color }} role="img" aria-label={board.label} />}
          <Sketch
            key={board ? `board:${board.id}` : `slide:${page}`}
            ref={sketch}
            layer={board ? `board:${board.id}` : `slide:${page}`}
            store={ink.current}
            active={pen !== "none"}
            color={penHex}
            size={penPx}
            erase={pen === "eraser"}
            onChange={setInkCount}
          />
          {laser && pointer && !blank && (
            <span
              aria-hidden="true"
              className="pointer-events-none fixed h-4 w-4 rounded-full"
              style={{ left: pointer.x - 8, top: pointer.y - 8, background: "#ff2a2a", boxShadow: "0 0 10px 4px rgba(255,42,42,0.65)" }}
            />
          )}
          {typed && <span className="absolute right-6 top-6 rounded-lg bg-black/70 px-3 py-1 text-2xl font-bold text-white">Go to {typed}</span>}
          <PresenterBar
            visible={barVisible || confirmEnd || Boolean(recError)}
            page={page}
            pages={pages}
            clock={clock}
            recording={recording}
            level={level}
            laser={laser}
            blank={blank}
            pen={pen}
            hasAnim={pageAnims.length > 0}
            animPlaying={animPlaying}
            onAnim={toggleAnim}
            recError={recError}
            onPrev={() => go(page - 1)}
            onNext={() => go(page + 1)}
            onLaser={() => setLaser((x) => !x)}
            onBoard={(id) => (id === null || id === blank ? setBlank(null) : openBoard(id))}
            onPen={() => setPen((m) => (m === "none" ? "pen" : "none"))}
            onFullscreen={() => (document.fullscreenElement ? void document.exitFullscreen() : root.current?.requestFullscreen?.().catch(() => undefined))}
            onEnd={() => setConfirmEnd(true)}
          />
          {pen !== "none" && (
            <DrawBar
              pen={pen}
              color={penColor}
              size={penSize}
              count={inkCount}
              onPen={() => setPen("pen")}
              onEraser={() => setPen("eraser")}
              onColor={(c) => {
                penChosen.current = true;
                setPenColor(c);
                setPen("pen");
              }}
              onSize={setPenSize}
              onUndo={() => sketch.current?.undo()}
              onClear={() => sketch.current?.clear()}
              onDone={() => (blank ? setBlank(null) : setPen("none"))}
              onBoard={Boolean(blank)}
            />
          )}
        </div>
      )}

      {phase === "live" && kind === "slides" && (
        <section className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 text-center shadow-xl dark:bg-dark-card" aria-label="Class in progress">
          <p className="text-sm font-semibold text-muted">Class in progress</p>
          <p className="font-heading text-5xl font-bold tabular-nums">{fmtTime(clock)}</p>
          <p className="text-sm">{material.title} was downloaded: open it in PowerPoint or Keynote and present as usual.</p>
          {recording && (
            <p className="inline-flex items-center gap-2 text-sm font-semibold text-rose">
              <span className="inline-flex h-3 w-3 animate-pulse rounded-full bg-rose" aria-hidden="true" /> Recording
            </p>
          )}
          {recError && <p className="rounded-lg bg-peach-tint p-2 text-xs text-rose">{recError}</p>}
          <button type="button" onClick={() => setConfirmEnd(true)} className={`${primaryBtn} w-full justify-center`}>
            <Square className="h-4 w-4" /> End class
          </button>
        </section>
      )}

      {confirmEnd && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" data-bar>
          <div role="alertdialog" aria-label="End the class?" className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-xl dark:bg-dark-card">
            <p className="text-base font-bold">End the class?</p>
            <p className="text-sm text-muted">
              The presentation{recording ? " and the recording" : ""} stop{recording ? "" : "s"}, and the chosen topics are marked as covered on this date.
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={end} className={primaryBtn}>
                End class
              </button>
              <button type="button" onClick={() => setConfirmEnd(false)} className={secondaryBtn}>
                Keep teaching
              </button>
            </div>
          </div>
        </div>
      )}

      {phase === "ending" && (
        <p role="status" className="rounded-2xl bg-white p-6 text-sm font-semibold shadow-xl dark:bg-dark-card">
          Ending the class: saving the last part of the recording…
        </p>
      )}

      {phase === "ended" && summary && (
        <section className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-xl dark:bg-dark-card" aria-label="Class ended">
          <h2 className="text-lg font-bold">Class ended</h2>
          <ul className="space-y-1 text-sm">
            <li>
              {classLength(summary.seconds)}
              {kind === "pdf" ? ` · ${summary.slides} slide${summary.slides === 1 ? "" : "s"} shown` : ""}
            </li>
            <li>
              {summary.topics.length ? `Marked as covered on ${new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}: ${summary.topics.join(", ")}` : "No syllabus topic was chosen, so the lesson plan is unchanged."}
            </li>
            {summary.recording && (
              <li role="status">
                Recording saved: {partsSaved} part{partsSaved === 1 ? "" : "s"}
                {partsWaiting > 0 ? `, ${partsWaiting} waiting to upload (kept in this browser)` : ""}.
              </li>
            )}
            {summary.logNote && <li className="text-xs text-muted">{summary.logNote}</li>}
          </ul>
          <div className="flex flex-wrap gap-2">
            {summary.recording && (
              <button type="button" onClick={writeNote} disabled={partsWaiting > 0} className={primaryBtn}>
                Write the class note now
              </button>
            )}
            <Link href={`/course/?id=${encodeURIComponent(course.id)}&section=ca`} onClick={onClose} className={secondaryBtn}>
              Start the assessment
            </Link>
            <button type="button" onClick={onClose} className={secondaryBtn}>
              {summary.recording ? "Later" : "Close"}
            </button>
          </div>
          {summary.recording && <p className="text-xs text-muted">The note is written in the background (the lecture is transcribed first); you can also write it later from Lectures and class notes.</p>}
        </section>
      )}
    </div>
  );
}

function PresenterBar(p: {
  visible: boolean;
  page: number;
  pages: number;
  clock: number;
  recording: boolean;
  level: number;
  laser: boolean;
  blank: Blank;
  pen: PenMode;
  hasAnim: boolean;
  animPlaying: boolean;
  onAnim: () => void;
  recError: string | null;
  onPrev: () => void;
  onNext: () => void;
  onLaser: () => void;
  onBoard: (id: string | null) => void;
  onPen: () => void;
  onFullscreen: () => void;
  onEnd: () => void;
}) {
  const btn = "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-white hover:bg-white/15";
  const [menu, setMenu] = useState(false);
  return (
    <div
      data-bar
      className={`absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-2 bg-black/75 px-4 py-2 text-white transition-opacity duration-300 ${p.visible || menu ? "opacity-100" : "pointer-events-none opacity-0"}`}
      onClick={(e) => e.stopPropagation()}
    >
      <button type="button" onClick={p.onPrev} className={btn} aria-label="Previous slide" disabled={p.page <= 1}>
        <ChevronLeft className="h-5 w-5" />
      </button>
      <span className="min-w-[4.5rem] text-center text-sm font-bold tabular-nums" aria-live="polite">
        {p.page} / {p.pages}
      </span>
      <button type="button" onClick={p.onNext} className={btn} aria-label="Next slide" disabled={p.page >= p.pages}>
        <ChevronRight className="h-5 w-5" />
      </button>
      <span className="ml-2 text-sm tabular-nums text-white/80" aria-label="Class time">
        {fmtTime(p.clock)}
      </span>
      {p.recording && (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-300">
          <span className="inline-flex h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" aria-hidden="true" /> REC
          <span className="h-1.5 w-12 overflow-hidden rounded-full bg-white/20" aria-hidden="true">
            <span className="block h-full bg-white/80" style={{ width: `${Math.round(p.level * 100)}%` }} />
          </span>
        </span>
      )}
      {p.recError && <span className="text-xs text-red-300">{p.recError}</span>}
      <span className="ml-auto" />
      {p.hasAnim && (
        <button type="button" onClick={p.onAnim} className={btn} aria-pressed={p.animPlaying} title="Play or pause the animation on this slide (A)">
          {p.animPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} Animation
        </button>
      )}
      <button type="button" onClick={p.onLaser} className={`${btn} ${p.laser ? "bg-white/20" : ""}`} aria-pressed={p.laser} title="Laser pointer (L)">
        <MousePointer2 className="h-4 w-4" /> Laser
      </button>
      <button type="button" onClick={p.onPen} className={`${btn} ${p.pen !== "none" && !p.blank ? "bg-white/20" : ""}`} aria-pressed={p.pen !== "none" && !p.blank} title="Write on the slide (D)">
        <Pencil className="h-4 w-4" /> Pen
      </button>
      <div className="relative">
        <button type="button" onClick={() => setMenu((m) => !m)} className={`${btn} ${p.blank ? "bg-white/20" : ""}`} aria-expanded={menu} aria-haspopup="menu" title="Boards (B black, W white)">
          <Palette className="h-4 w-4" /> Board
        </button>
        {menu && (
          <div role="menu" aria-label="Boards" className="absolute bottom-full right-0 mb-2 w-52 rounded-xl border border-white/20 bg-black/90 p-2 shadow-xl">
            {BOARDS.map((b) => (
              <button
                key={b.id}
                type="button"
                role="menuitemradio"
                aria-checked={p.blank === b.id}
                onClick={() => {
                  p.onBoard(b.id);
                  setMenu(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-white hover:bg-white/15"
              >
                <span className="h-5 w-5 shrink-0 rounded border border-white/50" style={{ background: b.color }} aria-hidden="true" />
                {b.label}
                {p.blank === b.id && <span className="ml-auto text-xs text-white/70">on screen</span>}
              </button>
            ))}
            {p.blank && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  p.onBoard(null);
                  setMenu(false);
                }}
                className="mt-1 w-full rounded-lg border-t border-white/20 px-2.5 py-2 text-left text-sm font-semibold text-white hover:bg-white/15"
              >
                Back to the slides
              </button>
            )}
          </div>
        )}
      </div>
      <button type="button" onClick={p.onFullscreen} className={btn} title="Full screen">
        <Expand className="h-4 w-4" />
      </button>
      <button type="button" onClick={p.onEnd} className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-red-700">
        <Square className="h-4 w-4" /> End class
      </button>
    </div>
  );
}

/** Pens, eraser, thickness, undo and clear, at the left edge while the teacher is writing. */
function DrawBar(p: {
  pen: PenMode;
  color: string;
  size: string;
  count: number;
  onBoard: boolean;
  onPen: () => void;
  onEraser: () => void;
  onColor: (id: string) => void;
  onSize: (id: (typeof SIZES)[number]["id"]) => void;
  onUndo: () => void;
  onClear: () => void;
  onDone: () => void;
}) {
  const tool = "inline-flex h-10 w-10 items-center justify-center rounded-lg text-white hover:bg-white/15 disabled:opacity-40";
  return (
    <div data-bar role="toolbar" aria-label="Pens" className="absolute left-3 top-1/2 flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-2xl border border-white/20 bg-black/80 p-2 text-white shadow-xl" onClick={(e) => e.stopPropagation()}>
      {PENS.map((c) => (
        <button
          key={c.id}
          type="button"
          onClick={() => p.onColor(c.id)}
          aria-label={`${c.label} pen`}
          aria-pressed={p.pen === "pen" && p.color === c.id}
          className={`h-8 w-8 rounded-full border-2 ${p.pen === "pen" && p.color === c.id ? "scale-110 border-white ring-2 ring-white/60" : "border-white/40"}`}
          style={{ background: c.color }}
        />
      ))}
      <span className="my-1 h-px w-8 bg-white/25" aria-hidden="true" />
      {SIZES.map((z) => (
        <button key={z.id} type="button" onClick={() => p.onSize(z.id)} aria-label={`${z.label} line`} aria-pressed={p.size === z.id} className={`${tool} ${p.size === z.id ? "bg-white/20" : ""}`}>
          <span className="rounded-full bg-white" style={{ width: z.px + 3, height: z.px + 3 }} aria-hidden="true" />
        </button>
      ))}
      <span className="my-1 h-px w-8 bg-white/25" aria-hidden="true" />
      <button type="button" onClick={p.onPen} aria-label="Pen" aria-pressed={p.pen === "pen"} className={`${tool} ${p.pen === "pen" ? "bg-white/20" : ""}`}>
        <Pencil className="h-5 w-5" />
      </button>
      <button type="button" onClick={p.onEraser} aria-label="Eraser" aria-pressed={p.pen === "eraser"} className={`${tool} ${p.pen === "eraser" ? "bg-white/20" : ""}`}>
        <Eraser className="h-5 w-5" />
      </button>
      <button type="button" onClick={p.onUndo} aria-label="Undo" disabled={p.count === 0} className={tool}>
        <Undo2 className="h-5 w-5" />
      </button>
      <button type="button" onClick={p.onClear} aria-label="Clear" disabled={p.count === 0} className={tool}>
        <Trash2 className="h-5 w-5" />
      </button>
      <button type="button" onClick={p.onDone} className="mt-1 rounded-lg bg-white/15 px-2 py-1.5 text-xs font-bold hover:bg-white/25">
        {p.onBoard ? "Slides" : "Done"}
      </button>
    </div>
  );
}
