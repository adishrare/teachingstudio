"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, TriangleAlert, X } from "lucide-react";
import { JOB_EVENT, aiJobs, doneTitle, type AiJob } from "@/lib/ai-jobs";

const lectureLink = (j: AiJob) => `/course/?id=${encodeURIComponent(j.courseId)}&section=lectures`;

/**
 * On every page: a small indicator while lecture AI work runs in the background, and a notice when it
 * finishes or stops, with a link to the lecture. Also picks up work interrupted by a reload.
 */
export function AiJobsNotice() {
  const [jobs, setJobs] = useState<AiJob[]>([]);
  const [finished, setFinished] = useState<AiJob[]>([]);

  useEffect(() => {
    const r = aiJobs();
    setJobs(r.jobs());
    const off = r.subscribe(setJobs);
    r.resume();
    const on = (e: Event) => {
      const j = (e as CustomEvent<AiJob>).detail;
      setFinished((f) => [j, ...f.filter((x) => x.id !== j.id)].slice(0, 3));
    };
    window.addEventListener(JOB_EVENT, on);
    return () => {
      off();
      window.removeEventListener(JOB_EVENT, on);
    };
  }, []);

  const active = jobs.filter((j) => j.status === "running" || j.status === "queued");
  const running = active.find((j) => j.status === "running") ?? active[0];
  const close = (id: string) => setFinished((f) => f.filter((x) => x.id !== id));

  if (!running && !finished.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-[min(24rem,calc(100vw-2.5rem))] flex-col gap-2 print:hidden">
      {finished.map((j) => (
        <div key={j.id} role="status" aria-live="polite" className="pointer-events-auto rounded-2xl border border-line bg-white p-4 text-sm shadow-xl dark:bg-dark-card">
          <div className="flex items-start gap-2">
            {j.status === "done" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-deep-sage" /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose" />}
            <div className="min-w-0 flex-1">
              <p className="font-bold">{j.status === "done" ? doneTitle(j) : j.kind === "note" ? "The class note could not be written" : "The transcription stopped"}</p>
              <p className="truncate text-xs text-muted">
                {j.courseCode} · {j.title}
              </p>
              {j.status === "done" && (j.pdfTopics?.length ?? 0) > 0 && (
                <p className="mt-1 text-xs">Added to Study Materials as a PDF, hidden from students until you show it.</p>
              )}
              {j.status === "failed" && <p className="mt-1 line-clamp-3 text-xs text-rose">{j.error}</p>}
              <Link href={lectureLink(j)} onClick={() => close(j.id)} className="mt-2 inline-block text-xs font-bold underline underline-offset-2">
                Open the lecture
              </Link>
            </div>
            <button type="button" onClick={() => close(j.id)} aria-label="Dismiss" className="rounded p-0.5 text-muted hover:text-ink">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
      {running && (
        <Link
          href={lectureLink(running)}
          className="pointer-events-auto flex items-center gap-2 self-end rounded-full bg-ink px-3.5 py-2 text-xs text-white shadow-lg"
          aria-label={`AI working in the background: ${running.title}`}
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span className="max-w-[16rem] truncate">
            {running.kind === "note" ? "Class note" : "Transcript"}: {running.stage || "Waiting to start…"}
          </span>
          {active.length > 1 && <span className="rounded-full bg-white/20 px-1.5">+{active.length - 1}</span>}
        </Link>
      )}
    </div>
  );
}
