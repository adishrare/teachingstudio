"use client";

/**
 * Before an online test: (1) camera and microphone must both work, (2) the student reads the course, time, marks, marks division
 * and COs, with one sample of each kind of question, then chooses Start or Cancel. Stage 3 is the exam itself.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, Mic } from "lucide-react";
import { checkDevices, stopStream, type DeviceResult } from "@/lib/device-check";
import { durationText, studentTestInfo, untilText, type StudentTestInfo } from "@/lib/online-test-student";
import { SAMPLE_DESCRIPTIVE, SAMPLE_OBJECTIVE } from "@/lib/online-test-samples";
import { whenText } from "@/lib/online-test";
import { loadFaceMesh } from "@/lib/face-mesh";
import { OnlineTestExam } from "@/components/student/OnlineTestExam";


function MicMeter({ stream }: { stream: MediaStream }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let raf = 0;
    const tick = () => {
      an.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      if (bar.current) bar.current.style.width = `${Math.min(100, Math.round((peak / 64) * 100))}%`;
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); void ctx.close(); };
  }, [stream]);
  return <div className="h-2 w-full overflow-hidden rounded-full bg-sand/60" aria-hidden><div ref={bar} className="h-full w-0 bg-deep-sage transition-[width] duration-75" /></div>;
}

export function OnlineTestEntry({ testId, onCancel }: { testId: string; onCancel: () => void }) {
  const [info, setInfo] = useState<StudentTestInfo | null>(null);
  const [error, setError] = useState("");
  const [skew, setSkew] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [dev, setDev] = useState<DeviceResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [step, setStep] = useState<"devices" | "instructions">("devices");
  const [started, setStarted] = useState(false);
  const [monitorOk, setMonitorOk] = useState<boolean | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const devRef = useRef<DeviceResult | null>(null);

  useEffect(() => { void studentTestInfo(testId).then((r) => (r.ok ? (setInfo(r.test), setSkew(r.skewMs)) : setError(r.error))); }, [testId]);
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const release = useCallback(() => { stopStream(devRef.current?.video); stopStream(devRef.current?.audio); devRef.current = null; }, []);
  useEffect(() => release, [release]);

  const check = useCallback(async () => {
    release(); setDev(null); setChecking(true);
    const r = await checkDevices();
    if (!r.ok) { stopStream(r.video); stopStream(r.audio); }
    devRef.current = r.ok ? r : null;
    setDev(r); setChecking(false);
  }, [release]);
  useEffect(() => { void check(); void loadFaceMesh().then(setMonitorOk); }, [check]);
  useEffect(() => { if (video.current && dev?.video) { video.current.srcObject = dev.video; void video.current.play().catch(() => {}); } }, [dev]);

  if (started && devRef.current?.video && devRef.current.audio) return <OnlineTestExam testId={testId} video={devRef.current.video} audio={devRef.current.audio} onLeave={() => { release(); onCancel(); }} />;
  if (error) return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">{error}</p>;
  if (!info) return <p className="text-sm text-muted">Loading…</p>;

  const server = now + skew;
  const opensIn = info.startAt ? Date.parse(info.startAt) - server : 0;
  const status = info.endAt && server >= Date.parse(info.endAt) ? "ended" : opensIn > 0 ? "upcoming" : "open";
  const canStart = status === "open";

  return (
    <div className="mx-auto max-w-3xl space-y-6" data-testid="ot-entry">
      <header className="border-b border-line pb-4">
        <h1 className="text-xl font-black">{info.title}</h1>
        <p className="text-sm text-muted">{info.courseCode}: {info.courseName}</p>
      </header>

      {step === "devices" && (
        <section aria-label="Camera and microphone" className="space-y-4">
          <p className="text-sm">Step 1 of 2. Turn on your camera and microphone. You cannot enter the test without both.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 rounded-2xl border border-line p-3">
              <p className="flex items-center gap-2 text-sm font-bold"><Camera className="h-4 w-4" aria-hidden /> Camera {dev?.video ? <CheckCircle2 className="h-4 w-4 text-deep-sage" aria-label="working" /> : null}</p>
              {dev?.video ? <video ref={video} muted playsInline className="aspect-[4/3] w-full rounded-xl bg-black object-cover [transform:scaleX(-1)]" data-testid="ot-camera-preview" /> : <div className="grid aspect-[4/3] place-items-center rounded-xl bg-sand/40 text-xs text-muted">{checking ? "Starting the camera…" : "No picture"}</div>}
              {dev?.cameraProblem && <p role="alert" data-testid="ot-camera-problem" className="text-xs font-semibold text-red-800">{dev.cameraProblem}</p>}
            </div>
            <div className="space-y-2 rounded-2xl border border-line p-3">
              <p className="flex items-center gap-2 text-sm font-bold"><Mic className="h-4 w-4" aria-hidden /> Microphone {dev?.audio ? <CheckCircle2 className="h-4 w-4 text-deep-sage" aria-label="working" /> : null}</p>
              {dev?.audio ? <><MicMeter stream={dev.audio} /><p className="text-xs text-muted">Say a few words. The bar should move.</p></> : <div className="grid h-16 place-items-center rounded-xl bg-sand/40 text-xs text-muted">{checking ? "Starting the microphone…" : "No sound"}</div>}
              {dev?.micProblem && <p role="alert" data-testid="ot-mic-problem" className="text-xs font-semibold text-red-800">{dev.micProblem}</p>}
            </div>
          </div>
          {dev?.ok ? (
            <div className="space-y-3 rounded-2xl border border-deep-sage/40 bg-deep-sage/10 p-4" data-testid="ot-eligible">
              <p className="text-sm font-bold">All of your devices are working properly and you are eligible.</p>
              <button type="button" data-testid="ot-ready" onClick={() => setStep("instructions")} className="min-h-11 rounded-xl bg-ink px-5 py-2 text-sm font-bold text-white hover:opacity-90">Are you ready for the test?</button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-amber-900"><AlertTriangle className="h-4 w-4" aria-hidden /> You are not eligible until both the camera and the microphone work.</p>
              <button type="button" data-testid="ot-recheck" disabled={checking} onClick={() => void check()} className="min-h-10 rounded-xl border border-line px-4 py-2 text-sm font-bold hover:bg-sand/30 disabled:opacity-50">{checking ? "Checking…" : "Check again"}</button>
            </div>
          )}
          <button type="button" onClick={() => { release(); onCancel(); }} className="text-xs font-bold text-slate underline dark:text-sky">Back to my course</button>
        </section>
      )}

      {step === "instructions" && (
        <section aria-label="Before you start" className="space-y-5" data-testid="ot-instructions">
          <p className="text-sm">Step 2 of 2. Read this carefully. Once you press Start the timer runs and the screen goes full size.</p>
          <dl className="grid gap-x-6 gap-y-2 rounded-2xl border border-line p-4 text-sm sm:grid-cols-2">
            <div><dt className="text-xs font-bold text-muted">Course</dt><dd data-testid="ot-i-course">{info.courseCode}: {info.courseName}</dd></div>
            <div><dt className="text-xs font-bold text-muted">Duration</dt><dd data-testid="ot-i-duration">{durationText(info.minutes)}{info.timing === "per_question" && info.perQuestionSec ? ` (${info.perQuestionSec} s for each question)` : ""}</dd></div>
            <div><dt className="text-xs font-bold text-muted">Total marks</dt><dd data-testid="ot-i-marks">{info.totalMarks} in {info.questionCount} questions</dd></div>
            <div><dt className="text-xs font-bold text-muted">Open between</dt><dd>{whenText(info.startAt)} and {whenText(info.endAt)}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs font-bold text-muted">Marks division</dt><dd data-testid="ot-i-division">{info.division.map((d) => `${d.count} ${d.kind} (${d.marks} marks)`).join(" and ")}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs font-bold text-muted">Course Outcomes covered: {info.cos.length}</dt><dd data-testid="ot-i-cos">{info.cos.map((c) => `${c.code} (${c.count} question${c.count === 1 ? "" : "s"}, ${c.marks} marks)`).join(", ")}</dd></div>
          </dl>
          {info.instructions && <p className="whitespace-pre-wrap rounded-2xl border border-line p-4 text-sm">{info.instructions}</p>}
          <div className="rounded-2xl border border-line p-4 text-sm">
            <p className="font-bold">During the test</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
              <li>Keep your face in the camera, your microphone on, and this window in front. Do not switch windows or tabs.</li>
              <li>Your camera and sound are checked on your own device. No picture, video or recording is saved or sent; only a short record of warnings is kept.</li>
              <li>If something looks wrong you get a warning that names the cause. If it continues the test is paused, and a repeat after that blocks it with your marks as they stand.</li>
            </ul>
          </div>
          <div className="grid gap-4 sm:grid-cols-2" data-testid="ot-samples">
            <div className="rounded-2xl border border-dashed border-line p-4 text-sm">
              <p className="text-xs font-bold text-muted">Sample, objective question (not part of the test)</p>
              <p className="mt-1 font-semibold">{SAMPLE_OBJECTIVE.text}</p>
              <ul className="mt-1 space-y-1">{SAMPLE_OBJECTIVE.options.map((o, i) => <li key={o} className="flex items-center gap-2"><span className="grid h-5 w-5 place-items-center rounded-full border border-line text-[11px]">{"ABCD"[i]}</span>{o}</li>)}</ul>
              <p className="mt-2 text-xs text-muted">{SAMPLE_OBJECTIVE.how}</p>
            </div>
            <div className="rounded-2xl border border-dashed border-line p-4 text-sm">
              <p className="text-xs font-bold text-muted">Sample, descriptive question (not part of the test)</p>
              <p className="mt-1 font-semibold">{SAMPLE_DESCRIPTIVE.text}</p>
              <div className="mt-2 h-14 rounded-lg border border-line bg-sand/20" aria-hidden />
              <p className="mt-2 text-xs text-muted">{SAMPLE_DESCRIPTIVE.how}</p>
            </div>
          </div>
          <div className="rounded-2xl border border-line p-4">
            <p className="text-sm font-bold">Are you ready?</p>
            {status === "upcoming" && <p className="mt-1 text-sm" data-testid="ot-opens-in">This test opens in {untilText(opensIn)}. Start becomes available then.</p>}
            {status === "ended" && <p className="mt-1 text-sm font-semibold text-red-800">This test has closed.</p>}
            {monitorOk === false && <p role="alert" className="mt-2 text-sm font-semibold text-red-800">The camera monitoring could not start in this browser, so the test cannot begin. Use the latest Chrome or Edge.</p>}
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" data-testid="ot-start" disabled={!canStart || monitorOk !== true} onClick={() => { void document.documentElement.requestFullscreen?.().catch(() => {}); setStarted(true); }} className="min-h-11 rounded-xl bg-ink px-6 py-2 text-sm font-bold text-white hover:opacity-90 disabled:opacity-40">Start</button>
              <button type="button" data-testid="ot-cancel" onClick={() => { release(); onCancel(); }} className="min-h-11 rounded-xl border border-line px-6 py-2 text-sm font-bold hover:bg-sand/30">Cancel</button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
