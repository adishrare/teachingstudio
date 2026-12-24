import { describe, expect, it } from "vitest";
import {
  buildUserPrompt,
  normaliseStructure,
  parseModelJson,
} from "../../supabase/functions/syllabus-structure/index";
import { syllabusToDrafts } from "../../src/lib/ai-syllabus";

const sample = {
  courseCode: "EC501",
  courseTitle: "Digital Signal Processing",
  modules: [
    {
      label: "Module 1",
      title: "Discrete-Time Signals and Systems",
      hours: 8,
      topics: [{ title: "Sampling theorem and aliasing", hours: null }, { title: "Z-transform and ROC", hours: null }, { title: "Inverse Z-transform", hours: 2 }],
    },
    { label: "Module 2", title: "Digital Filter Design", hours: null, topics: ["FIR filter design using windowing methods", "IIR filter design by bilinear transformation"] },
    { label: "Module 3", title: "Empty", hours: 4, topics: [] },
  ],
  courseOutcomes: [
    { code: "co 1", statement: "Apply the Z-transform to analyse discrete-time systems." },
    { code: "X", statement: "Design FIR and IIR digital filters for given specifications." },
    { code: "CO3", statement: "short" },
  ],
  notes: "Hours for Module 2 not stated.",
};

describe("AI syllabus structuring (3.10)", () => {
  it("asks for the teacher's own course when the text has several", () => {
    const p = buildUserPrompt("…text…", "EC501", "Digital Signal Processing");
    expect(p).toContain("EC501");
    expect(p).toContain("Digital Signal Processing");
  });

  it("reads JSON even when the model wraps it in a code fence or adds words", () => {
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseModelJson('Here you go: {"a":2} hope it helps')).toEqual({ a: 2 });
    expect(() => parseModelJson("no json here")).toThrow();
  });

  it("keeps module order, drops empty modules and fixes CO codes", () => {
    const s = normaliseStructure(sample);
    expect(s.modules.map((m) => m.label)).toEqual(["Module 1", "Module 2"]);
    expect(s.modules[1]!.topics.map((t) => t.title)).toEqual([
      "FIR filter design using windowing methods",
      "IIR filter design by bilinear transformation",
    ]);
    expect(s.courseOutcomes.map((c) => c.code)).toEqual(["CO1", "CO2"]);
  });

  it("removes markup and ignores nonsense hours", () => {
    const s = normaliseStructure({
      modules: [{ label: "Unit I", title: "<b>Signals</b>", hours: "8L", topics: [{ title: "<script>x</script>Sampling", hours: 9999 }] }],
      courseOutcomes: [],
    });
    expect(s.modules[0]!.title).toBe("bSignals/b");
    expect(s.modules[0]!.hours).toBe(8);
    expect(s.modules[0]!.topics[0]!.hours).toBe(8); // the nonsense 9999 is dropped and the topic takes the module's hours
    expect(s.modules[0]!.topics[0]!.title).not.toContain("<");
  });

  it("turns the structure into topics in syllabus order, sharing module hours", () => {
    const { topics, cos } = syllabusToDrafts(normaliseStructure(sample));
    expect(topics.map((t) => [t.moduleName, t.title, t.lectureHours, t.hoursEstimated])).toEqual([
      ["Module 1: Discrete-Time Signals and Systems", "Sampling theorem and aliasing", 3, false],
      ["Module 1: Discrete-Time Signals and Systems", "Z-transform and ROC", 3, false],
      ["Module 1: Discrete-Time Signals and Systems", "Inverse Z-transform", 2, false],
      ["Module 2: Digital Filter Design", "FIR filter design using windowing methods", 2, true],
      ["Module 2: Digital Filter Design", "IIR filter design by bilinear transformation", 2, true],
    ]);
    expect(cos).toEqual([
      { code: "CO1", statement: "Apply the Z-transform to analyse discrete-time systems.", bloomLevel: 3 },
      { code: "CO2", statement: "Design FIR and IIR digital filters for given specifications.", bloomLevel: 6 },
    ]);
  });
});
