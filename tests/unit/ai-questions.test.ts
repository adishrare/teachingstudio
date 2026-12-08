import { describe, expect, it } from "vitest";
import {
  NOTES_RULES,
  PAGE_ID,
  QUESTION_RULES,
  checkItem,
  geminiRetry,
  planNotesJobs,
  progressKey,
  readProgress,
  videoNotesRules,
  youtubeSecondsFromHtml,
  courseBlock,
  htmlToText,
  isFetchableUrl,
  materialBlock,
  materialFingerprint,
  materialLabel,
  notesSource,
  parseItems,
  resultKey,
  stemHash,
  stemOpening,
  taskBlock,
  type CheckContext,
} from "../../supabase/functions/ca-questions/index";
import { bloomMix, coCoverage, defaultCoIds, sourceLabeller, toDraftQuestions, topicChoices } from "../../src/lib/ai-questions";
import { INITIAL_STATE, type QuestionItem, type WorkspaceState } from "../../src/lib/store";

const good = {
  q: "A causal sequence x[n] = 0.5^n u[n]. What is the ROC of X(z)?",
  o: ["|z| > 0.5", "|z| < 0.5", "|z| > 2", "All z"],
  a: 0,
  e: "Right-sided: outside the outermost pole.",
  co: "CO2",
  bl: 3,
  v: "determine",
  t: 45,
  s: "m3fa2c-p4",
};
const ctx = (): CheckContext => ({
  cos: new Map([
    ["CO1", 2],
    ["CO2", 3],
  ]),
  allowedCos: null,
  pageIds: new Set(["m3fa2c-p4"]),
  seen: new Set(),
});

describe("prompt order keeps the fixed part first (cacheable prefix)", () => {
  it("rules are the fixed Appendix B.1 text, identical for every request", () => {
    expect(QUESTION_RULES).toContain("Use ONLY facts, formulas and values present in MATERIAL");
    expect(QUESTION_RULES).toContain("minified JSON array only");
    expect(NOTES_RULES).toContain("At most 1100 words");
  });
  it("course block, then material, then the task; only the task changes between requests", () => {
    const course = courseBlock("ECE501", "Digital Signal Processing", 3, [{ code: "CO1", max: 2, statement: "Explain sampling" }]);
    expect(course).toBe("COURSE: ECE501 Digital Signal Processing, year 3\nCOs (code: max level: statement):\nCO1: 2: Explain sampling");
    const mat = materialBlock([{ title: "Z-transform", notes: "[m3fa2c-p4] ROC: |z| > r" }]);
    expect(mat.startsWith("MATERIAL (topic notes; page ids in [ ]):")).toBe(true);
    const a = taskBlock({ count: 20, maxLowPct: 40, coCodes: ["CO1", "CO2"], avoid: [] });
    const b = taskBlock({ count: 1, maxLowPct: 40, coCodes: [], avoid: ["Which of these"], target: { co: "CO2", bl: 3 } });
    expect(a).toBe("TASK: 20 questions. Mix: level 1-2 <= 40%, level 3-4 >= 60%.\nUse COs: CO1,CO2.");
    expect(b).toContain("TASK: 1 question.");
    expect(b).toContain("This question: CO CO2, level 3.");
    expect(b).toContain('start like: "Which of these"');
  });
  it("only the opening words of earlier stems are sent", () => {
    expect(stemOpening("Find the ROC of the sequence x[n] = 0.5^n u[n] given below", 8)).toBe("Find the ROC of the sequence x[n] =");
  });
});

