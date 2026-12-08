import { describe, expect, it } from "vitest";
import {
  CLASS_NOTE_MARK,
  classNoteBody,
  classNoteMaterial,
  isClassNoteText,
  noteTitle,
  replaceTerm,
  resolvePageId,
  splitBySegment,
  textToTranscript,
  transcriptState,
  transcriptToText,
  type ClassNote,
  type LectureRecording,
  type LectureSegment,
} from "../../src/lib/class-notes";
import { toInt16, uploadPlan } from "../../src/lib/lecture-audio";
import { compile, parsePlot, sample, yRange } from "../../src/lib/plot-expr";
import { renderNote, sourceChips } from "../../src/lib/note-markdown";
import type { MaterialItem } from "../../src/lib/store";

const seg = (idx: number, offsetS: number, transcript: LectureSegment["transcript"], storagePath: string | null = `c/r/${idx}.webm`): LectureSegment => ({
  idx,
  storagePath,
  mime: "audio/webm",
  bytes: 1,
  offsetS,
  durationS: 600,
  transcript,
  edited: false,
});

describe("transcript editing (SM-23)", () => {
  const segs = [
    { s: 0, e: 4, t: "Today the four year transform." },
    { s: 4, e: 9, t: "garbled", u: 1 as const },
    { s: 605, e: 610, t: "Part two." },
  ];
  it("round-trips through the editable text", () => {
    const text = transcriptToText(segs);
    expect(text).toBe("[0:00] Today the four year transform.\n[0:04 ?] garbled\n[10:05] Part two.");
    expect(textToTranscript(text, segs)).toEqual([
      { s: 0, e: 4, t: "Today the four year transform." },
      { s: 4, e: 605, t: "garbled", u: 1 },
      { s: 605, e: 610, t: "Part two." },
    ]);
  });
  it("joins a line without a time to the line before, and drops emptied lines", () => {
    const r = textToTranscript("[0:00] Today the\nFourier transform.\n[0:04 ?]\n[10:05] Part two.", segs);
    expect(r.map((g) => g.t)).toEqual(["Today the Fourier transform.", "Part two."]);
  });
  it("replaces a mis-heard term everywhere, whole words only", () => {
    const r = replaceTerm(segs, "four year", "Fourier");
    expect(r.count).toBe(1);
    expect(r.segs[0]!.t).toBe("Today the Fourier transform.");
    expect(replaceTerm([{ s: 0, e: 1, t: "fourteen" }], "four", "x").count).toBe(0);
  });
  it("splits an edited transcript back into its 10-minute parts by time", () => {
    const parts = splitBySegment(segs, [seg(0, 0, null), seg(1, 600, null)]);
    expect(parts.get(0)!.map((g) => g.s)).toEqual([0, 4]);
    expect(parts.get(1)!.map((g) => g.s)).toEqual([605]);
  });
  it("knows whether a recording is transcribed", () => {
    const rec = { segments: [seg(0, 0, [segs[0]!]), seg(1, 600, null)] } as LectureRecording;
    expect(transcriptState(rec)).toBe("partial");
    expect(transcriptState({ segments: [seg(0, 0, null, null)] } as LectureRecording)).toBe("none");
  });
});

describe("publishing a note as study material (SM-31)", () => {
  const note = { id: "n1", courseId: "c1", topicIds: ["t1"], status: "draft" } as ClassNote;
  it("stores the note as a marked note item on the lecture's topics", () => {
    const item = classNoteMaterial(note, "# The Z-transform\n\nBody", 7, true);
    expect(item).toMatchObject({ courseId: "c1", kind: "note", title: "Class note: The Z-transform", topicIds: ["t1"], visibility: "visible", sortOrder: 7 });
    expect(isClassNoteText(item.noteText)).toBe(true);
    expect(classNoteBody(item.noteText!)).toBe("# The Z-transform\n\nBody");
    const again = classNoteMaterial(note, "# New title", 9, false, item);
    expect(again.id).toBe(item.id);
    expect(again.sortOrder).toBe(7);
    expect(again.visibility).toBe("hidden");
    expect(isClassNoteText("ordinary note")).toBe(false);
    expect(noteTitle("no heading", "Lecture")).toBe("Lecture");
  });
  it("finds the material and page a figure points to", () => {
    const m = { id: "3fa2c9d1-0000-4000-8000-000000000000" } as MaterialItem;
    expect(resolvePageId("m3fa2c-p4", [m])).toEqual({ item: m, page: 4 });
    expect(resolvePageId("m3fa2c", [m])).toEqual({ item: m, page: 1 });
    expect(resolvePageId("m99999-p1", [m])).toBeNull();
  });
});

