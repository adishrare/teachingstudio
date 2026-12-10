import { describe, expect, it } from "vitest";
import { attachFigureBoxes, cleanFigures, figureNote, slidesBlock, CLASSNOTE_RULES } from "../../supabase/functions/class-notes/index";
import { renderNote, specialHeading } from "../../src/lib/note-markdown";
import { dropRepeated, figureLines, mergeMarks, pageFigures, pptxRels, pptxSlidePictures, where, type RawMark } from "../../src/lib/slide-figures";
import { pageBreaks, type Block } from "../../src/lib/page-breaks";

describe("figures found on slides", () => {
  it("merges the strokes of a drawing, drops furniture and pulls in its labels and caption", () => {
    const marks: RawMark[] = [
      { kind: "drawing", box: [0, 0, 1, 1] }, // slide background
      { kind: "drawing", box: [0.1, 0.18, 0.9, 0.181] }, // a rule under the title
      // A circuit drawn as many strokes on the right half.
      { kind: "drawing", box: [0.55, 0.3, 0.7, 0.32] },
      { kind: "drawing", box: [0.69, 0.3, 0.71, 0.6] },
      { kind: "drawing", box: [0.55, 0.58, 0.9, 0.6] },
      { kind: "drawing", box: [0.88, 0.3, 0.9, 0.6] },
      // A photo on the left.
      { kind: "image", box: [0.05, 0.3, 0.4, 0.7] },
    ];
    const text = [
      { box: [0.1, 0.05, 0.6, 0.12] as [number, number, number, number], text: "RC low-pass filter" },
      { box: [0.6, 0.27, 0.64, 0.295] as [number, number, number, number], text: "R" },
      { box: [0.6, 0.62, 0.8, 0.65] as [number, number, number, number], text: "Fig. 2 The RC circuit" },
    ];
    const figs = pageFigures(marks, text);
    expect(figs).toHaveLength(2);
    expect(figs[0]!.kind).toBe("image");
    expect(figs[0]!.n).toBe(1);
    const circuit = figs[1]!;
    expect(circuit.kind).toBe("drawing");
    expect(circuit.words).toContain("R");
    expect(circuit.words).toContain("Fig. 2 The RC circuit");
    expect(circuit.box[3]).toBeLessThan(0.63); // the slide's own caption stays out of the crop
    expect(circuit.words).not.toContain("low-pass"); // the title is not a label of the figure
    expect(where(circuit.box)).toBe("right");
  });

  it("drops a text box with a coloured background and a lone band", () => {
    const marks: RawMark[] = [{ kind: "drawing", box: [0.1, 0.3, 0.5, 0.45] }];
    const text = [{ box: [0.11, 0.31, 0.49, 0.44] as [number, number, number, number], text: "Definition: a long boxed statement" }];
    expect(pageFigures(marks, text)).toHaveLength(0);
  });

  it("drops template decorations that repeat on many pages", () => {
    const logo: RawMark = { kind: "image", box: [0.85, 0.02, 0.98, 0.12] };
    const pages = [0, 1, 2, 3, 4].map((i) => (i === 2 ? [logo, { kind: "image" as const, box: [0.2, 0.3, 0.6, 0.7] as [number, number, number, number] }] : [logo]));
    const kept = dropRepeated(pages);
    expect(kept.every((p) => !p.includes(logo))).toBe(true);
    expect(kept[2]).toHaveLength(1);
  });

  it("merges touching marks repeatedly", () => {
    const m = mergeMarks([
      { kind: "drawing", box: [0, 0, 0.1, 0.1] },
      { kind: "drawing", box: [0.3, 0.3, 0.4, 0.4] },
      { kind: "drawing", box: [0.1, 0.1, 0.3, 0.3] },
    ]);
    expect(m).toHaveLength(1);
    expect(m[0]!.count).toBe(3);
  });

  it("describes figures for the AI", () => {
    expect(figureLines([{ n: 1, kind: "drawing", box: [0.5, 0.2, 0.9, 0.6], words: 'Vs "R1"' }])).toBe(`#1 drawing, right (16% of the page): "Vs 'R1'"`);
  });

  it("reads the pictures of a .pptx slide, through a group", () => {
    const rels = pptxRels(
      `<Relationships><Relationship Id="rId2" Type="x/image" Target="../media/image1.png"/><Relationship Id="rId3" Type="x/image" Target="../media/image2.emf"/><Relationship Id="rId9" Type="x/hyperlink" Target="https://x" TargetMode="External"/></Relationships>`
    );
    expect(rels).toEqual({ rId2: "ppt/media/image1.png", rId3: "ppt/media/image2.emf" });
    const xml = `<p:sld><p:cSld><p:spTree>
      <p:pic><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="1219200" y="685800"/><a:ext cx="6096000" cy="3429000"/></a:xfrm></p:spPr></p:pic>
      <p:grpSp><p:grpSpPr><a:xfrm><a:off x="6096000" y="3429000"/><a:ext cx="3048000" cy="1714500"/><a:chOff x="0" y="0"/><a:chExt cx="6096000" cy="3429000"/></a:xfrm></p:grpSpPr>
        <p:pic><p:blipFill><a:blip r:embed="rId2"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="6096000" cy="3429000"/></a:xfrm></p:spPr></p:pic>
      </p:grpSp>
      <p:pic><p:blipFill><a:blip r:embed="rId3"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100" cy="100"/></a:xfrm></p:spPr></p:pic>
    </p:spTree></p:cSld></p:sld>`;
    const pics = pptxSlidePictures(xml, rels, 12192000, 6858000);
    expect(pics).toHaveLength(2); // the .emf picture cannot be shown in a browser
    expect(pics[0]!.box).toEqual([0.1, 0.1, 0.6, 0.6]);
    expect(pics[1]!.box.map((v) => +v.toFixed(3))).toEqual([0.5, 0.5, 0.75, 0.75]);
  });
});

