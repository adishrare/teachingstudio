"use client";

/**
 * Plays a recorded lecture as one timeline across its 10-minute parts, so a time in the transcript or
 * a note's ▶ 12:34 chip can jump straight to that moment (SM-29).
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { fmtTime, recordingSeconds, segmentAudio, type LectureRecording } from "@/lib/class-notes";
import { smallInputCls } from "../ui";

export interface PlayerHandle {
  seek: (seconds: number) => void;
}

export const LecturePlayer = forwardRef<PlayerHandle, { recording: LectureRecording; compact?: boolean }>(function LecturePlayer({ recording, compact }, ref) {
  const parts = recording.segments.filter((s) => s.storagePath).sort((a, b) => a.offsetS - b.offsetS);
  const audio = useRef<HTMLAudioElement | null>(null);
  const urls = useRef(new Map<number, string>());
  const [part, setPart] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [jump, setJump] = useState("");
  const total = recordingSeconds(recording);

  useEffect(
    () => () => {
      for (const u of urls.current.values()) URL.revokeObjectURL(u);
      urls.current.clear();
    },
    [recording.id]
  );

  async function load(idx: number): Promise<string> {
    const have = urls.current.get(idx);
    if (have) return have;
    const seg = parts.find((s) => s.idx === idx)!;
    const u = URL.createObjectURL(await segmentAudio(seg));
    urls.current.set(idx, u);
    return u;
  }

  async function seek(t: number) {
    setError(null);
    const seg = [...parts].reverse().find((s) => t >= s.offsetS) ?? parts[0];
    if (!seg || !audio.current) return;
    try {
      const src = await load(seg.idx);
      const a = audio.current;
      if (part !== seg.idx || !a.src) {
        a.src = src;
        setPart(seg.idx);
        await new Promise<void>((r) => {
          a.onloadedmetadata = () => r();
          setTimeout(r, 3000);
        });
      }
      a.currentTime = Math.max(0, t - seg.offsetS);
      await a.play().catch(() => undefined);
    } catch {
      setError("This part of the audio could not be loaded. It may have been deleted to save space.");
    }
  }

  useImperativeHandle(ref, () => ({ seek: (t: number) => void seek(t) }));

  if (!parts.length) return <p className="text-xs text-muted">The audio of this lecture has been deleted; the transcript is kept.</p>;

  const offset = parts.find((s) => s.idx === part)?.offsetS ?? 0;
  return (
    <div className={`flex flex-wrap items-center gap-2 ${compact ? "" : "rounded-xl border border-line bg-white p-3 dark:bg-dark-bg"}`}>
      <audio
        ref={audio}
        controls
        preload="none"
        aria-label={`Lecture audio, ${fmtTime(total)} long`}
        className="h-9 min-w-[220px] flex-1"
        onTimeUpdate={(e) => setNow(offset + e.currentTarget.currentTime)}
        onEnded={() => {
          const i = parts.findIndex((s) => s.idx === part);
          const next = parts[i + 1];
          if (next) void seek(next.offsetS);
        }}
        onPlay={() => part === null && void seek(0)}
      />
      <span className="text-xs tabular-nums text-muted">
        {fmtTime(now)} / {fmtTime(total)}
      </span>
      {parts.length > 1 && <span className="text-xs text-muted">{parts.length} parts</span>}
      <form
        className="flex items-center gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          const m = jump.trim().match(/^(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?$/);
          if (!m) return;
          const n = [m[1], m[2], m[3]].filter((x): x is string => x !== undefined).map(Number);
          void seek(n.reduce((a, x) => a * 60 + x, 0) * (n.length === 1 ? 60 : 1));
        }}
      >
        <label className="text-xs text-muted" htmlFor={`jump-${recording.id}`}>
          Go to
        </label>
        <input id={`jump-${recording.id}`} value={jump} onChange={(e) => setJump(e.target.value)} placeholder="12:30" className={`${smallInputCls} w-20`} />
      </form>
      {error && <p className="w-full text-xs text-rose">{error}</p>}
    </div>
  );
});
