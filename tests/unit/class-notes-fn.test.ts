import { describe, expect, it } from "vitest";
import {
  checkNote,
  CLASSNOTE_RULES,
  courseBlock,
  editSummary,
  fmtTime,
  materialLabel,
  noteTaskBlock,
  removeNames,
  slidesBlock,
  styleBlock,
  toLectureSegments,
  isUnsure,
  keyTerms,
  elevenKeyTerms,
  elevenLanguage,
  elevenToSegments,
  paidModel,
  paidProvider,
  paidLanguage,
  paidToSegments,
  transcriptBlock,
  whisperPrompt,
  WHISPER_MODEL,
} from "../../supabase/functions/class-notes/index";

describe("transcription (Groq Whisper)", () => {
  it("uses the largest Whisper model", () => {
    expect(WHISPER_MODEL).toBe("whisper-large-v3");
  });

  it("steers Whisper with the course vocabulary, within its prompt limit", () => {
    const p = whisperPrompt("Digital Signal Processing", ["Z-transform and region of convergence", "Inverse Z-transform"], ["Analyse LTI systems"]);
    expect(p).toMatch(/^Engineering lecture\. Digital Signal Processing\. Z-transform and region of convergence\./);
    expect(whisperPrompt("x", Array(100).fill("a very long topic title about something technical")).length).toBeLessThanOrEqual(720);
  });

  it("moves Whisper's segments to lecture time and marks unclear ones", () => {
    const segs = toLectureSegments(
      [
        { start: 0, end: 4.2, text: " Today we start the Z-transform. ", avg_logprob: -0.2, no_speech_prob: 0.01 },
        { start: 4.2, end: 6, text: " (mumbling) ", avg_logprob: -1.6, no_speech_prob: 0.2 },
        { start: 6, end: 7, text: "   " },
      ],
      600
    );
    expect(segs).toEqual([
      { s: 600, e: 604.2, t: "Today we start the Z-transform." },
      { s: 604.2, e: 606, t: "(mumbling)", u: 1 },
    ]);
  });

  it("marks a passage unclear only by Whisper's own rule, not for every low-confidence word", () => {
    // Clear Indian-English speech often has a high no_speech_prob with good words: not unclear.
    expect(isUnsure({ avg_logprob: -0.4, no_speech_prob: 0.8 })).toBe(false);
    // Correct technical words often sit between -1.0 and -1.4: not unclear.
    expect(isUnsure({ avg_logprob: -1.2, no_speech_prob: 0.1 })).toBe(false);
    // Probably not speech: both signals together.
    expect(isUnsure({ avg_logprob: -1.1, no_speech_prob: 0.7 })).toBe(true);
    // Very improbable words, or Whisper looping.
    expect(isUnsure({ avg_logprob: -1.6, no_speech_prob: 0.0 })).toBe(true);
    expect(isUnsure({ avg_logprob: -0.2, compression_ratio: 2.8 })).toBe(true);
  });

  it("paid transcription: key terms, language and segments in lecture time", () => {
    const terms = keyTerms("Digital Signal Processing", ["Z-transform", "Z-transform", "x".repeat(100)], ["Analyse LTI systems"]);
    expect(terms).toEqual(["Digital Signal Processing", "Z-transform", "x".repeat(64), "Analyse LTI systems"]);
    expect(keyTerms("c", Array.from({ length: 80 }, (_, i) => `t${i}`))).toHaveLength(50);
    // The paid service refuses a term with a comma or semicolon: such titles become separate terms.
    const split = keyTerms("Analog Circuit", ["Analog, discrete and digital signals.", "Diode: clipping; clamping"]);
    expect(split).toEqual(["Analog Circuit", "Analog", "discrete and digital signals", "Diode: clipping", "clamping"]);
    expect(split.some((t) => /[,;]/.test(t))).toBe(false);
    expect(paidLanguage("en")).toEqual({ language_code: "en-IN", mode: "transcribe" });
    expect(paidLanguage("bn")).toEqual({ language_code: "bn-IN", mode: "codemix" });
    expect(paidLanguage("auto")).toEqual({ language_code: "unknown", mode: "transcribe" });
    expect(
      paidToSegments({ segments: [{ text: " The ROC is outside the pole. ", start: 0.5, end: 4 }, { text: "", start: 4, end: 5 }, { text: "Next.", start: null, end: null }] }, 600, 27.5)
    ).toEqual([
      { s: 600.5, e: 604, t: "The ROC is outside the pole." },
      { s: 600, e: 627.5, t: "Next." },
    ]);
    // No segments: the whole piece as one passage
    expect(paidToSegments({ transcript: "Good morning." }, 30, 20)).toEqual([{ s: 30, e: 50, t: "Good morning." }]);
    expect(paidToSegments({}, 0, 10)).toEqual([]);
  });

  it("formats lecture times", () => {
    expect(fmtTime(75)).toBe("1:15");
    expect(fmtTime(3725)).toBe("1:02:05");
  });
});

