/**
 * Background AI work for lectures: transcription and class notes keep running while the teacher uses
 * the rest of Wingfold Edu, and the teacher is told when each is done (in the app, and by the browser's
 * notification when Wingfold Edu is in the background).
 *
 * Jobs run one at a time (the free AI allows only a few requests a minute) and are kept in this
 * browser, so a job interrupted by a reload or a closed tab carries on the next time Wingfold Edu is opened.
 * Parts already transcribed are never sent again.
 */
import {
  generateNote,
  listRecordings,
  stageText,
  transcribeRecording,
  transcriptState,
  type NoteStage,
  type Provider,
} from "./class-notes";

export interface AiJob {
  id: string;
  /** "transcribe" only, or "note" (transcribes first when needed, then writes the note). */
  kind: "transcribe" | "note";
  courseId: string;
  courseCode: string;
  recordingId: string;
  title: string;
  lectureDate: string;
  provider: Provider;
  clean: boolean;
  force: boolean;
  note?: { materialIds: string[]; topicIds: string[]; instruction: string; replaceNoteId?: string };
  status: "queued" | "running" | "done" | "failed";
  stage: string;
  error?: string;
  noteId?: string;
  /** Topic ids the note's PDF was added under in Study Materials. */
  pdfTopics?: string[];
  doneParts: number[];
  createdAt: string;
  finishedAt?: string;
}

export interface JobDeps {
  transcribe: typeof transcribeRecording;
  write: typeof generateNote;
  recordings: typeof listRecordings;
  /** Adds the note as a PDF under topics without material; returns those topic ids. */
  addPdf: (n: { id: string; courseId: string; topicIds: string[]; md: string; date: string }) => Promise<string[]>;
  store: Pick<Storage, "getItem" | "setItem">;
  now: () => Date;
}

const KEY = "eduloom:ai-jobs:v1";
const KEEP_FINISHED = 20;
export const JOB_EVENT = "eduloom:ai-job";