describe("B.4 checks", () => {
  it("accepts a well-formed item and keeps its source", () => {
    const r = checkItem(good, ctx());
    expect("item" in r && r.item).toMatchObject({ co: "CO2", bl: 3, a: 0, s: "m3fa2c-p4", t: 45 });
    expect("item" in r && r.item.vw).toBeUndefined();
  });
  it("sends back items that break the rules, with the reason", () => {
    const bad = (patch: object) => checkItem({ ...good, ...patch }, ctx());
    expect(bad({ o: ["a", "b", "c"] })).toMatchObject({ reason: "there must be exactly 4 non-empty options", repairable: true });
    expect(bad({ o: ["x", "X", "y", "z"] })).toMatchObject({ reason: "two options are the same" });
    expect(bad({ o: ["a", "b", "c", "None of the above"] })).toMatchObject({ repairable: true });
    expect(bad({ a: 4 })).toMatchObject({ reason: "a must be the index 0-3 of the correct option" });
    expect(bad({ co: "CO9" })).toMatchObject({ reason: "co must be one of CO1, CO2" });
    expect(bad({ co: "CO1", bl: 3 })).toMatchObject({ reason: "CO1 allows level 2 at most (AF-3)" });
    expect(bad({ bl: 5 })).toMatchObject({ reason: "bl must be 1, 2, 3 or 4" });
  });
  it("restricts to the chosen COs", () => {
    const c = ctx();
    c.allowedCos = new Set(["CO1"]);
    expect(checkItem(good, c)).toMatchObject({ reason: "use only CO1" });
  });
  it("a verb outside its level is kept with a warning; time is clamped; an unknown source is dropped", () => {
    const r = checkItem({ ...good, v: "design", t: 500, s: "zz" }, ctx());
    expect("item" in r && r.item).toMatchObject({ vw: true, t: 120, s: null });
  });
  it("a stem already in the bank is a duplicate, whatever its case or spacing", () => {
    const c = ctx();
    c.seen.add(stemHash(good.q.toUpperCase().replace(/ /g, "  ")));
    expect(checkItem(good, c)).toMatchObject({ reason: "duplicate of a question already in the bank", repairable: false });
  });
});

describe("parsing the reply", () => {
  it("reads an array, a fenced array, or an object holding the array", () => {
    expect(parseItems(JSON.stringify([good]))).toHaveLength(1);
    expect(parseItems("```json\n" + JSON.stringify([good, good]) + "\n```")).toHaveLength(2);
    expect(parseItems(JSON.stringify({ items: [good] }))).toHaveLength(1);
    expect(parseItems("Here you go: " + JSON.stringify([good]))).toHaveLength(1);
    expect(() => parseItems("Sorry, I cannot")).toThrow();
  });
});

describe("notes are made once and reused", () => {
  it("page ids come from the material's own id, so they are unique and stable", () => {
    expect(materialLabel("3fa2c9d1-0000-4000-8000-000000000000")).toBe("m3fa2c");
    expect("[m3fa2c-p4] x [m00abc] y".match(PAGE_ID)).toEqual(["[m3fa2c-p4]", "[m00abc]"]);
  });
  it("the source drops headers and slide numbers and marks each page", () => {
    const pages = ["ECE DEPT\nZ-transform definition\n1", "ECE DEPT\nROC of causal sequences\n2", "ECE DEPT\nPoles and zeros\n3"];
    const src = notesSource("Z-transform", [{ label: "m3fa2c", title: "Slides", kind: "file", pages }], 10000);
    expect(src.text).toContain("[m3fa2c-p2] ROC of causal sequences");
    expect(src.text).not.toContain("ECE DEPT");
    expect(src.pageIds).toEqual(["m3fa2c-p1", "m3fa2c-p2", "m3fa2c-p3"]);
  });
  it("the source is capped", () => {
    const src = notesSource("T", [{ label: "m00001", title: "Big", kind: "file", pages: ["x".repeat(5000), "y".repeat(5000)] }], 3000);
    expect(src.text.length).toBeLessThan(3200);
  });
  it("the fingerprint changes when material is added, replaced or edited, not when reordered", () => {
    const a = { id: "m1", version: 1 };
    const b = { id: "m2", version: 1 };
    const f = materialFingerprint([a, b]);
    expect(materialFingerprint([b, a])).toBe(f);
    expect(materialFingerprint([a, { id: "m2", version: 2 }])).not.toBe(f);
    expect(materialFingerprint([a])).not.toBe(f);
    expect(materialFingerprint([{ id: "n", text: "v1" }])).not.toBe(materialFingerprint([{ id: "n", text: "v2" }]));
  });
  it("the result-cache key depends on notes, count, mix and COs only", () => {
    const t = { count: 20, maxLowPct: 40, coCodes: ["CO2", "CO1"], avoid: ["x"] };
    const k = resultKey("c1", ["f2", "f1"], t);
    expect(resultKey("c1", ["f1", "f2"], { ...t, coCodes: ["CO1", "CO2"], avoid: ["y"] })).toBe(k);
    expect(resultKey("c1", ["f1", "f2"], { ...t, count: 10 })).not.toBe(k);
    expect(resultKey("c1", ["f1", "f3"], t)).not.toBe(k);
  });
});