describe("the note function and slide figures", () => {
  const id = "3fa2c9d1-5555-4555-8555-555555555555";
  it("accepts only sane figure lists", () => {
    const f = cleanFigures({
      "m3fa2c-p2": [{ n: 1, box: [0.5, 0.2, 0.9, 0.6], kind: "drawing", words: "Vs R" }, { n: 2, box: [0.9, 0.2, 0.5, 0.6] }],
      "../etc": [{ n: 1, box: [0, 0, 1, 1] }],
      "m3fa2c-p3": "nope",
    });
    expect(Object.keys(f)).toEqual(["m3fa2c-p2"]);
    expect(f["m3fa2c-p2"]).toHaveLength(1);
    expect(cleanFigures(null)).toEqual({});
  });
  it("lists each page's figures beside its text, even for a page without text", () => {
    const figures = cleanFigures({ "m3fa2c-p2": [{ n: 1, box: [0.5, 0.2, 0.9, 0.6], kind: "drawing", words: "Vs R" }] });
    const s = slidesBlock([{ id, title: "RC circuits", pages: ["Intro", ""] }], 60000, figures);
    expect(s).toContain('[m3fa2c-p2]  || FIGURES: #1 drawing, right (16% of the page): "Vs R"');
    expect(figureNote(undefined)).toBe("");
    expect(CLASSNOTE_RULES).toContain('"figure": 2');
  });
  it("writes each figure's box into the note and drops numbers that do not exist", () => {
    const figures = cleanFigures({ "m3fa2c-p2": [{ n: 1, box: [0.5, 0.2, 0.9, 0.6], kind: "drawing", words: "" }] });
    const md = '# T\n\n```slide\n{"page": "m3fa2c-p2", "figure": 1, "caption": "The RC circuit"}\n```\n\n```slide\n{"page": "m3fa2c-p2", "figure": 3}\n```\n\n```slide\n{"page": "m3fa2c-p4"}\n```\n';
    const r = attachFigureBoxes(md, figures);
    expect(r.cropped).toBe(1);
    expect(r.md).toContain('{"page":"m3fa2c-p2","figure":1,"caption":"The RC circuit","box":[0.5,0.2,0.9,0.6]}');
    expect(r.md).toContain('{"page":"m3fa2c-p2"}');
    expect(r.md).toContain('{"page": "m3fa2c-p4"}');
    expect(r.warnings).toHaveLength(1);
  });
});

