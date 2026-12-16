"use client";

/**
 * Student side of Continuous Assessment (3.15).
 * The projector QR opens /ca/join/?sessionId=…&token=… with the phone's camera.
 * Each scan marks the student present for the question on screen (CA-30, CA-32);
 * answers, correctness and response time are handled by the database functions
 * of migration 005, so the answer key never reaches the phone (SEC-21).
 */
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Lock, QrCode } from "lucide-react";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { getCurrentUser } from "@/lib/workspace";
import { BackButton } from "@/components/BackButton";
import { LoadingScreen } from "@/components/LoadStatus";
import { QrScanner } from "@/components/student/QrScanner";
import { ConnectionCheck } from "@/components/ConnectionCheck";

interface LiveState {
  ok: boolean;
  error?: string;
  state?: string;
  title?: string;
  questionIndex?: number;
  questionCount?: number;
  joined?: boolean;
  verified?: boolean;
  locked?: boolean;
  answered?: boolean;
  serverNow?: number;
  endsAt?: number | null;
  question?: { id: string; optionCount: number; marks: number; timeSec: number } | null;
}

const ERRORS: Record<string, string> = {
  not_enrolled: "You are not enrolled in this course. Ask your teacher to add your institute email.",
  session_not_running: "This assessment is not running now.",
  invalid_token: "This QR code has expired. Scan the code on the screen again.",
  other_device: "You joined this assessment on another device. Use that device.",
  device_in_use: "This device is already used by another student in this assessment.",
  invalid_device: "This browser could not be identified. Reload and scan again.",
  locked: "You left the assessment screen while it was running, so you were removed. Scanning again will not let you back in. Ask your teacher to reinstate you.",
  question_closed: "This question has closed.",
  time_up: "Time is up for this question.",
  scan_required: "Scan the QR code on the screen for this question first.",
  already_answered: "You have already answered this question.",
};

function deviceId(): string {
  const KEY = "ts_student_device_id";
  let id = window.localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    window.localStorage.setItem(KEY, id);
  }
  return id;
}