describe("links", () => {
  it("only public https pages are fetched (no local or private addresses)", () => {
    expect(isFetchableUrl("https://nptel.ac.in/courses/117102060")).toBe(true);
    for (const u of [
      "http://nptel.ac.in/x",
      "https://localhost/x",
      "https://127.0.0.1/x",
      "https://10.0.0.5/x",
      "https://[::1]/x",
      "https://intranet/x",
      "https://user:pw@example.com/",
      "https://example.com:8443/",
      "https://abc.supabase.co/rest/v1/",
      "file:///etc/passwd",
    ])
      expect(isFetchableUrl(u), u).toBe(false);
  });
  it("web pages become plain text", () => {
    expect(htmlToText("<html><script>x()</script><h1>Gauss&#39;s law</h1><p>Flux &amp; charge</p></html>")).toBe("Gauss's law\nFlux & charge");
  });
});

describe("app side", () => {
  const base = (): WorkspaceState => structuredClone(INITIAL_STATE);
  it("topics without material, or with only scanned files, cannot be chosen (CA-2)", () => {
    const s = base();
    const course = s.courses[0]!;
    const [t1, t2, t3] = s.topics.filter((t) => t.courseId === course.id);
    s.materials = [
      { id: "a", courseId: course.id, kind: "note", title: "N", topicIds: [t1!.id], noteText: "Gauss", versions: [], currentVersion: 0, visibility: "hidden", allowDownload: true, sortOrder: 1, createdAt: "" },
      { id: "b", courseId: course.id, kind: "file", title: "Scan", topicIds: [t2!.id], versions: [{ version: 1, storagePath: "p", fileName: "s.pdf", mimeType: "application/pdf", size: 1, uploadedAt: "", scanned: true, pageCount: 1 }], currentVersion: 1, visibility: "hidden", allowDownload: true, sortOrder: 2, createdAt: "" },
    ];
    const ch = topicChoices(s, course.id);
    expect(ch.find((c) => c.id === t1!.id)).toMatchObject({ usable: true, items: 1 });
    expect(ch.find((c) => c.id === t2!.id)).toMatchObject({ usable: false, note: "no readable text (scanned)" });
    expect(ch.find((c) => c.id === t3!.id)).toMatchObject({ usable: false, note: "no material uploaded" });
  });
  it("COs default to those mapped to the chosen topics (CA-4)", () => {
    const s = base();
    const course = s.courses[0]!;
    const t = s.topics.find((x) => x.courseId === course.id)!;
    expect(defaultCoIds(s, course.id, [t.id])).toEqual(t.coIds);
  });
  it("generated items become draft questions, tagged and hidden from students", () => {
    const s = base();
    const course = s.courses[0]!;
    const cos = s.courseOutcomes.filter((c) => c.courseId === course.id);
    let n = 0;
    const qs = toDraftQuestions([{ ...good, co: cos[0]!.code, bl: 1, o: good.o as [string, string, string, string] } as never], {
      courseId: course.id,
      cos,
      topicIds: ["material-topic", s.topics[0]!.id],
      syllabusTopicIds: new Set([s.topics[0]!.id]),
      newId: () => `q${++n}`,
    });
    expect(qs[0]).toMatchObject({ id: "q1", status: "draft", createdBy: "ai", coId: cos[0]!.id, topicId: s.topics[0]!.id, marks: 1 });
  });
  it("live Bloom's mix and CO coverage of a set (CA-12)", () => {
    const q = (bl: number, coId: string) => ({ bloomLevel: bl, coId }) as QuestionItem;
    const mix = bloomMix([q(1, "a"), q(2, "a"), q(3, "b"), q(4, "b"), q(3, "b")]);
    expect(mix.lowPct).toBe(40);
    expect(mix.per).toEqual({ 1: 1, 2: 1, 3: 2, 4: 1 });
    expect(coCoverage([q(1, "a"), q(3, "b"), q(3, "b")], [{ id: "a", code: "CO1" }, { id: "b", code: "CO2" }] as never)).toEqual([
      { id: "a", code: "CO1", count: 1 },
      { id: "b", code: "CO2", count: 2 },
    ]);
  });
  it("page ids are shown as the material's title and page", () => {
    const s = base();
    const course = s.courses[0]!;
    s.materials = [{ id: "3fa2c9d1-0000-4000-8000-000000000000", courseId: course.id, kind: "file", title: "Z slides", topicIds: [], versions: [], currentVersion: 1, visibility: "hidden", allowDownload: true, sortOrder: 1, createdAt: "" }];
    const label = sourceLabeller(s, course.id);
    expect(label("m3fa2c-p4")).toBe("Z slides, p. 4");
    expect(label("m3fa2c")).toBe("Z slides");
    expect(label("other")).toBe("other");
  });
});

