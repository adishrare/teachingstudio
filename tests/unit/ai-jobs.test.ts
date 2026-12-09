import { describe, expect, it, vi } from "vitest";
import { createJobRunner, type JobDeps } from "../../src/lib/ai-jobs";
import type { LectureRecording } from "../../src/lib/class-notes";

const REC: LectureRecording = {
  id: "r1",
  courseId: "c1",
  lectureDate: "2026-12-09",
  title: "Z-transform",
  topicIds: ["t1"],
  language: "en",
  source: "recorded",
  createdAt: "",
  segments: [0, 1, 2].map((idx) => ({ idx, storagePath: `c1/r1/${idx}.webm`, mime: "audio/webm", bytes: 10, offsetS: idx * 600, durationS: 600, transcript: null, edited: false })),
};

function memoryStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

function deps(over: Partial<JobDeps> = {}): JobDeps & { store: ReturnType<typeof memoryStore> } {
  return {
    transcribe: vi.fn(async (_rec, onStage, opts) => {
      const o = typeof opts === "object" ? opts : {};
      for (const s of REC.segments) {
        if (o.skip?.includes(s.idx)) continue;
        onStage({ step: "transcribe", part: s.idx + 1, of: 3 });
        o.onPartDone?.(s.idx);
      }
      return new Map();
    }) as unknown as JobDeps["transcribe"],
    write: vi.fn(async (_r, onStage) => {
      onStage({ step: "write" });
      return { noteId: "n1", markdown: "# Z-transform\n\nText", warnings: [], namesRemoved: 0, model: "gemini" };
    }) as unknown as JobDeps["write"],
    recordings: vi.fn(async () => [REC]),
    addPdf: vi.fn(async () => ["t1"]),
    store: memoryStore(),
    now: () => new Date("2026-12-09T10:00:00Z"),
    ...over,
  } as JobDeps & { store: ReturnType<typeof memoryStore> };
}

const base = { courseId: "c1", courseCode: "EC501", recordingId: "r1", title: "Z-transform", lectureDate: "2026-12-09", provider: "free" as const, clean: true, force: false };

describe("background AI jobs", () => {
  it("transcribes, writes the note, adds the PDF and reports done", async () => {
    const d = deps();
    const r = createJobRunner(d);
    const seen: string[] = [];
    r.subscribe((jobs) => seen.push(jobs[0]?.stage ?? ""));
    r.enqueue({ ...base, kind: "note", note: { materialIds: [], topicIds: ["t1"], instruction: "" } });
    await r.idle();
    const [job] = r.jobs();
    expect(job).toMatchObject({ status: "done", noteId: "n1", pdfTopics: ["t1"], doneParts: [0, 1, 2] });
    expect(d.addPdf).toHaveBeenCalledWith({ id: "n1", courseId: "c1", topicIds: ["t1"], md: "# Z-transform\n\nText", date: "2026-12-09" });
    expect(seen.some((s) => /Transcribing part 2 of 3/.test(s))).toBe(true);
    expect(seen.some((s) => /Writing the class note/.test(s))).toBe(true);
  });

  it("does not queue the same work twice", () => {
    const r = createJobRunner(deps({ transcribe: vi.fn(() => new Promise(() => undefined)) as unknown as JobDeps["transcribe"] }));
    const a = r.enqueue({ ...base, kind: "transcribe" });
    const b = r.enqueue({ ...base, kind: "transcribe" });
    expect(b.id).toBe(a.id);
    expect(r.jobs()).toHaveLength(1);
  });

  it("carries on after a reload without sending finished parts again", async () => {
    const store = memoryStore();
    store.setItem(
      "eduloom:ai-jobs:v1",
      JSON.stringify([{ ...base, id: "j1", kind: "transcribe", status: "running", stage: "Transcribing part 2 of 3…", doneParts: [0], createdAt: "" }])
    );
    const d = deps({ store });
    const r = createJobRunner(d);
    r.resume();
    await r.idle();
    const opts = (d.transcribe as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![2] as { skip: number[] };
    expect(opts.skip).toEqual([0]);
    expect(r.jobs()[0]).toMatchObject({ status: "done", doneParts: [0, 1, 2] });
  });

  it("keeps the error when the work fails, and still runs the next job", async () => {
    let first = true;
    const d = deps({
      write: vi.fn(async () => {
        if (first) {
          first = false;
          throw new Error("The free AI's daily limit has been reached.");
        }
        return { noteId: "n2", markdown: "# x", warnings: [], namesRemoved: 0, model: "m" };
      }),
    });
    const r = createJobRunner(d);
    r.enqueue({ ...base, kind: "note", note: { materialIds: [], topicIds: [], instruction: "" } });
    r.enqueue({ ...base, recordingId: "r1", kind: "transcribe", force: true });
    await r.idle();
    const [a, b] = r.jobs();
    expect(a).toMatchObject({ status: "failed", error: "The free AI's daily limit has been reached." });
    expect(b!.status).toBe("done");
  });

  it("a PDF that cannot be made does not fail the note", async () => {
    const r = createJobRunner(deps({ addPdf: vi.fn(async () => Promise.reject(new Error("no canvas"))) }));
    r.enqueue({ ...base, kind: "note", note: { materialIds: [], topicIds: ["t1"], instruction: "" } });
    await r.idle();
    expect(r.jobs()[0]).toMatchObject({ status: "done", noteId: "n1", pdfTopics: [] });
  });
});