describe("student names never reach the AI (AI-3, SM-32)", () => {
  const roster = ["Ishita Roy", "Arnab Das", "Ray Sen"];
  it("removes full names and capitalised first or last names", () => {
    const r = removeNames("Ishita Roy, what is the ROC? Arnab, you answer. Thank you, Das.", roster);
    expect(r.text).toBe("[student], what is the ROC? [student], you answer. Thank you, [student].");
    expect(r.removed).toBe(3);
  });
  it("keeps ordinary words that happen to be names", () => {
    expect(removeNames("In ray optics the ray bends.", roster).text).toBe("In ray optics the ray bends.");
    expect(removeNames("Ray Sen, sit down.", roster).text).toBe("[student], sit down.");
  });
});

describe("what the model reads", () => {
  it("sends the transcript as ~30 s paragraphs with times; unclear speech on its own line", () => {
    const t = transcriptBlock([
      { s: 0, e: 10, t: "Good morning." },
      { s: 10, e: 25, t: "Today, the Z-transform." },
      { s: 25, e: 40, t: "It is a power series." },
      { s: 40, e: 45, t: "garbled", u: 1 },
      { s: 45, e: 50, t: "So, the ROC." },
    ]);
    expect(t).toBe("[0:00] Good morning. Today, the Z-transform. It is a power series.\n[0:40 ?] garbled\n[0:45] So, the ROC.");
  });

  it("labels every slide page with the same ids the question generator uses", () => {
    const id = "3fa2c9d1-0000-4000-8000-000000000000";
    expect(materialLabel(id)).toBe("m3fa2c");
    const s = slidesBlock([{ id, title: "Z-transform slides", pages: ["Definition\nX(z) = sum x(n) z^-n", "Slide 2 of 2", "ROC"] }]);
    expect(s).toContain("# m3fa2c: Z-transform slides (3 pages)");
    expect(s).toContain("[m3fa2c-p1] Definition / X(z) = sum x(n) z^-n");
    expect(s).not.toContain("m3fa2c-p2");
    expect(s).toContain("[m3fa2c-p3] ROC");
  });

  it("puts fixed parts first so the provider can cache them (Appendix B.8)", () => {
    expect(CLASSNOTE_RULES).toMatch(/FAITHFULNESS/);
    expect(CLASSNOTE_RULES).toMatch(/```plot/);
    expect(CLASSNOTE_RULES).toMatch(/```mermaid/);
    expect(CLASSNOTE_RULES).toMatch(/\[!ai\]/);
    expect(styleBlock("I start with intuition.", { language: "en", derivations: true })).toMatch(/^TEACHING STYLE CARD\nI start with intuition\.\nPREFERENCES: full derivations: yes; note language: English$/);
    expect(courseBlock("EC501", "DSP", [{ code: "CO2", statement: "Apply the Z-transform", bloom: 3 }])).toBe("COURSE EC501: DSP\nCOs:\nCO2 (BL3): Apply the Z-transform");
    expect(noteTaskBlock({ title: "Z-transform", date: "2026-12-08", courseCode: "EC501", topics: ["ROC"], instruction: "keep it short" })).toBe(
      'TASK\nWrite the class note for the lecture "Z-transform" of 2026-12-08 (EC501).\nTopics covered: ROC.\nThe teacher\'s instruction (follow it): keep it short'
    );
  });
});

describe("checking the model's note", () => {
  const body = "Some text. ".repeat(40);
  it("unwraps a fenced reply and adds a title if missing", () => {
    const r = checkNote("```markdown\n## Part\n" + body + "\n```");
    expect(r.ok && r.md.startsWith("# Class note\n\n## Part")).toBe(true);
  });
  it("turns an unreadable figure into a placeholder instead of breaking the page", () => {
    const r = checkNote(`# T\n${body}\n\`\`\`plot\n{bad json\n\`\`\`\n`);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.md).toContain("```figure\n{\"description\":\"plot: {bad json\"}");
      expect(r.warnings).toHaveLength(1);
    }
  });
  it("refuses an empty reply", () => {
    expect(checkNote("ok").ok).toBe(false);
  });
  it("summarises the teacher's edits line by line (SM-26)", () => {
    expect(editSummary("# A\nold line\nsame", "# A\nnew line\nsame")).toBe("- old line\n+ new line");
  });

  it("paid transcription with ElevenLabs: provider, model, language and key terms", () => {
    expect(paidProvider(undefined)).toBe("elevenlabs");
    expect(paidProvider(" Sarvam ")).toBe("sarvam");
    expect(paidModel("elevenlabs", undefined)).toBe("scribe_v2");
    expect(paidModel("elevenlabs", "saaras:v4")).toBe("scribe_v2");
    expect(paidModel("elevenlabs", "scribe_v3")).toBe("scribe_v3");
    expect(paidModel("sarvam", "scribe_v2")).toBe("saaras:v4");
    expect(elevenLanguage("bn")).toBe("bn");
    expect(elevenLanguage("auto")).toBeNull();
    expect(elevenKeyTerms(["Analog Circuit", "BJT [biasing] {Q-point}", "one two three four five six seven", "x".repeat(80), "Analog Circuit"])).toEqual([
      "Analog Circuit",
      "BJT biasing Q-point",
      "one two three four five",
      "x".repeat(50),
    ]);
  });

  it("paid transcription with ElevenLabs: words become sentences in lecture time", () => {
    const words = [
      { text: "Today", start: 0.1, end: 0.4, type: "word" },
      { text: " ", type: "spacing" },
      { text: "diodes.", start: 0.5, end: 0.9, type: "word" },
      { text: " ", type: "spacing" },
      { text: "(laughter)", start: 1.0, end: 1.5, type: "audio_event" },
      { text: "Clipping", start: 1.6, end: 2.0, type: "word" },
      { text: " ", type: "spacing" },
      { text: "circuit", start: 2.1, end: 2.5, type: "word" },
      { text: " ", type: "spacing" },
      { text: "next", start: 4.0, end: 4.3, type: "word" },
    ];
    expect(elevenToSegments({ text: "x", words }, 60, 28)).toEqual([
      { s: 60.1, e: 60.9, t: "Today diodes." },
      { s: 61.6, e: 62.5, t: "Clipping circuit" },
      { s: 64, e: 64.3, t: "next" },
    ]);
    expect(elevenToSegments({ text: "Only text", words: [] }, 30, 28)).toEqual([{ s: 30, e: 58, t: "Only text" }]);
  });
});


