"use client";

/** A student's finished Continuous Assessments: score, every question with the right answer, and strengths by level and outcome. */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronDown, QrCode, XCircle } from "lucide-react";
import { QrScanner } from "@/components/student/QrScanner";
import { EmptyNote, PanelHeader } from "@/components/student/PanelHeader";
import { BLOOM_NAMES, liveCa, myCaResults, type CaResult, type LiveCa } from "@/lib/student-data";

function Breakdown({ title, items }: { title: string; items: { label: string; got: number; of: number }[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-bold text-muted">{title}</p>
      <ul className="mt-1.5 space-y-1.5">
        {items.map((i) => {
          const p = i.of > 0 ? Math.round((i.got * 100) / i.of) : 0;
          return (
            <li key={i.label} className="flex items-center gap-2 text-xs">
              <span className="w-24 shrink-0 truncate font-medium">{i.label}</span>
              <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-mist" role="progressbar" aria-valuenow={p} aria-valuemin={0} aria-valuemax={100} aria-label={`${i.label} ${p}%`}>
                <span className="block h-full rounded-full bg-slate" style={{ width: `${p}%` }} />
              </span>
              <span className="w-9 shrink-0 text-right tabular-nums text-muted">{p}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function group(qs: CaResult["questions"], key: (q: CaResult["questions"][number]) => string | null) {
  const m = new Map<string, { label: string; got: number; of: number }>();
  for (const q of qs) {
    const k = key(q);
    if (!k) continue;
    const e = m.get(k) ?? { label: k, got: 0, of: 0 };
    e.got += q.marks;
    e.of += q.maxMarks;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/** "Scan QR to join": switches on only while the teacher has the assessment running on the projector. */
function JoinCard({ courseId }: { courseId: string }) {
  const router = useRouter();
  const [live, setLive] = useState<LiveCa | null>(null);
  const [scanning, setScanning] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    let stop = false;
    const load = () =>
      liveCa(courseId)
        .then((r) => !stop && setLive(r))
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 3000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [courseId]);
  return (
    <div className="rounded-2xl border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-black">{live ? live.title : "Live assessment"}</p>
          <p className="mt-0.5 text-xs text-muted">
            {live?.locked
              ? "You left the assessment screen while it was running, so you were removed. Scanning the QR code again will not let you back in. Ask your teacher if you need to be let back in."
              : live?.joined
                ? "You have joined. Go back to the assessment to answer. Do not switch to another app or you will be removed."
                : live
                  ? "Your teacher has started it. Scan the QR code on the classroom screen to join (you scan for the first two questions only). The questions are read on the screen; here you only choose A, B, C or D. Do not switch to another app while it runs, or you will be removed."
                  : "Waiting for your teacher to start the assessment on the projector. This button switches on by itself."}
          </p>
        </div>
        {live?.locked ? (
          <span className="inline-flex items-center gap-2 rounded-xl bg-peach-tint px-4 py-2.5 text-sm font-bold text-rose">Removed from this assessment</span>
        ) : live?.joined ? (
          <button
            type="button"
            onClick={() => router.push(`/ca/join/?sessionId=${encodeURIComponent(live.sessionId)}`)}
            className="inline-flex items-center gap-2 rounded-xl bg-slate px-4 py-2.5 text-sm font-bold text-white"
          >
            Return to the assessment
          </button>
        ) : (
          <button
            type="button"
            disabled={!live}
            onClick={() => {
              setNote("");
              setScanning(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-slate px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <QrCode className="h-4 w-4" /> Scan QR to join
          </button>
        )}
      </div>
      {note && <p role="alert" className="mt-3 text-xs font-bold text-rose">{note}</p>}
      {scanning && live && (
        <QrScanner
          onClose={() => setScanning(false)}
          onFound={(c) => {
            if (c.sessionId !== live.sessionId) {
              setScanning(false);
              setNote("That code belongs to a different assessment. Scan the one for this course.");
              return;
            }
            router.push(`/ca/join/?sessionId=${encodeURIComponent(c.sessionId)}&token=${encodeURIComponent(c.token)}`);
          }}
        />
      )}
    </div>
  );
}

export function CaPanel({ courseId }: { courseId: string }) {
  const [rows, setRows] = useState<CaResult[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    myCaResults(courseId)
      .then((r) => {
        setRows(r);
        setOpen(r[0]?.sessionId ?? null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [courseId]);

  return (
    <div className="space-y-5">
      <PanelHeader title="Continuous assessment" note="Your result in each live quiz, with the right answer and the reason for every question." />
      <JoinCard courseId={courseId} />
      {error && <p role="alert" className="rounded-xl bg-peach-tint px-4 py-3 text-sm text-rose">{error}</p>}
      {!error && rows === null && <p className="text-sm text-muted">Loading…</p>}
      {rows?.length === 0 && <EmptyNote>No live assessment has finished for you yet. After your teacher ends one you took part in, your result appears here.</EmptyNote>}
      <ul className="space-y-3">
        {rows?.map((s) => {
          const p = s.max > 0 ? Math.round((s.obtained * 1000) / s.max) / 10 : 0;
          const isOpen = open === s.sessionId;
          return (
            <li key={s.sessionId} className="rounded-2xl border border-line">
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.sessionId)} className="flex w-full flex-wrap items-center gap-3 px-5 py-4 text-left">
                <span className="min-w-0 flex-1">
                  <strong className="block text-sm">{new Date(s.at).toLocaleDateString()}</strong>
                  <span className="text-xs text-muted">
                    {s.questions.length} questions
                    {s.classMean !== null && ` · class average ${s.classMean} of ${s.max}`}
                  </span>
                </span>
                <span className="text-xl font-black tabular-nums">
                  {s.obtained}
                  <span className="text-sm font-bold text-muted"> / {s.max}</span>
                  <span className="ml-2 text-sm text-slate dark:text-sky">{p}%</span>
                </span>
                <ChevronDown aria-hidden className={`h-4 w-4 text-muted transition-transform ${isOpen ? "rotate-180" : ""}`} />
              </button>
              {isOpen && (
                <div className="space-y-5 border-t border-line px-5 py-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Breakdown title="By thinking level" items={group(s.questions, (q) => BLOOM_NAMES[q.bloom] ?? null)} />
                    <Breakdown title="By course outcome" items={group(s.questions, (q) => q.co)} />
                  </div>
                  <ol className="space-y-4">
                    {s.questions.map((q, i) => (
                      <li key={q.id} className="text-sm">
                        <p className="flex items-start gap-2 font-bold">
                          {q.correct ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-deep-sage" aria-label="Correct" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose" aria-label={q.answered ? "Wrong" : "Not answered"} />}
                          <span>
                            {i + 1}. {q.text}
                          </span>
                          <span className="ml-auto shrink-0 text-xs font-normal text-muted">
                            {q.marks}/{q.maxMarks}
                          </span>
                        </p>
                        <ul className="ml-6 mt-1.5 space-y-1">
                          {q.options.map((o, k) => (
                            <li key={k} className={`rounded-lg px-2 py-1 ${k === q.correctIndex ? "bg-sage-tint font-bold text-deep-sage" : k === q.selected ? "bg-peach-tint text-rose" : "text-muted"}`}>
                              {String.fromCharCode(65 + k)}. {o}
                              {k === q.correctIndex && <span className="ml-2 text-xs">right answer</span>}
                              {k === q.selected && k !== q.correctIndex && <span className="ml-2 text-xs">your answer</span>}
                            </li>
                          ))}
                        </ul>
                        {!q.answered && <p className="ml-6 mt-1 text-xs text-muted">You did not answer this question in time.</p>}
                        {q.explanation && <p className="ml-6 mt-1.5 text-xs text-muted">Why: {q.explanation}</p>}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
