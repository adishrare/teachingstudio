import { describe, expect, it } from "vitest";
import { listSlideFigures, removeSlideFigure, setSlideCaption, setSlideFigure } from "../../src/lib/note-figures";

const NOTE = `# Title

## One

Text before.

\`\`\`slide
{"page": "m1-p4", "figure": 2, "caption": "RC filter", "box": [0.1, 0.2, 0.5, 0.6]}
\`\`\`

Middle text.

\`\`\`plot
{"title": "x"}
\`\`\`

\`\`\`slide
{"page": "m1-p7", "caption": "Whole page"}
\`\`\`

End.
`;

describe("note figures", () => {
  it("lists the slide figures in order and ignores other blocks", () => {
    const f = listSlideFigures(NOTE);
    expect(f.map((x) => [x.index, x.page, x.figure, x.caption])).toEqual([
      [0, "m1-p4", 2, "RC filter"],
      [1, "m1-p7", undefined, "Whole page"],
    ]);
    expect(f[0]!.box).toEqual([0.1, 0.2, 0.5, 0.6]);
  });

  it("changes the figure, or shows the whole page, leaving the rest alone", () => {
    const a = setSlideFigure(NOTE, 0, { n: 1, box: [0, 0, 0.4, 0.4] });
    expect(listSlideFigures(a)[0]).toMatchObject({ figure: 1, box: [0, 0, 0.4, 0.4], caption: "RC filter" });
    const b = setSlideFigure(NOTE, 0, null);
    expect(listSlideFigures(b)[0]).toMatchObject({ page: "m1-p4", figure: undefined, box: undefined });
    expect(b).toContain("Middle text.");
    expect(b).toContain("```plot");
  });

  it("rewords a caption and removes a figure", () => {
    expect(listSlideFigures(setSlideCaption(NOTE, 1, "  A   new\ncaption "))[1]!.caption).toBe("A new caption");
    const r = removeSlideFigure(NOTE, 0);
    expect(listSlideFigures(r).map((x) => x.page)).toEqual(["m1-p7"]);
    expect(r).not.toMatch(/\n{3,}/);
    expect(r).toContain("Text before.");
  });

  it("leaves a block it cannot read as it was", () => {
    const bad = "```slide\n{not json\n```\n";
    expect(listSlideFigures(bad)).toEqual([]);
    expect(setSlideCaption(bad, 0, "x")).toBe(bad);
  });
});
