import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import type { MaterialItem, WorkspaceState } from "../../src/lib/store";
import {
  UNSORTED,
  copyMaterials,
  detectFamily,
  isVisibleNow,
  itemsForTopic,
  readPptxSlides,
  safeUrl,
  searchMaterials,
  storagePathFor,
  topicTree,
  viewsOf,
} from "../../src/lib/materials";

const item = (p: Partial<MaterialItem>): MaterialItem => ({
  id: "m",
  courseId: "c1",
  kind: "file",
  title: "T",
  topicIds: [],
  versions: [],
  currentVersion: 0,
  visibility: "hidden",
  allowDownload: true,
  sortOrder: 0,
  createdAt: "2026-07-01T00:00:00Z",
  ...p,
});

function ws(): WorkspaceState {
  return {
    ...EMPTY_WORKSPACE,
    courses: [
      { id: "c1", semesterId: "s", name: "DSP", code: "EC501", semesterNumber: 5, yearOfStudy: 3, courseType: "theory", weeklySchedule: [] },
      { id: "c0", semesterId: "s0", name: "DSP", code: "EC 501", semesterNumber: 5, yearOfStudy: 3, courseType: "theory", weeklySchedule: [] },
    ],
    students: [
      { id: "s1", courseId: "c1", name: "A", instituteRollNo: "1", universityRollNo: "1", email: "a@x" },
      { id: "s2", courseId: "c1", name: "B", instituteRollNo: "2", universityRollNo: "2", email: "b@x" },
    ],
    topics: [
      { id: "t2", courseId: "c1", moduleName: "Module 1", title: "ROC", lectureHours: 2, sortOrder: 2, coIds: [], actualDate: "2026-07-22" },
      { id: "t1", courseId: "c1", moduleName: "Module 1", title: "Z-transform", lectureHours: 2, sortOrder: 1, coIds: [] },
      { id: "t3", courseId: "c1", moduleName: "Module 2", title: "FIR design", lectureHours: 3, sortOrder: 3, coIds: [] },
      { id: "o1", courseId: "c0", moduleName: "Module 1", title: "z-transform ", lectureHours: 2, sortOrder: 1, coIds: [] },
    ],
    materialTopics: [{ id: "x1", courseId: "c1", title: "Tutorials", sortOrder: 1 }, { id: "ox", courseId: "c0", title: "Previous papers", sortOrder: 1 }],
  };
}