export function createJobRunner(deps: JobDeps) {
  let list: AiJob[] = [];
  let loaded = false;
  let running = false;
  const listeners = new Set<(jobs: AiJob[]) => void>();

  const load = () => {
    if (loaded) return;
    loaded = true;
    try {
      const raw = JSON.parse(deps.store.getItem(KEY) ?? "[]");
      list = Array.isArray(raw) ? raw : [];
    } catch {
      list = [];
    }
  };
  const save = () => {
    const finished = list.filter((j) => j.status === "done" || j.status === "failed");
    const drop = new Set(finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED)).map((j) => j.id));
    list = list.filter((j) => !drop.has(j.id));
    try {
      deps.store.setItem(KEY, JSON.stringify(list));
    } catch {
      /* storage full: the job still runs */
    }
    for (const fn of listeners) fn([...list]);
  };
  const update = (id: string, patch: Partial<AiJob>) => {
    list = list.map((j) => (j.id === id ? { ...j, ...patch } : j));
    save();
  };
  const get = (id: string) => list.find((j) => j.id === id);

  async function run(job: AiJob): Promise<void> {
    update(job.id, { status: "running", stage: "Starting…", error: undefined });
    const onStage = (s: NoteStage) => update(job.id, { stage: stageText(s) });
    try {
      const rec = (await deps.recordings(job.courseId)).find((r) => r.id === job.recordingId);
      if (!rec) throw new Error("The lecture was not found. It may have been deleted.");
      const needTranscript = job.kind === "transcribe" || job.force || transcriptState(rec) !== "done";
      if (needTranscript) {
        await deps.transcribe(rec, onStage, {
          force: job.force,
          provider: job.provider,
          clean: job.clean,
          skip: get(job.id)?.doneParts ?? [],
          onPartDone: (idx) => update(job.id, { doneParts: [...(get(job.id)?.doneParts ?? []), idx] }),
        });
      }
      if (job.kind === "note" && job.note) {
        const r = await deps.write({ courseId: job.courseId, recordingId: job.recordingId, ...job.note }, onStage);
        update(job.id, { noteId: r.noteId });
        onStage({ step: "pdf" });
        let pdfTopics: string[] = [];
        try {
          pdfTopics = await deps.addPdf({ id: r.noteId, courseId: job.courseId, topicIds: job.note.topicIds, md: r.markdown, date: job.lectureDate });
        } catch {
          /* the note is written; the PDF can be added when it is approved */
        }
        update(job.id, { pdfTopics });
      }
      update(job.id, { status: "done", stage: "", finishedAt: deps.now().toISOString() });
    } catch (e) {
      update(job.id, { status: "failed", stage: "", error: e instanceof Error ? e.message : String(e), finishedAt: deps.now().toISOString() });
    }
    announce(get(job.id)!);
  }

  async function kick(): Promise<void> {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const next = list.find((j) => j.status === "queued");
        if (!next) break;
        await run(next);
      }
    } finally {
      running = false;
    }
  }

  function announce(job: AiJob) {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(JOB_EVENT, { detail: job }));
    const N = (window as unknown as { Notification?: typeof Notification }).Notification;
    if (N && N.permission === "granted" && document.visibilityState === "hidden") {
      try {
        new N(job.status === "done" ? doneTitle(job) : "Wingfold Edu: the AI work stopped", {
          body: job.status === "done" ? `${job.courseCode} · ${job.title}` : job.error?.slice(0, 160),
          tag: job.id,
        });
      } catch {
        /* some browsers allow notifications only from a service worker */
      }
    }
  }

  return {
    jobs(): AiJob[] {
      load();
      return [...list];
    },
    subscribe(fn: (jobs: AiJob[]) => void): () => void {
      load();
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Queue a job. A job already waiting or running for the same lecture and kind is returned instead. */
    enqueue(j: Omit<AiJob, "id" | "status" | "stage" | "doneParts" | "createdAt">): AiJob {
      load();
      const same = list.find((x) => x.recordingId === j.recordingId && x.kind === j.kind && (x.status === "queued" || x.status === "running"));
      if (same) return same;
      const job: AiJob = { ...j, id: `job-${deps.now().getTime()}-${Math.random().toString(36).slice(2, 7)}`, status: "queued", stage: "Waiting to start…", doneParts: [], createdAt: deps.now().toISOString() };
      list = [...list, job];
      save();
      void kick();
      return job;
    },
    /** Pick up jobs interrupted by a reload or a closed tab. */
    resume(): void {
      load();
      let changed = false;
      list = list.map((j) => {
        if (j.status !== "running") return j;
        changed = true;
        return { ...j, status: "queued" as const, stage: "Continuing…" };
      });
      if (changed) save();
      void kick();
    },
    dismiss(id: string): void {
      load();
      list = list.filter((j) => j.id !== id);
      save();
    },
    /** For tests: wait until nothing is queued or running. */
    async idle(): Promise<void> {
      while (running || list.some((j) => j.status === "queued")) await new Promise((r) => setTimeout(r, 5));
    },
  };
}

export const doneTitle = (job: AiJob) => (job.kind === "note" ? "Class note ready" : "Transcript ready");

export type JobRunner = ReturnType<typeof createJobRunner>;

let runner: JobRunner | null = null;

/** The app's runner (created on first use, in the browser only). */
export function aiJobs(): JobRunner {
  runner ??= createJobRunner({
    transcribe: transcribeRecording,
    write: generateNote,
    recordings: listRecordings,
    addPdf: async (n) => (await import("@/components/notes/note-material")).addNotePdfForEmptyTopics(n),
    store: typeof localStorage !== "undefined" ? localStorage : { getItem: () => null, setItem: () => undefined },
    now: () => new Date(),
  });
  return runner;
}

/** Ask once (from a click) whether Wingfold Edu may show a notification when background work finishes. */
export function askToNotify(): void {
  const N = typeof window !== "undefined" ? (window as unknown as { Notification?: typeof Notification }).Notification : undefined;
  if (N && N.permission === "default") void N.requestPermission().catch(() => undefined);
}
