"use client";

/**
 * Selfie attendance on the student's phone.
 *  1. First time: agree, then show one face, blink twice, look straight. Only 128 face numbers leave the
 *     phone; no picture is ever saved or sent. The teacher then approves the registration.
 *  2. Each class: scan the code on the classroom screen with this page, then blink twice, turn the head the
 *     way asked and look straight. The numbers are compared on the server and the picture is thrown away.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import jsQR from "jsqr";
import { AlertTriangle, Camera, CheckCircle2, Clock, QrCode, ShieldCheck, Smartphone } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { LoadingScreen } from "@/components/LoadStatus";
import { getFaceEngine } from "@/lib/face-engine";
import { averageFaces, faceFit, LivenessSession, type Prompt, type Turn } from "@/lib/face-liveness";
import { getCurrentUser } from "@/lib/workspace";
import { campusCheck, faceEnrol, faceStatus, parseSelfieQr, selfieClaim, selfieError, selfieSubmit, type FaceStatus } from "@/lib/selfie";

const PROMPTS: Record<Prompt, string> = {
  no_face: "Place your face inside the oval.",
  many_faces: "Only you should be in the picture.",
  closer: "Move a little closer, so your face fills the oval.",
  blink: "Now blink.",
  turn_left: "Turn your head to your left.",
  turn_right: "Turn your head to your right.",
  straight: "Now look straight at the camera.",
  hold: "Hold still…",
  done: "Got it.",
};

function useCamera(facing: "user" | "environment", on: boolean, portrait = false) {
  const ref = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    let gone = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: portrait ? { facingMode: facing, width: { ideal: 480 }, height: { ideal: 640 }, frameRate: { ideal: 30 } } : { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = ref.current;
        if (v) {
          v.srcObject = s;
          void v.play().catch(() => undefined);
        }
      })
      .catch(() => setError("The camera could not be opened. Allow camera access for this site and reload."));
    if (!navigator.mediaDevices) setError("This browser cannot open the camera.");
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, on, portrait]);
  return { ref, error };
}

function Frame({ children, tone = "plain" }: { children: React.ReactNode; tone?: "plain" | "good" | "bad" | "wait" }) {
  const cls = tone === "good" ? "bg-sage-tint text-deep-sage" : tone === "bad" ? "bg-peach-tint text-rose" : tone === "wait" ? "bg-sand" : "bg-mist";
  return <div role="status" className={`rounded-2xl px-5 py-4 text-sm font-bold ${cls}`}>{children}</div>;
}

// ---- reading the classroom code -------------------------------------------------------------------

function Scanner({ onFound }: { onFound: (round: string, token: string) => void }) {
  const { ref, error } = useCamera("environment", true);
  const done = useRef(false);
  useEffect(() => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const timer = window.setInterval(() => {
      const v = ref.current;
      if (!v || !ctx || done.current || v.videoWidth === 0) return;
      const w = 480;
      canvas.width = w;
      canvas.height = Math.round((v.videoHeight / v.videoWidth) * w);
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
      const parsed = code ? parseSelfieQr(code.data) : null;
      if (parsed) {
        done.current = true;
        onFound(parsed.round, parsed.token);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [ref, onFound]);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Point the back camera at the code on the classroom screen. It changes every two seconds, so scan it at once.</p>
      {error ? <Frame tone="bad">{error}</Frame> : <video ref={ref} playsInline muted className="aspect-[4/3] w-full rounded-2xl bg-ink object-cover" aria-label="Camera" />}
    </div>
  );
}

/** The oval the face belongs in, on a portrait frame. It turns green when the face sits well, amber when it needs moving. */
function FaceGuide({ fit }: { fit: "none" | "adjust" | "ok" }) {
  const colour = fit === "ok" ? "#4CAF7A" : fit === "adjust" ? "#E0A030" : "#FFFFFF";
  return (
    <svg viewBox="0 0 75 100" className="pointer-events-none absolute inset-0 h-full w-full rounded-2xl" aria-hidden>
      <path fillRule="evenodd" fill="rgba(0,0,0,0.45)" d="M0 0H75V100H0Z M13.5 44a24 32 0 1 0 48 0a24 32 0 1 0 -48 0Z" />
      <ellipse cx="37.5" cy="44" rx="24" ry="32" fill="none" stroke={colour} strokeWidth="1.2" strokeDasharray={fit === "none" ? "3 2" : undefined} />
    </svg>
  );
}