describe("lecture videos are read in parts", () => {
  const v = (id: string, seconds: number | null) => ({ materialId: `${id}0000-0000`, title: `Lecture ${id}`, url: `https://www.youtube.com/watch?v=${id}`, seconds });
  it("a 50-minute lecture becomes four parts of 15 minutes, after the text", () => {
    const { jobs, skipped } = planNotesJobs(true, [v("abcde", 3000)]);
    expect(jobs[0]).toEqual({ kind: "text" });
    expect(jobs.slice(1).map((j) => (j.kind === "video" ? [j.start, j.end] : null))).toEqual([
      [0, 900],
      [900, 1800],
      [1800, 2700],
      [2700, 3000],
    ]);
    expect(skipped).toEqual([]);
  });
  it("many hours of video use longer parts, never more than 7", () => {
    const { jobs } = planNotesJobs(false, [v("aaaaa", 3 * 3600), v("bbbbb", 2 * 3600)]);
    expect(jobs.length).toBeLessThanOrEqual(7);
    expect(jobs.every((j) => j.kind === "video" && (j.end ?? 0) - j.start <= 2580)).toBe(true);
  });
  it("a video of unknown length is read whole; a topic with only text needs one call", () => {
    expect(planNotesJobs(false, [v("ccccc", null)]).jobs).toEqual([
      { kind: "video", materialId: "ccccc0000-0000", title: "Lecture ccccc", url: "https://www.youtube.com/watch?v=ccccc", label: "mccccc", start: 0, end: null },
    ]);
    expect(planNotesJobs(true, []).jobs).toEqual([{ kind: "text" }]);
  });
  it("each part's prompt names its minutes and the line id", () => {
    const r = videoNotesRules("m3fa2c", "Lecture 5", 15, 30);
    expect(r).toContain("minutes 15 to 30");
    expect(r).toContain("[m3fa2c-t15]");
    expect(r).toContain("At most 320 words");
    expect(videoNotesRules("m3fa2c", "L", 45, null)).toContain("from minute 45 to the end");
  });
  it("reads a video's length from its YouTube page", () => {
    expect(youtubeSecondsFromHtml('..."lengthSeconds":"2763",...')).toBe(2763);
    expect(youtubeSecondsFromHtml('<meta itemprop="duration" content="PT46M3S">')).toBe(2763);
    expect(youtubeSecondsFromHtml("<html>consent page</html>")).toBeNull();
  });
  it("Gemini 429: waits as asked; a daily limit is not retried", () => {
    expect(geminiRetry('{"error":{"details":[{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"37s"}]}}')).toEqual({ daily: false, seconds: 37 });
    expect(geminiRetry('{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}').daily).toBe(true);
    expect(geminiRetry("{}").seconds).toBe(30);
  });
  it("progress is saved after every part and resumes", () => {
    expect(readProgress(progressKey("fp1", 2, 5), "fp1")).toEqual({ done: 2, total: 5 });
    expect(readProgress("fp1", "fp1")).toBeNull();
    expect(readProgress(progressKey("old", 2, 5), "fp1")).toBeNull();
    expect(progressKey("abcdef0123456789ab", 7, 8).length).toBeLessThanOrEqual(64);
  });
  it("video sources are shown with their minute", () => {
    const s = structuredClone(INITIAL_STATE);
    const course = s.courses[0]!;
    s.materials = [{ id: "3fa2c9d1-0000-4000-8000-000000000000", courseId: course.id, kind: "link", url: "https://youtu.be/dQw4w9WgXcQ", title: "Lecture 5", topicIds: [], versions: [], currentVersion: 0, visibility: "hidden", allowDownload: true, sortOrder: 1, createdAt: "" }];
    expect(sourceLabeller(s, course.id)("m3fa2c-t15")).toBe("Lecture 5, from 15 min");
    expect("[m3fa2c-t15] x".match(PAGE_ID)).toEqual(["[m3fa2c-t15]"]);
  });
});