describe("figures when there are no slides", () => {
  it("tells the AI to draw plots and diagrams itself, and to redraw a slide of shape labels", () => {
    expect(CLASSNOTE_RULES).toMatch(/When there are no slides, or a slide has no FIGURES list, draw 2 and 3 yourself/);
    expect(CLASSNOTE_RULES).toMatch(/at least one figure in every section/);
    expect(CLASSNOTE_RULES).toMatch(/redraw it as a mermaid diagram from those labels/);
  });
});

describe("mastery questions", () => {
  const q = (n: number, extra: Record<string, unknown> = {}) => ({
    text: `What happens to the ROC when pole ${n} moves?`,
    options: ["It grows", "It shrinks", "It is unchanged", "It vanishes"].map((o) => `${o} ${n}`),
    correct: n % 4,
    explanation: "Because poles bound the ROC.",
    bloom: 2,
    ...extra,
  });
  const item = (n: number) => ({ versions: [q(n), q(n + 100), q(n + 200)] });
  it("keeps good questions with their spare versions", async () => {
    const { checkMastery } = await import("../../supabase/functions/class-notes/index");
    const r = checkMastery(JSON.stringify({ questions: Array.from({ length: 10 }, (_, i) => item(i)) }), 1, 10);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.qs.filter((x) => x.variant === 0).map((x) => x.slot)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(r.qs).toHaveLength(30);
    }
  });
  it("numbers the second half from slot 11", async () => {
    const { checkMastery } = await import("../../supabase/functions/class-notes/index");
    const r = checkMastery(JSON.stringify([...Array.from({ length: 10 }, (_, i) => item(i))]), 11, 10);
    expect(r.ok && r.qs[0]!.slot).toBe(11);
  });
  it("drops questions with a wrong shape or 'all of the above'", async () => {
    const { checkMastery } = await import("../../supabase/functions/class-notes/index");
    const bad = [
      { versions: [q(1, { options: ["a", "b", "c"] })] },
      { versions: [q(2, { correct: 7 })] },
      { versions: [q(3, { options: ["x1", "y1", "z1", "All of the above"] })] },
      { versions: [q(4, { options: ["same", "same", "c1", "d1"] })] },
      ...Array.from({ length: 8 }, (_, i) => item(i + 10)),
    ];
    const r = checkMastery(JSON.stringify({ questions: bad }), 1, 10);
    expect(r.ok).toBe(false);
  });
  it("accepts a set when at least 70% survive, and keeps only slots that have a first question", async () => {
    const { checkMastery } = await import("../../supabase/functions/class-notes/index");
    const list = [...Array.from({ length: 8 }, (_, i) => item(i)), { versions: [q(50, { correct: 9 })] }, { versions: [q(51, { options: [] })] }];
    const r = checkMastery(JSON.stringify({ questions: list }), 1, 10);
    expect(r.ok).toBe(true);
    if (r.ok) expect(new Set(r.qs.map((x) => x.slot)).size).toBe(8);
  });
  it("rejects text that is not JSON", async () => {
    const { checkMastery } = await import("../../supabase/functions/class-notes/index");
    expect(checkMastery("sorry", 1, 10).ok).toBe(false);
  });
});

describe("practice questions of a note", () => {
  it("are read from the note, without their CO and Bloom tags", async () => {
    const { practiceQuestions } = await import("../../supabase/functions/class-notes/index");
    const md = "# T\n\n## Summary\nx\n\n## Practice questions\n1. Where is the ROC of a right-sided sequence? **[CO2 · BL3]**\n2) State the Nyquist rate. [CO1 · BL1]\n\n## Later\n3. not a practice question here\n";
    expect(practiceQuestions(md)).toEqual(["Where is the ROC of a right-sided sequence?", "State the Nyquist rate."]);
    expect(practiceQuestions("# T\n\n## Summary\nx")).toEqual([]);
  });
});