describe("uploaded recordings", () => {
  it("keeps files up to 24 MB as they are and splits larger ones into 10-minute parts", () => {
    expect(uploadPlan(20 * 1024 * 1024, 3600)).toEqual({ convert: false, parts: 1 });
    expect(uploadPlan(80 * 1024 * 1024, 3600)).toEqual({ convert: true, parts: 6 });
  });
  it("converts samples to 16-bit PCM with clipping", () => {
    expect(Array.from(toInt16(new Float32Array([0, 1, -1, 2])))).toEqual([0, 32767, -32768, 32767]);
  });
});

describe("plots from a note", () => {
  it("evaluates engineering functions safely, with implicit multiplication", () => {
    expect(compile("2x+1")(3)).toBe(7);
    expect(compile("2 pi x")(1)).toBeCloseTo(2 * Math.PI);
    expect(compile("exp(-abs(x))")(-1)).toBeCloseTo(Math.exp(-1));
    expect(compile("u(x) - u(x-1)")(0.5)).toBe(1);
    expect(compile("sinc(x)")(0)).toBe(1);
    expect(compile("-x^2")(3)).toBe(-9);
    expect(compile("x^-1")(4)).toBe(0.25);
    expect(compile("3(x+1)")(1)).toBe(6);
    expect(() => compile("alert(1)")).toThrow(/Unknown name/);
    expect(() => compile("x;y")).toThrow();
  });
  it("reads a plot block and reports problems instead of failing", () => {
    const ok = parsePlot('{"title":"Decay","x":{"label":"t","min":0,"max":5},"curves":[{"expr":"exp(-x)","label":"e^-t"}]}');
    expect("spec" in ok && ok.spec.curves[0]!.label).toBe("e^-t");
    expect(parsePlot('{"x":{"min":5,"max":1},"curves":[{"expr":"x"}]}')).toEqual({ error: "The plot needs an x range (min below max)." });
    expect("error" in parsePlot('{"x":{"min":0,"max":1},"curves":[{"expr":"foo(x)"}]}')).toBe(true);
  });
  it("keeps an asymptote from flattening the useful part of the curve", () => {
    const [lo, hi] = yRange(sample([compile("1/x")], -2, 2, 401));
    expect(hi).toBeLessThan(400);
    expect(lo).toBeGreaterThan(-400);
  });
});

describe("rendering a note", () => {
  const md = `${CLASS_NOTE_MARK}
# The Z-transform
*8 Dec 2026 · EC501*

## Definition {src: m3fa2c-p2; 12:34}
The transform is $X(z)=\\sum x(n)z^{-n}$.

$$
X(z) = \\frac{1}{1-az^{-1}}
$$

> [!emphasis]
> The ROC never contains a pole.

> [!unclear 14:05]
> A word was lost here.

\`\`\`plot
{"x":{"min":0,"max":1},"curves":[{"expr":"x"}]}
\`\`\`

\`\`\`mermaid
flowchart LR
  A --> B
\`\`\`

See [the policy](javascript:alert(1)).`;

  it("splits text and figures, and draws equations, callouts and source chips", () => {
    const parts = renderNote(md);
    expect(parts.map((p) => p.kind)).toEqual(["html", "plot", "mermaid", "html"]);
    const html = parts.filter((p) => p.kind === "html").map((p) => (p as { html: string }).html).join("");
    expect(html).toContain('<h1>The Z-transform</h1>');
    expect(html).toContain('class="katex"');
    expect(html).toContain('class="katex-display"');
    expect(html).toContain('<aside class="note-callout note-callout-emphasis"><p class="note-callout-title">The teacher emphasised</p>');
    expect(html).toContain('data-time="845"');
    expect(html).toContain('data-time="754"');
    expect(html).toContain('data-page="m3fa2c-p2"');
    expect(html).not.toContain("javascript:");
  });
  it("turns a source tag into chips", () => {
    expect(sourceChips("board; 1:02:03")).toContain('data-time="3723"');
    expect(sourceChips("nothing useful")).toBe("");
  });
});