describe("book layout of a note", () => {
  const md = `# The RC circuit
*8 Dec 2026 · EC501*

## After this lecture you should be able to
- Derive the time constant.

## Charging a capacitor {src: m3fa2c-p2; 12:34}
Text.

$$
v(t) = V(1 - e^{-t/RC})
$$

\`\`\`slide
{"page": "m3fa2c-p2", "box": [0.5, 0.2, 0.9, 0.6], "caption": "The RC circuit"}
\`\`\`

### Time constant
$$
\\tau = RC \\tag{*}
$$

## Discharging
$$
v(t) = V e^{-t/RC}
$$

\`\`\`plot
{"title": "Discharge", "x": {"min": 0, "max": 5}, "curves": [{"expr": "exp(-x)"}]}
\`\`\`

\`\`\`figure
{"description": "the capacitor's field"}
\`\`\`

## Summary
- Done.

## Practice questions
1. Find tau. **[CO1 · BL3]**`;
  const parts = renderNote(md);
  const html = parts.filter((p) => p.kind === "html").map((p) => (p as { html: string }).html).join("");

  it("numbers sections, subsections and equations, but not outcomes, summary or practice", () => {
    expect(html).toContain('<h2 class="note-h-special note-h-outcomes">After this lecture you should be able to</h2>');
    expect(html).toMatch(/<h2 class="note-h2"><span class="note-secno">1<\/span> Charging a capacitor/);
    expect(html).toContain('<h3 class="note-h3"><span class="note-secno">1.1</span> Time constant</h3>');
    expect(html).toContain('<span class="note-eqno">(1.1)</span>');
    expect(html).toContain('<span class="note-eqno">(2.1)</span>');
    expect(html).not.toContain("(1.2)</span>"); // the tagged equation keeps its own label
    expect(html).toContain('<h2 class="note-h-special note-h-summary">Summary</h2>');
    expect(html).toContain('<h2 class="note-h-special note-h-practice">Practice questions</h2>');
    expect(html).toContain("<h1>The RC circuit</h1>");
  });
  it("numbers figures within their section; a placeholder gets no number", () => {
    const figs = parts.filter((p) => p.kind !== "html") as { kind: string; label: string }[];
    expect(figs.map((f) => [f.kind, f.label])).toEqual([
      ["slide", "1.1"],
      ["plot", "2.1"],
      ["figure", ""],
    ]);
  });
  it("renders the same numbers every time", () => {
    expect(renderNote(md).map((p) => ("label" in p ? p.label : ""))).toEqual(parts.map((p) => ("label" in p ? p.label : "")));
  });
  it("recognises the unnumbered parts", () => {
    expect(specialHeading("Learning outcomes")).toBe("outcomes");
    expect(specialHeading("Key points")).toBe("summary");
    expect(specialHeading("Exercises")).toBe("practice");
    expect(specialHeading("Fourier series")).toBe("");
  });
});

describe("page breaks of the PDF", () => {
  const P = 1000;
  const b = (top: number, bottom: number, keep = false, heading = false): Block => ({ top, bottom, keep, heading });
  const noFallback = (limit: number) => limit;

  it("ends a page at the last block that fits", () => {
    const blocks = [b(0, 400), b(420, 800), b(820, 1200), b(1220, 1500)];
    expect(pageBreaks(1500, P, blocks, noFallback)).toEqual([801]);
  });
  it("never cuts through a figure", () => {
    const blocks = [b(0, 700), b(720, 1300, true), b(1320, 1500)];
    expect(pageBreaks(1500, P, blocks, noFallback)).toEqual([701]);
  });
  it("does not leave a heading alone at the foot of a page", () => {
    const blocks = [b(0, 850), b(870, 920, true, true), b(930, 1300), b(1320, 1500)];
    expect(pageBreaks(1500, P, blocks, noFallback)).toEqual([851]);
  });
  it("splits a long paragraph between lines rather than leave half a page empty", () => {
    const blocks = [b(0, 300), b(320, 1600)];
    expect(pageBreaks(1600, P, blocks, (limit) => limit - 7)).toEqual([993]);
  });
});