describe("3.19 Study Materials", () => {
  it("SM-1: module → topic tree from the syllabus in order, then extra topics", () => {
    const tree = topicTree(ws(), "c1");
    expect(tree.map((g) => g.module)).toEqual(["Module 1", "Module 2", "More"]);
    expect(tree[0]!.topics.map((t) => t.title)).toEqual(["Z-transform", "ROC"]);
    expect(tree[0]!.topics[1]!.taughtOn).toBe("2026-07-22");
    expect(tree[2]!.topics[0]).toMatchObject({ title: "Tutorials", extra: true });
  });

  it("SM-2: items with no (live) topic are Unsorted; an item can sit under several topics", () => {
    const s = { ...ws(), materials: [item({ id: "a", topicIds: ["t1", "x1"] }), item({ id: "b", topicIds: [] }), item({ id: "c", topicIds: ["deleted-topic"] })] };
    expect(itemsForTopic(s, "c1", "t1").map((m) => m.id)).toEqual(["a"]);
    expect(itemsForTopic(s, "c1", "x1").map((m) => m.id)).toEqual(["a"]);
    expect(itemsForTopic(s, "c1", UNSORTED).map((m) => m.id)).toEqual(["b", "c"]);
  });

  it("SM-10: hidden, visible and scheduled", () => {
    const now = new Date("2026-08-01T10:00:00");
    expect(isVisibleNow({ visibility: "hidden" }, now)).toBe(false);
    expect(isVisibleNow({ visibility: "visible" }, now)).toBe(true);
    expect(isVisibleNow({ visibility: "scheduled", visibleFrom: "2026-08-01T09:59" }, now)).toBe(true);
    expect(isVisibleNow({ visibility: "scheduled", visibleFrom: "2026-08-01T10:01" }, now)).toBe(false);
    expect(isVisibleNow({ visibility: "scheduled" }, now)).toBe(false);
  });

  it("SM-16: search finds every word across title, note and extracted text, with a snippet", () => {
    const s: WorkspaceState = {
      ...ws(),
      materials: [
        item({ id: "a", title: "Lecture 3 slides", currentVersion: 1 }),
        item({ id: "b", kind: "note", title: "Summary", noteText: "The ROC never contains poles." }),
        item({ id: "c", title: "Old", currentVersion: 1 }),
      ],
      materialTexts: [
        { materialId: "a", version: 1, pages: ["Intro", "The region of convergence (ROC) of a causal sequence is outside a circle."] },
        { materialId: "c", version: 0, pages: ["ROC causal in an old version"] },
      ],
    };
    const hits = searchMaterials(s, "c1", "roc causal");
    expect(hits.map((h) => h.item.id)).toEqual(["a"]);
    expect(hits[0]!.where).toBe("Page 2");
    expect(hits[0]!.snippet).toMatch(/\(ROC\) of a causal/);
    expect(searchMaterials(s, "c1", "poles").map((h) => h.item.id)).toEqual(["b"]);
    expect(searchMaterials(s, "c1", " ")).toEqual([]);
  });

  it("SM-14: who opened an item", () => {
    const s = { ...ws(), materialViews: [{ materialId: "a", studentId: "s2", firstOpenedAt: "", lastOpenedAt: "", openCount: 1 }] };
    const v = viewsOf(s, item({ id: "a" }));
    expect(v.opened.map((x) => x.id)).toEqual(["s2"]);
    expect(v.notOpened.map((x) => x.id)).toEqual(["s1"]);
  });

  it("SM-17: copying matches topics by title, creates missing extra topics, hides copies and lists file copies", () => {
    let n = 0;
    const s: WorkspaceState = {
      ...ws(),
      materials: [
        item({
          id: "old1",
          courseId: "c0",
          topicIds: ["o1", "ox"],
          visibility: "visible",
          currentVersion: 2,
          versions: [
            { version: 1, storagePath: "c0/old1/v1-a.pdf", fileName: "a.pdf", mimeType: "application/pdf", size: 1, uploadedAt: "", scanned: false, pageCount: 1 },
            { version: 2, storagePath: "c0/old1/v2-a.pdf", fileName: "a.pdf", mimeType: "application/pdf", size: 1, uploadedAt: "", scanned: false, pageCount: 1 },
          ],
        }),
        item({ id: "old2", courseId: "c0", kind: "link", url: "https://nptel.ac.in", title: "NPTEL" }),
      ],
      materialTexts: [{ materialId: "old1", version: 2, pages: ["text v2"] }],
    };
    const { state, files } = copyMaterials(s, "c0", "c1", ["old1"], () => `new${++n}`, "2026-12-08T00:00:00Z");
    const copied = state.materials.find((m) => m.courseId === "c1")!;
    const newTopic = state.materialTopics.find((t) => t.courseId === "c1" && t.title === "Previous papers")!;
    expect(newTopic).toBeTruthy();
    expect(copied.topicIds).toEqual(["t1", newTopic.id]);
    expect(copied.visibility).toBe("hidden");
    expect(copied.versions).toHaveLength(1);
    expect(copied.versions[0]!.storagePath).toBe(`c1/${copied.id}/v1-a.pdf`);
    expect(files).toEqual([{ from: "c0/old1/v2-a.pdf", to: `c1/${copied.id}/v1-a.pdf` }]);
    expect(state.materialTexts.find((t) => t.materialId === copied.id)).toEqual({ materialId: copied.id, version: 1, pages: ["text v2"] });
    expect(state.materials.filter((m) => m.courseId === "c1")).toHaveLength(1);
  });

  it("storage paths keep the course and item first and make names safe", () => {
    expect(storagePathFor("c1", "m1", 3, "Lecture 1 (Z-transform)/ROC?.pdf")).toBe("c1/m1/v3-Lecture_1_Z-transform_ROC_.pdf");
    expect(storagePathFor("c1", "m1", 1, "../../etc/passwd")).toBe("c1/m1/v1-.._.._etc_passwd");
  });

  it("only http(s) links are accepted", () => {
    expect(safeUrl("https://nptel.ac.in/courses/117")).toBe("https://nptel.ac.in/courses/117");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("data:text/html,x")).toBeNull();
    expect(safeUrl("not a url")).toBeNull();
  });

  it("reads .pptx slide text in slide order", async () => {
    const buf = fs.readFileSync(path.resolve(__dirname, "../fixtures/slides.pptx"));
    const slides = await readPptxSlides(new Blob([buf]));
    expect(slides).toEqual(["Z-transform\nDefinition", "Region of convergence\n|z| > r & causal", "Slide ten"]);
  });

  it("recognises files by their bytes, not their names", async () => {
    const f = (bytes: number[], name: string, type = "") => new File([new Uint8Array(bytes)], name, { type });
    expect(await detectFamily(f([0x25, 0x50, 0x44, 0x46, 0x2d], "a.pdf"))).toBe("pdf");
    expect(await detectFamily(f([0x25, 0x50, 0x44, 0x46, 0x2d], "a.png"))).toBe("pdf");
    expect(await detectFamily(f([0x50, 0x4b, 0x03, 0x04], "deck.pptx"))).toBe("slides");
    expect(await detectFamily(f([0x50, 0x4b, 0x03, 0x04], "talk.key"))).toBe("keynote");
    expect(await detectFamily(f([0x89, 0x50, 0x4e, 0x47], "x.png"))).toBe("image");
    expect(await detectFamily(f([0x4d, 0x5a, 0x90, 0x00], "setup.pdf"))).toBeNull();
    expect(await detectFamily(f([0x50, 0x4b, 0x03, 0x04], "archive.zip"))).toBeNull();
  });
});

import { youtubeId, youtubeThumbnail } from "../../src/lib/materials";

describe("YouTube links", () => {
  it("finds the video id in every common link form", () => {
    const id = "dQw4w9WgXcQ";
    for (const u of [
      `https://www.youtube.com/watch?v=${id}`,
      `https://youtube.com/watch?v=${id}&t=42s&list=PL123`,
      `https://m.youtube.com/watch?v=${id}`,
      `https://youtu.be/${id}`,
      `https://youtu.be/${id}?si=abc`,
      `https://www.youtube.com/shorts/${id}`,
      `https://www.youtube.com/embed/${id}`,
      `https://www.youtube.com/live/${id}?feature=share`,
      `https://www.youtube-nocookie.com/embed/${id}`,
    ])
      expect(youtubeId(u), u).toBe(id);
  });

  it("ignores other sites, playlists, channels and malformed ids", () => {
    for (const u of [
      "https://nptel.ac.in/courses/117",
      "https://www.youtube.com/playlist?list=PL123",
      "https://www.youtube.com/@nptelhrd",
      "https://www.youtube.com/watch?v=short",
      "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
      "javascript:alert(1)",
      "not a url",
      undefined,
    ])
      expect(youtubeId(u as string), String(u)).toBeNull();
  });

  it("thumbnail address", () => {
    expect(youtubeThumbnail("dQw4w9WgXcQ")).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  });
});
