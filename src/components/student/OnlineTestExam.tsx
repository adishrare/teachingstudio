"use client";

/**
 * The online exam. Questions come one at a time; Submit saves the answer and moves on. The camera and microphone are read on this
 * device only: a face that leaves the frame, another face or a covered camera, a loud voice, looking away, leaving the window, a
 * lost device or a paste each become a short event. The SERVER counts them: a warning, then a 15-minute pause, then the test is
 * blocked with the marks as they stand. Nothing but those events is stored.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Lock, PauseCircle } from "lucide-react";
import { MathText } from "@/components/MathText";
import { loadFaceMesh, readFaceMesh } from "@/lib/face-mesh";
import { CAUSE_TEXT, Episode, frameBrightness, isVoiceFrame, looksAway, type MonitorKind } from "@/lib/exam-monitor";
import { beginExam, examState, finishExam, sendEvent, submitAnswer, type ExamQuestion, type ExamView } from "@/lib/online-test-exam";
import { untilText } from "@/lib/online-test-student";

const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

export function OnlineTestExam({ testId, video, audio, onLeave }: { testId: string; video: MediaStream; audio: MediaStream; onLeave: () => void }) {
  const [attempt, setAttempt] = useState("");
  const [title, setTitle] = useState("");
  const [qs, setQs] = useState<ExamQuestion[]>([]);
  const [view, setView] = useState<ExamView | null>(null);
  const [error, setError] = useState("");
  const [skew, setSkew] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [idx, setIdx] = useState(0);
  const [pick, setPick] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState<MonitorKind | null>(null);
  const [resumed, setResumed] = useState(false);
  const [qStart, setQStart] = useState(() => Date.now());
  const cam = useRef<HTMLVideoElement>(null);
  const attemptRef = useRef(""); const stateRef = useRef<string>("");
  const lastWindow = useRef(0);

  const apply = useCallback((v: ExamView) => { setView(v); setSkew(Date.parse(v.now) - Date.now()); stateRef.current = v.state; }, []);

  useEffect(() => {
    void beginExam(testId).then((r) => {
      if (!r.ok) return setError(r.error);
      attemptRef.current = r.attemptId; setAttempt(r.attemptId); setTitle(r.title); setQs(r.questions); apply(r.view);
      const first = r.questions.findIndex((q) => !r.view.answered.includes(q.id));
      setIdx(first < 0 ? r.questions.length : first); setQStart(Date.now());
    });
  }, [testId, apply]);
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(i); }, []);
  useEffect(() => { if (cam.current) { cam.current.srcObject = video; void cam.current.play().catch(() => {}); } }, [video]);

  const report = useCallback(async (kind: MonitorKind, detail = "") => {
    if (!attemptRef.current || stateRef.current !== "in_progress") return;
    const r = await sendEvent(attemptRef.current, kind, detail);
    if (!r.ok) return;
    apply(r.view);
    if (r.action === "warn") setWarn(kind);
    if (r.action === "pause") { setWarn(null); setResumed(false); }
  }, [apply]);

  const running = view?.state === "in_progress";
  // ---- monitoring, on this device only ----
  useEffect(() => {
    if (!running) return;
    let alive = true;
    void loadFaceMesh();
    const noFace = new Episode(2000), many = new Episode(1500), dark = new Episode(2000), away = new Episode(3000), voice = new Episode(1500);
    const canvas = document.createElement("canvas");
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC(); const an = ctx.createAnalyser(); an.fftSize = 2048;
    ctx.createMediaStreamSource(audio).connect(an);
    const spec = new Float32Array(an.frequencyBinCount);
    let floor = -100, calib = 0, calibN = 0;
    const t0 = performance.now();
    const loop = setInterval(() => {
      if (!alive) return;
      const t = performance.now();
      const vid = cam.current;
      if (vid && vid.videoWidth) {
        const f = readFaceMesh(vid);
        const bright = frameBrightness(vid, canvas);
        if (f) {
          if (noFace.update(f.faces === 0 && bright > 14, t)) void report("head_out");
          if (many.update(f.faces > 1, t)) void report("object", "another face or screen");
          if (away.update(looksAway(f), t)) void report("gaze_away");
        }
        if (dark.update(bright <= 14, t)) void report("object", "camera covered");
      }
      an.getFloatFrequencyData(spec);
      const peak = Math.max(...Array.from(spec.subarray(1)));
      if (t - t0 < 3000) { calib += peak; calibN++; floor = calib / calibN; }
      else if (voice.update(isVoiceFrame(spec, ctx.sampleRate, floor), t)) void report("voice");
    }, 250);
    const out = () => { const n = Date.now(); if (n - lastWindow.current > 2500) { lastWindow.current = n; void report("window_left"); } };
    const vis = () => { if (document.hidden) out(); };
    const fs = () => { if (!document.fullscreenElement) out(); };
    const lost = () => void report("device_lost");
    document.addEventListener("visibilitychange", vis); window.addEventListener("blur", out); document.addEventListener("fullscreenchange", fs);
    const tracks = [...video.getTracks(), ...audio.getTracks()];
    tracks.forEach((x) => x.addEventListener("ended", lost));
    return () => { alive = false; clearInterval(loop); void ctx.close(); document.removeEventListener("visibilitychange", vis); window.removeEventListener("blur", out); document.removeEventListener("fullscreenchange", fs); tracks.forEach((x) => x.removeEventListener("ended", lost)); };
  }, [running, audio, video, report]);

  useEffect(() => () => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); }, []);

  // ---- the pause: wait it out, then say so ----
  useEffect(() => {
    if (view?.state !== "paused" || !view.pauseUntil) return;
    const wait = Date.parse(view.pauseUntil) - (Date.now() + skew);
    const t = setTimeout(() => void examState(attemptRef.current).then((r) => { if (r.ok) { apply(r.view); setResumed(true); setQStart(Date.now()); } }), Math.max(500, wait + 500));
    return () => clearTimeout(t);
  }, [view, skew, apply]);

  const q = qs[idx];
  const server = now + skew;
  const left = view ? Date.parse(view.deadlineAt) - server : 0;
  const qLeft = q?.timeSec ? q.timeSec * 1000 - (now - qStart) : null;

  const submit = useCallback(async (auto = false) => {
    if (!q || busy) return;
    setBusy(true);
    const r = await submitAnswer(attemptRef.current, q.id, q.kind === "objective" ? pick : null, q.kind === "descriptive" ? text : null);
    if (r.view) apply(r.view);
    if (r.ok || auto) {
      const next = idx + 1;
      setPick(null); setText(""); setQStart(Date.now());
      if (next >= qs.length) { const f = await finishExam(attemptRef.current); if (f.ok) apply(f.view); }
      setIdx(next);
    } else setError(r.error);
    setBusy(false);
  }, [q, busy, pick, text, idx, qs.length, apply]);

  useEffect(() => { if (qLeft !== null && qLeft <= 0 && view?.state === "in_progress" && !busy) void submit(true); }, [qLeft, view, busy, submit]);
  useEffect(() => { if (view?.state === "in_progress" && left <= 0 && qs.length) void examState(attemptRef.current).then((r) => r.ok && apply(r.view)); }, [left, view, qs.length, apply]);

  if (error) return <div className="space-y-3"><p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">{error}</p><button className="text-sm font-bold underline" onClick={onLeave}>Back</button></div>;
  if (!view || !attempt) return <p className="text-sm text-muted">Starting the test…</p>;

  const end = view.state === "submitted" || view.state === "blocked" || idx >= qs.length;
  if (view.state === "blocked") return (
    <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-red-300 bg-red-50 p-6 text-center" data-testid="ot-blocked">
      <Lock className="mx-auto h-8 w-8 text-red-800" aria-hidden />
      <h1 className="text-lg font-black">Your test has been blocked</h1>
      <p className="text-sm">The warnings were not followed, so the test is locked. Your marks stay as they were at this moment. Your teacher can see what happened.</p>
      <button type="button" className="min-h-11 rounded-xl bg-ink px-6 py-2 text-sm font-bold text-white" onClick={onLeave}>Back to my course</button>
    </div>
  );
  if (end) return (
    <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-deep-sage/40 bg-deep-sage/10 p-6 text-center" data-testid="ot-done">
      <h1 className="text-lg font-black">Your test is submitted</h1>
      <p className="text-sm">Your answers are saved. Your teacher will share the marks.</p>
      <button type="button" className="min-h-11 rounded-xl bg-ink px-6 py-2 text-sm font-bold text-white" onClick={onLeave}>Back to my course</button>
    </div>
  );
  if (view.state === "paused") return (
    <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-amber-400 bg-amber-50 p-6 text-center" data-testid="ot-paused">
      <PauseCircle className="mx-auto h-8 w-8 text-amber-900" aria-hidden />
      <h1 className="text-lg font-black">Your test is paused</h1>
      <p className="text-sm">Your test is paused for 15 minutes. If it happens again after you resume, the test will be cancelled and your marks locked.</p>
      <p className="text-2xl font-black tabular-nums" data-testid="ot-pause-left">{clock(Date.parse(view.pauseUntil ?? view.now) - server)}</p>
    </div>
  );
  if (resumed) return (
    <div className="mx-auto max-w-xl space-y-3 rounded-2xl border border-deep-sage/40 bg-deep-sage/10 p-6 text-center" data-testid="ot-resumed">
      <h1 className="text-lg font-black">You can now continue your exam</h1>
      <button type="button" className="min-h-11 rounded-xl bg-ink px-6 py-2 text-sm font-bold text-white" onClick={() => setResumed(false)}>Continue</button>
    </div>
  );

  const last = idx === qs.length - 1;
  return (
    <div className="mx-auto max-w-3xl space-y-4" data-testid="ot-exam" onCopy={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div><h1 className="text-lg font-black">{title}</h1><p className="text-xs text-muted" data-testid="ot-progress">Question {idx + 1} of {qs.length} · {q!.marks} mark{q!.marks === 1 ? "" : "s"}</p></div>
        <div className="text-right text-xs font-bold"><p data-testid="ot-left">Time left {untilText(left)}</p>{qLeft !== null && <p data-testid="ot-qleft" className={qLeft < 10000 ? "text-red-800" : ""}>This question {clock(qLeft)}</p>}</div>
      </header>
      <section className="rounded-2xl border border-line p-4">
        <p className="text-sm font-semibold" data-testid="ot-q-text"><MathText text={q!.text} /></p>
        {q!.kind === "objective" ? (
          <ul className="mt-3 space-y-2">{(q!.options ?? []).map((o, i) => (
            <li key={i}><label className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2 text-sm ${pick === i ? "border-clay bg-sand/30" : "border-line"}`}>
              <input type="radio" name="opt" checked={pick === i} onChange={() => setPick(i)} data-testid={`ot-pick-${i}`} /><span className="font-bold">{"ABCD"[i]}.</span><MathText text={o} /></label></li>))}</ul>
        ) : (
          <textarea data-testid="ot-answer-text" rows={10} value={text} maxLength={20000} onChange={(e) => setText(e.target.value)}
            onPaste={(e) => { e.preventDefault(); void report("paste"); }} onDrop={(e) => e.preventDefault()} placeholder="Write your answer here. Pasting is not allowed."
            className="mt-3 w-full rounded-xl border border-line p-3 text-sm" />
        )}
        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="text-xs text-muted">Once you submit, you cannot return to this question.</p>
          <button type="button" data-testid="ot-submit" disabled={busy || (q!.kind === "objective" && pick === null) || (q!.kind === "descriptive" && !text.trim())} onClick={() => void submit()} className="min-h-11 rounded-xl bg-ink px-6 py-2 text-sm font-bold text-white disabled:opacity-40">{last ? "Submit and finish" : "Submit"}</button>
        </div>
      </section>
      <video ref={cam} muted playsInline aria-label="Your camera" className="fixed bottom-3 right-3 z-20 h-24 w-32 rounded-xl border-2 border-white bg-black object-cover shadow-lg [transform:scaleX(-1)]" data-testid="ot-self" />
      {warn && (
        <div role="alertdialog" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" data-testid="ot-warning">
          <div className="max-w-md space-y-3 rounded-2xl bg-white p-6 text-center dark:bg-dark-card">
            <AlertTriangle className="mx-auto h-8 w-8 text-amber-700" aria-hidden />
            <h2 className="text-lg font-black">Warning</h2>
            <p className="text-sm font-semibold" data-testid="ot-warning-cause">{CAUSE_TEXT[warn]}</p>
            <p className="text-sm">Check your room and your seating now. If this continues, your test will be paused for 15 minutes, and a repeat after that will cancel the test.</p>
            <button type="button" className="min-h-11 rounded-xl bg-ink px-6 py-2 text-sm font-bold text-white" onClick={() => setWarn(null)}>I understand</button>
          </div>
        </div>
      )}
    </div>
  );
}