// ---- the face check -------------------------------------------------------------------------------

function FaceCheck({ turn, shots, blinksNeeded = 2, onDone }: { turn: Turn | null; shots: number; blinksNeeded?: number; onDone: (face: number[]) => void }) {
  const { ref, error } = useCamera("user", true, true);
  const [prompt, setPrompt] = useState<Prompt>("no_face");
  const [blinks, setBlinks] = useState(0);
  const [fit, setFit] = useState<"none" | "adjust" | "ok">("none");
  // Shown for a moment each time a blink is counted, so the student sees at once that it worked.
  const [counted, setCounted] = useState(false);
  const lastBlinks = useRef(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const finished = useRef(false);
  // A phone held sideways: the selfie is always taken upright, so ask for that and wait.
  const [sideways, setSideways] = useState(false);
  const sidewaysRef = useRef(false);
  useEffect(() => {
    const q = window.matchMedia("(orientation: landscape) and (pointer: coarse)");
    const update = () => {
      sidewaysRef.current = q.matches;
      setSideways(q.matches);
    };
    update();
    q.addEventListener("change", update);
    return () => q.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const engine = getFaceEngine();
    let stop = false;
    const session = new LivenessSession(turn, blinksNeeded);
    const t0 = performance.now();
    (async () => {
      try {
        await engine.load();
      } catch {
        if (!stop) setFailed("The face reader could not be loaded. Check your connection and reload.");
        return;
      }
      if (stop) return;
      setLoading(false);
      while (!stop && !finished.current) {
        const v = ref.current;
        if (v && v.videoWidth > 0 && !sidewaysRef.current) {
          const frame = await engine.analyse(v);
          (window as unknown as { __lastFace?: unknown }).__lastFace = frame; // read by the browser test
          const st = session.push(frame, performance.now() - t0);
          setFit(faceFit(frame));
          setPrompt(st.prompt);
          setBlinks(st.blinks);
          if (st.blinks > lastBlinks.current) {
            lastBlinks.current = st.blinks;
            navigator.vibrate?.(30);
            setCounted(true);
            window.setTimeout(() => setCounted(false), 700);
          }
          if (st.capture) {
            const faces: number[][] = [];
            for (let i = 0; i < shots && !stop; i++) {
              const f = await engine.capture(v);
              if (f) faces.push(f);
              await new Promise((r) => setTimeout(r, 200));
            }
            if (faces.length > 0 && !stop) {
              finished.current = true;
              onDone(averageFaces(faces));
              return;
            }
          }
        }
        // Look again with every new camera picture: the faster the reading, the fewer blinks fall between two looks.
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
      }
    })();
    return () => {
      stop = true;
    };
  }, [ref, turn, shots, blinksNeeded, onDone]);

  return (
    <div className="space-y-3">
      {error || failed ? (
        <Frame tone="bad">{error ?? failed}</Frame>
      ) : (
        <>
          <div className="relative mx-auto aspect-[3/4] w-full max-w-sm">
            <video ref={ref} playsInline muted className="h-full w-full -scale-x-100 rounded-2xl bg-ink object-cover" aria-label="Your camera" />
            <FaceGuide fit={loading || sideways ? "none" : counted ? "ok" : fit} />
            {counted && !sideways && <p role="status" className="pointer-events-none absolute inset-x-0 bottom-4 text-center text-sm font-black text-white drop-shadow">Blink counted ✓</p>}
            {sideways && (
              <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-2xl bg-ink/85 p-6 text-center text-white">
                <Smartphone className="h-12 w-12" aria-hidden />
                <p className="text-base font-black">Hold your phone upright</p>
                <p className="text-sm">Take the selfie in portrait, with the phone standing up (tall, not wide). The check continues when you turn it.</p>
              </div>
            )}
          </div>
          <p aria-live="polite" className="text-center text-base font-black">
            {loading ? "Getting ready…" : sideways ? "Hold your phone upright." : prompt === "blink" ? (blinksNeeded === 1 ? "Now blink once." : "Now blink twice.") : PROMPTS[prompt]}
          </p>
          {!loading && (
            <p className="text-center text-xs text-muted">
              Keep your face inside the oval, look at the camera and blink naturally. Spectacles are fine. Blinks seen: {Math.min(blinks, blinksNeeded)} of {blinksNeeded}
            </p>
          )}
        </>
      )}
    </div>
  );
}

// ---- registering the face -------------------------------------------------------------------------

function Enrol({ onDone }: { onDone: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const [started, setStarted] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const model = getFaceEngine().model;

  const save = useCallback(
    async (face: number[]) => {
      try {
        const r = await faceEnrol(face, model);
        setResult(r.ok ? { ok: true, text: "Your face is registered. Your teacher will approve it before you can mark attendance." } : { ok: false, text: selfieError(r.error) });
        if (r.ok) onDone();
      } catch (e) {
        setResult({ ok: false, text: e instanceof Error ? e.message : "Could not save." });
      }
    },
    [model, onDone],
  );

  if (result) return <Frame tone={result.ok ? "good" : "bad"}>{result.text}</Frame>;
  if (started) return <FaceCheck turn={null} shots={3} onDone={save} />;
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-2xl border border-line p-5 text-sm">
        <p className="flex items-center gap-2 font-black">
          <ShieldCheck className="h-4 w-4" aria-hidden /> Before you register your face
        </p>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>Sit where only you are in the picture, with light on your face.</li>
          <li>The phone turns your face into a row of numbers. Your picture is never saved or sent.</li>
          <li>The numbers are used only to confirm it is you when you mark attendance, and only your teachers of this course can approve them.</li>
          <li>You can delete them at any time from your attendance page.</li>
          <li>This phone will be tied to you. Each student uses their own phone.</li>
        </ul>
        <label className="mt-2 flex items-start gap-2 font-bold">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />I agree to register my face numbers for attendance.
        </label>
      </div>
      <button type="button" disabled={!agreed} onClick={() => setStarted(true)} className="inline-flex items-center gap-2 rounded-xl bg-slate px-5 py-3 text-sm font-bold text-white disabled:opacity-50">
        <Camera className="h-4 w-4" aria-hidden /> Start
      </button>
    </div>
  );
}

// ---- marking attendance ---------------------------------------------------------------------------

type Step =
  | { kind: "scan" }
  | { kind: "claiming" }
  | { kind: "face"; checkin: string; turn: Turn }
  | { kind: "sending" }
  | { kind: "result"; tone: "good" | "bad" | "wait"; text: string };

function Attend({ round, token }: { round: string; token: string }) {
  const [step, setStep] = useState<Step>(round && token ? { kind: "claiming" } : { kind: "scan" });
  const claimed = useRef(false);

  const claim = useCallback(async (r: string, t: string) => {
    setStep({ kind: "claiming" });
    try {
      const v = await selfieClaim(r, t);
      if (!v.ok) return setStep({ kind: "result", tone: v.error === "awaiting_teacher" ? "wait" : "bad", text: selfieError(v.error) });
      if (v.already) return setStep({ kind: "result", tone: "good", text: "You are already marked present." });
      setStep({ kind: "face", checkin: v.checkinId!, turn: v.challenge! });
    } catch (e) {
      setStep({ kind: "result", tone: "bad", text: e instanceof Error ? e.message : "Something went wrong." });
    }
  }, []);

  useEffect(() => {
    if (round && token && !claimed.current) {
      claimed.current = true;
      void claim(round, token);
    }
  }, [round, token, claim]);

  const submit = useCallback(async (checkin: string, face: number[]) => {
    setStep({ kind: "sending" });
    try {
      const v = await selfieSubmit(checkin, face);
      if (!v.ok) return setStep({ kind: "result", tone: "bad", text: selfieError(v.error) });
      if (v.status === "matched") setStep({ kind: "result", tone: "good", text: "You are marked present." });
      else if (v.status === "uncertain") setStep({ kind: "result", tone: "wait", text: "Your face was close but not certain. Your teacher will confirm it." });
      else setStep({ kind: "result", tone: "bad", text: "Your face did not match. Scan the code and try again in better light, or speak to your teacher." });
    } catch (e) {
      setStep({ kind: "result", tone: "bad", text: e instanceof Error ? e.message : "Something went wrong." });
    }
  }, []);

  if (step.kind === "scan") return <Scanner onFound={claim} />;
  if (step.kind === "claiming" || step.kind === "sending") return <Frame>{step.kind === "claiming" ? "Checking the code…" : "Checking your face…"}</Frame>;
  if (step.kind === "face") return <FaceCheck turn={step.turn} shots={1} blinksNeeded={1} onDone={(f) => submit(step.checkin, f)} />;
  return (
    <div className="space-y-3">
      <Frame tone={step.tone}>{step.text}</Frame>
      {step.tone === "bad" && (
        <button type="button" onClick={() => setStep({ kind: "scan" })} className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2 text-sm font-bold">
          <QrCode className="h-4 w-4" aria-hidden /> Scan the code again
        </button>
      )}
    </div>
  );
}

// ---- the page -------------------------------------------------------------------------------------

function Inner() {
  const params = useSearchParams();
  const router = useRouter();
  const round = params.get("r") ?? "";
  const token = params.get("t") ?? "";
  const [status, setStatus] = useState<FaceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const [onCampus, setOnCampus] = useState<boolean | null>(null);
  const refresh = useCallback(() => faceStatus().then(setStatus).catch((e) => setError(e instanceof Error ? e.message : String(e))), []);
  useEffect(() => {
    void getCurrentUser().then((u) => {
      if (!u) {
        const here = window.location.pathname + window.location.search;
        router.replace(`/login/?next=${encodeURIComponent(here)}`);
      } else {
        void refresh();
        void campusCheck().then((c) => setOnCampus(c.onCampus)).catch(() => setOnCampus(null));
      }
    });
  }, [refresh, router]);

  const body = useMemo(() => {
    if (error) return <Frame tone="bad">{error}</Frame>;
    if (!status) return <p className="text-sm text-muted">Loading…</p>;
    if (onCampus === false) return <Frame tone="bad"><AlertTriangle className="mr-2 inline h-4 w-4" aria-hidden />{selfieError("off_campus")}</Frame>;
    if (!status.enrolled || again) return <Enrol onDone={() => { setAgain(false); void refresh(); }} />;
    if (status.status === "pending") return <Frame tone="wait"><Clock className="mr-2 inline h-4 w-4" aria-hidden />Your face is registered. Waiting for your teacher to approve it.</Frame>;
    if (status.status === "rejected") return <Frame tone="bad"><AlertTriangle className="mr-2 inline h-4 w-4" aria-hidden />Your teacher did not approve this registration. Speak to your teacher, then register again.</Frame>;
    if (status.phoneOk === false) return <Frame tone="bad">This is not the phone you registered with. Use your own phone, or ask your teacher to allow a new one.</Frame>;
    return <Attend round={round} token={token} />;
  }, [error, status, again, round, token, refresh, onCampus]);

  return (
    <main className="mx-auto max-w-lg space-y-5 p-5">
      <BackButton fallback="/student/" label="Back to my courses" />
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-black">
          <CheckCircle2 className="h-6 w-6" aria-hidden /> Selfie attendance
        </h1>
        <p className="text-sm text-muted">Mark yourself present with the code on the classroom screen and a quick selfie check.</p>
      </header>
      {body}
      {status?.enrolled && (
        <p className="text-xs text-muted">
          <button type="button" className="font-bold underline" onClick={() => setAgain(true)}>Register my face again</button>
          {" · "}
          <Link href="/student/" className="font-bold underline">Back to my courses</Link>
        </p>
      )}
    </main>
  );
}

export function SelfieFlow() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Inner />
    </Suspense>
  );
}