function JoinInner() {
  const params = useSearchParams();
  const router = useRouter();
  const sessionId = params.get("sessionId") ?? "";
  const token = params.get("token") ?? "";

  const [ready, setReady] = useState(false);
  const [live, setLive] = useState<LiveState | null>(null);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const shownAt = useRef<{ questionId: string; at: number } | null>(null);
  const clockOffset = useRef(0);

  const refresh = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase || !sessionId) return;
    const { data, error } = await supabase.rpc("ca_live_state", { p_session: sessionId });
    if (error) {
      setMessage({ type: "err", text: "Connection problem. Retrying…" });
      return;
    }
    const s = data as LiveState;
    if (s.serverNow) clockOffset.current = s.serverNow - Date.now();
    setLive(s);
  }, [sessionId]);

  /** Check a scanned code for the question on screen and mark the student present for it. */
  const joinWith = useCallback(
    async (code: string) => {
      const { data, error } = await getSupabaseClient()!.rpc("ca_join", { p_session: sessionId, p_token: code, p_device: deviceId() });
      const r = (data ?? {}) as { ok?: boolean; error?: string };
      if (error || !r.ok) setMessage({ type: "err", text: ERRORS[r.error ?? ""] ?? "Could not join. Scan the QR code again." });
      else setMessage({ type: "ok", text: "Present for this question." });
      await refresh();
    },
    [sessionId, refresh]
  );

  // Sign-in, then join (verify the scanned QR for the current question).
  useEffect(() => {
    async function init() {
      if (!isSupabaseConfigured) {
        setMessage({ type: "err", text: "Live assessment needs the online system (Supabase is not configured)." });
        setReady(true);
        return;
      }
      const user = await getCurrentUser();
      if (!user) {
        const here = `/ca/join/?sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(token)}`;
        router.replace(`/login/?next=${encodeURIComponent(here)}`);
        return;
      }
      if (sessionId && token) {
        const { data, error } = await getSupabaseClient()!.rpc("ca_join", {
          p_session: sessionId,
          p_token: token,
          p_device: deviceId(),
        });
        const r = (data ?? {}) as { ok?: boolean; error?: string };
        if (error || !r.ok) {
          setMessage({ type: "err", text: ERRORS[r.error ?? ""] ?? "Could not join. Scan the QR code again." });
        } else {
          setMessage({ type: "ok", text: "Present for this question." });
        }
        // Drop the one-time token from the address bar.
        window.history.replaceState(null, "", `/ca/join/?sessionId=${encodeURIComponent(sessionId)}`);
      }
      await refresh();
      setReady(true);
    }
    void init();
  }, [sessionId, token, router, refresh]);

  // Live updates: Realtime when available, polling as fallback (FL-4).
  useEffect(() => {
    if (!ready || !isSupabaseConfigured || !sessionId) return;
    const supabase = getSupabaseClient()!;
    const channel = supabase
      .channel(`ca-${sessionId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "ca_sessions", filter: `id=eq.${sessionId}` }, () => {
        void refresh();
      })
      .subscribe();
    const poll = setInterval(() => void refresh(), 2500);
    const tick = setInterval(() => setNowMs(Date.now()), 500);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      void supabase.removeChannel(channel);
    };
  }, [ready, sessionId, refresh]);

  // Leaving the app once the questions have started removes the student for good (anti-cheating, DPR).
  // The waiting room does not count. The server only locks while questions are running.
  const watch = !!live?.ok && !!live.joined && !live.locked && ["question_open", "question_closed", "paused"].includes(live.state ?? "");
  useEffect(() => {
    if (!ready || !watch) return;
    const lock = () => void getSupabaseClient()?.rpc("ca_lock_self", { p_session: sessionId }).then(() => refresh());
    const onHide = () => {
      if (document.visibilityState === "hidden") lock();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", lock);
    // Keep the screen awake so the phone's own screen timeout is not mistaken for leaving.
    let wake: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } };
    void nav.wakeLock?.request("screen").then((w) => (wake = w)).catch(() => undefined);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", lock);
      void wake?.release().catch(() => undefined);
    };
  }, [ready, watch, sessionId, refresh]);

  // Note when the options first appeared on this phone (CA-53).
  const q = live?.question ?? null;
  if (q && live?.verified && (!shownAt.current || shownAt.current.questionId !== q.id)) {
    shownAt.current = { questionId: q.id, at: Date.now() };
  }

  async function answer(option: number) {
    if (!q || submitting) return;
    setSubmitting(true);
    setMessage(null);
    const responseMs = shownAt.current?.questionId === q.id ? Date.now() - shownAt.current.at : null;
    const { data, error } = await getSupabaseClient()!.rpc("ca_submit", {
      p_session: sessionId,
      p_question: q.id,
      p_option: option,
      p_nonce: crypto.randomUUID(),
      p_response_ms: responseMs,
    });
    const r = (data ?? {}) as { ok?: boolean; error?: string };
    if (error || !r.ok) {
      setMessage({ type: "err", text: ERRORS[r.error ?? ""] ?? "Your answer was not recorded. Try again." });
    } else {
      setMessage({ type: "ok", text: "Answer recorded." });
    }
    await refresh();
    setSubmitting(false);
  }

  if (!ready) return <LoadingScreen label="Joining the assessment…" />;

  const remaining =
    live?.endsAt && live.state === "question_open"
      ? Math.max(0, Math.ceil((live.endsAt - (nowMs + clockOffset.current)) / 1000))
      : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-mist p-4 text-ink">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xs">
        <div className="mb-4"><BackButton fallback="/student/" label="Back to my courses" /></div>
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Wingfold Edu · Live assessment</p>
        <h1 className="mt-1 text-lg font-black">{live?.title || "Continuous Assessment"}</h1>

        {message && (
          <div
            role="status"
            className={`mt-3 flex items-start gap-2 rounded-xl p-3 text-sm font-bold ${
              message.type === "ok" ? "bg-sage/10 text-deep-sage" : "bg-peach-tint text-rose"
            }`}
          >
            {message.type === "ok" ? <CheckCircle2 className="mt-0.5 h-4 w-4" /> : <AlertTriangle className="mt-0.5 h-4 w-4" />}
            {message.text}
          </div>
        )}

        {live && !live.ok && (
          <p className="mt-4 text-sm font-bold text-rose">{ERRORS[live.error ?? ""] ?? "Not available."}</p>
        )}

        {live?.ok && live.locked && (
          <div className="mt-4 flex items-center gap-2 rounded-xl bg-peach-tint p-3 text-sm font-bold text-rose">
            <Lock className="h-4 w-4" /> {ERRORS.locked}
          </div>
        )}

        {live?.ok && !live.locked && live.state === "question_open" && q && (
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs font-bold text-muted">
              <span>
                Question {(live.questionIndex ?? 0) + 1} of {live.questionCount}
              </span>
              {remaining !== null && <span aria-live="polite">{remaining}s left</span>}
            </div>
            {!live.verified ? (
              <>
                <div className="mt-4 flex items-center gap-2 rounded-xl bg-sky/10 p-3 text-sm font-bold text-slate">
                  <QrCode className="h-4 w-4" /> Scan the QR code on the screen to answer this question.
                </div>
                <button type="button" onClick={() => setScanning(true)} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate px-4 py-3 text-sm font-bold text-white">
                  <QrCode className="h-4 w-4" /> Scan QR to join this question
                </button>
              </>
            ) : live.answered ? (
              <p className="mt-4 rounded-xl bg-sage/10 p-3 text-sm font-bold text-deep-sage">
                Answer recorded. Wait for the next question.
              </p>
            ) : (
              <>
                <p className="mt-3 text-sm text-muted">Read the question on the classroom screen, then choose your answer.</p>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  {Array.from({ length: q.optionCount }, (_, i) => (
                    <button
                      key={i}
                      type="button"
                      aria-label={`Option ${String.fromCharCode(65 + i)}`}
                      disabled={submitting || remaining === 0}
                      onClick={() => void answer(i)}
                      className="rounded-2xl border-2 border-mist py-8 text-center text-4xl font-black text-slate hover:border-slate disabled:opacity-50"
                    >
                      {String.fromCharCode(65 + i)}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {live?.ok && !live.locked && live.state !== "completed" && live.state !== "question_open" && (
          <div className="mt-4"><ConnectionCheck /></div>
        )}
        {live?.ok && !live.locked && live.state !== "question_open" && (
          <p className="mt-4 text-sm text-muted">
            {live.state === "completed"
              ? "This assessment has ended. Your results will appear in your course page."
              : live.state === "question_closed"
                ? "Question closed. Watch the classroom screen for the answer."
                : "Waiting for the teacher to open the next question…"}
          </p>
        )}
      </div>
      {scanning && (
        <QrScanner
          onClose={() => setScanning(false)}
          onFound={(c) => {
            setScanning(false);
            if (c.sessionId !== sessionId) setMessage({ type: "err", text: "That code belongs to a different assessment." });
            else void joinWith(c.token);
          }}
        />
      )}
    </div>
  );
}

export default function CaJoinPage() {
  return (
    <Suspense fallback={<LoadingScreen label="Opening…" />}>
      <JoinInner />
    </Suspense>
  );
}
