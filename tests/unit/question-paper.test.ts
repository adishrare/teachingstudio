import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import type { Course, CourseOutcome, QpQuestion, QpTemplate, QuestionPaper, SyllabusTopic, WorkspaceState } from "../../src/lib/store";
import {
  assignModules, blueprint, checkPaper, defaultTemplate, exportBlockers, groupMarks, groupWeight, headerFor, modulesOf, newGroup, normaliseTemplate, numbered,
  questionsFromAi, scopeTopics, templateIssues, templateTotal,
} from "../../src/lib/question-paper";
import { keyDocx, paperDocx, safeName } from "../../src/lib/question-paper-export";
import { checkQpItem, levelPlan, qpSlotsBlock, qpTopicsBlock, type QpSlotGroup } from "../../supabase/functions/assignment-ai/index";

const course = { id: "c1", name: "Digital Signal Processing", code: "EC501", semesterNumber: 5, yearOfStudy: 3 } as Course;
const cos: CourseOutcome[] = [
  { id: "co1", courseId: "c1", code: "CO1", statement: "Define signals", bloomLevel: 2, targetLevel: 2 },
  { id: "co2", courseId: "c1", code: "CO2", statement: "Analyse systems", bloomLevel: 4, targetLevel: 2 },
  { id: "co3", courseId: "c1", code: "CO3", statement: "Design filters", bloomLevel: 6, targetLevel: 2 },
];
const topic = (id: string, moduleName: string, extra: Partial<SyllabusTopic> = {}): SyllabusTopic => ({ id, courseId: "c1", moduleName, title: `Topic ${id}`, lectureHours: 2, sortOrder: 1, coIds: [], ...extra });

function paperOf(template: QpTemplate, qs: Partial<QpQuestion>[]): QuestionPaper {
  return {
    id: "p1", courseId: "c1", name: "Test paper", template, scope: "whole", topicIds: [], createdAt: "2026-12-15",
    questions: qs.map((q, i) => ({ id: `q${i}`, groupId: template.groups[0]!.id, text: "Explain the sampling theorem in detail.", marks: 1, coId: "co1", bloomLevel: 2, verb: "explain", answer: "", ...q })),
  };
}

describe("formats", () => {
  it("add up the marks to attempt, with internal choice", () => {
    expect(templateTotal(defaultTemplate("c1"))).toBe(60);
    expect(groupMarks(newGroup({ count: 5, attempt: 3, marksEach: 10 }))).toBe(30);
  });
  it("are cleaned from whatever the AI gave", () => {
    const t = normaliseTemplate({ name: "  VTU  ", fullMarks: "100", headerLines: ["Institute", "", "{course}"], groups: [{ title: "Module 1", basis: "module", moduleName: "Module 1", kind: "long", count: 3, attempt: 9, marksEach: 10.3 }, { kind: "weird", count: 500 }] }, "c1", "old paper.pdf");
    expect(t).toMatchObject({ name: "VTU", fullMarks: 100, sourceName: "old paper.pdf", courseId: "c1" });
    expect(t.headerLines).toEqual(["Institute", "{course}"]);
    expect(t.groups[0]).toMatchObject({ basis: "module", moduleName: "Module 1", count: 3, attempt: 3, marksEach: 10.5 });
    expect(t.groups[1]).toMatchObject({ kind: "short", count: 40, basis: "type" });
  });
  it("fall back to the standard groups, and take full marks from the groups, when nothing usable is given", () => {
    const t = normaliseTemplate({}, "c1");
    expect(t.groups.length).toBeGreaterThan(0);
    expect(t.fullMarks).toBe(60);
  });
  it("say where they disagree", () => {
    const t = { ...defaultTemplate("c1"), fullMarks: 100 };
    expect(templateIssues(t)[0]).toMatch(/add up to 60 .* 100/);
  });
  it("fill in the course's own details in the header", () => {
    expect(headerFor(defaultTemplate("c1"), course)[0]).toBe("Digital Signal Processing (EC501)");
  });
});

describe("syllabus scope", () => {
  const state = { ...EMPTY_WORKSPACE, topics: [topic("a", "Module 1"), topic("b", "Module 1"), topic("c", "Module 2"), topic("lab1", "Experiments", { kind: "lab" })] } as WorkspaceState;
  it("whole syllabus is every theory topic, never a lab experiment", () => {
    expect(scopeTopics(state, "c1", "whole", []).map((t) => t.id)).toEqual(["a", "b", "c"]);
  });
  it("partial syllabus is only the chosen ones", () => {
    expect(scopeTopics(state, "c1", "partial", ["b", "lab1"]).map((t) => t.id)).toEqual(["b"]);
  });
  it("gives module-wise groups the modules in order, keeping one the format names", () => {
    const groups = [newGroup({ basis: "module" }), newGroup({ basis: "module", moduleName: "Module 2" }), newGroup({ basis: "module" }), newGroup({ basis: "type" })];
    expect(assignModules(groups, ["Module 1", "Module 2"]).map((g) => g.moduleName)).toEqual(["Module 1", "Module 2", "Module 2", undefined]);
    expect(modulesOf(state.topics.filter((t) => t.kind !== "lab"))).toEqual(["Module 1", "Module 2"]);
  });
});

describe("the blueprint and the framework rules", () => {
  const t: QpTemplate = { ...defaultTemplate("c1"), fullMarks: 20, groups: [newGroup({ id: "g1", title: "A", kind: "mcq", count: 4, attempt: 4, marksEach: 1 }), newGroup({ id: "g2", title: "B", kind: "long", count: 3, attempt: 2, marksEach: 8 })] };
  it("counts only the marks a student attempts", () => {
    expect(groupWeight(t.groups[1])).toBeCloseTo(2 / 3);
    const p = paperOf(t, [
      ...Array.from({ length: 4 }, () => ({ groupId: "g1", marks: 1, coId: "co1", bloomLevel: 2 as const })),
      ...Array.from({ length: 3 }, () => ({ groupId: "g2", marks: 8, coId: "co2", bloomLevel: 4 as const, verb: "derive", answer: "Apply KVL then solve for the output." })),
    ]);
    const bp = blueprint(p, cos);
    expect(bp.total).toBe(20);
    expect(bp.bands).toEqual({ LOCQ: 4, IOCQ: 16, HOCQ: 0 });
    expect(bp.rows.find((r) => r.co.code === "CO2")).toMatchObject({ IOCQ: 16, total: 16, pct: 80 });
  });
  it("blocks a paper with more than 40% lower-order marks (AF-4)", () => {
    const p = paperOf(t, [{ groupId: "g1", coId: "co1", bloomLevel: 1, verb: "define" }, { groupId: "g2", marks: 8, coId: "co1", bloomLevel: 2 }]);
    const blocked = exportBlockers(checkPaper(p, cos, 3));
    expect(blocked.map((i) => i.rule)).toContain("AF-4");
  });
  it("blocks a question above its CO's level (AF-3) or with no CO (AF-1)", () => {
    const p = paperOf(t, [{ groupId: "g1", coId: "co1", bloomLevel: 4, verb: "analyse", answer: "a long marking scheme here" }, { groupId: "g1", coId: "" }]);
    const rules = exportBlockers(checkPaper(p, cos, 3)).map((i) => i.rule);
    expect(rules).toContain("AF-3");
    expect(rules).toContain("AF-1");
  });
  it("warns about a verb of another level, a missing scheme at level 4+, a wrong count and wrong total", () => {
    const p = paperOf(t, [{ groupId: "g2", marks: 8, coId: "co2", bloomLevel: 4, verb: "define", answer: "" }]);
    const text = checkPaper(p, cos, 3).map((i) => `${i.level}:${i.rule}`);
    expect(text).toContain("warn:AF-2");
    expect(text).toContain("warn:AF-8");
    expect(text).toContain("warn:format");
  });
  it("a clean paper has nothing blocking", () => {
    const qs: Partial<QpQuestion>[] = [
      { groupId: "g1", coId: "co1", bloomLevel: 2 }, { groupId: "g1", coId: "co1", bloomLevel: 2 }, { groupId: "g1", coId: "co2", bloomLevel: 3, verb: "calculate" }, { groupId: "g1", coId: "co2", bloomLevel: 3, verb: "calculate" },
      ...[4, 5, 3].map((bl, i) => ({ groupId: "g2", marks: 8, coId: i === 1 ? "co3" : "co2", bloomLevel: bl as 3 | 4 | 5, verb: ["derive", "justify", "solve"][i]!, answer: "Key steps with marks, then the result." })),
    ];
    expect(exportBlockers(checkPaper(paperOf(t, qs), cos, 3))).toEqual([]);
  });
});

describe("questions from the AI", () => {
  const t: QpTemplate = { ...defaultTemplate("c1"), groups: [newGroup({ id: "g1", kind: "short", count: 2, attempt: 2, marksEach: 5 }), newGroup({ id: "g2", kind: "long", count: 1, attempt: 1, marksEach: 10 })] };
  const topics = [topic("tA", "M1")];
  const item = (o: object) => ({ group: 0, q: "Explain how aliasing arises when sampling.", co: "co1", bl: 2, v: "explain", m: 0, a: "", ...o });
  it("takes marks from the group, ties questions to groups, drops the unfit and the surplus", () => {
    const r = questionsFromAi([item({ group: 1, bl: 4, co: "CO2", t: "tA" }), item({}), item({ q: "Define the Nyquist rate." }), item({ q: "A third question for a group of two." }), item({ co: "CO9" }), item({ bl: 9 }), item({ q: "short" })], t, cos, topics);
    expect(r.questions.map((q) => [q.groupId, q.marks, q.coId])).toEqual([["g1", 5, "co1"], ["g1", 5, "co1"], ["g2", 10, "co2"]]);
    expect(r.questions[2]!.topicId).toBe("tA");
    expect(r.dropped).toBe(4);
  });
  it("numbers questions straight through the groups", () => {
    const p = paperOf(t, [{ groupId: "g2" }, { groupId: "g1" }, { groupId: "g1" }]);
    expect(numbered(p).map((x) => [x.no, x.group.id])).toEqual([[1, "g1"], [2, "g1"], [3, "g2"]]);
  });
});

describe("the Edge Function's side", () => {
  const groups: QpSlotGroup[] = [
    { title: "A", basis: "type", moduleName: "", kind: "mcq", count: 3, marksEach: 1 },
    { title: "Module 2", basis: "module", moduleName: "Module 2", kind: "long", count: 2, marksEach: 10 },
  ];
  const coMax = new Map([["CO1", 2], ["CO2", 4]]);
  it("plans a level for every question, lower levels first for multiple choice", () => {
    const plan = levelPlan(groups);
    expect(plan.map((p) => p.length)).toEqual([3, 2]);
    expect(plan[1]!.every((l) => l >= 3)).toBe(true);
    expect(levelPlan(groups, [0, 1]).map((p) => p.length)).toEqual([0, 1]);
  });
  it("describes the slots and the topics", () => {
    const b = qpSlotsBlock(groups, levelPlan(groups));
    expect(b).toMatch(/group 1: "Module 2" long, 2 questions, 10 marks each, module: Module 2/);
    expect(qpTopicsBlock([{ id: "t1", module: "M1", title: "Sampling", cos: ["CO1", "CO2"] }])).toBe("TOPICS (id | module | title | COs):\nt1 | M1 | Sampling | CO1,CO2");
  });
  it("checks one question: group, CO, level against the CO, scheme, options and room", () => {
    const ok = { group: 1, q: "Derive the output of the filter for a unit step.", co: "co2", bl: 4, v: "derive", a: "Take the Z transform, divide, invert the result." };
    expect(checkQpItem(ok, coMax, groups, [3, 2], new Set(["t1"]))).toMatchObject({ item: { group: 1, co: "CO2", bl: 4 } });
    expect(checkQpItem({ ...ok, group: 5 }, coMax, groups, [3, 2], new Set())).toMatchObject({ repairable: true });
    expect(checkQpItem({ ...ok, bl: 5 }, coMax, groups, [3, 2], new Set())).toMatchObject({ reason: expect.stringMatching(/allows level 4/) });
    expect(checkQpItem({ ...ok, a: "" }, coMax, groups, [3, 2], new Set())).toMatchObject({ reason: expect.stringMatching(/answer key/) });
    expect(checkQpItem({ ...ok }, coMax, groups, [3, 0], new Set())).toMatchObject({ repairable: false });
    expect(checkQpItem({ group: 0, q: "Which one is a window function?", co: "co1", bl: 1, v: "identify", a: "B" }, coMax, groups, [3, 2], new Set())).toMatchObject({ reason: expect.stringMatching(/options/) });
    expect(checkQpItem({ group: 0, q: "Which is a window?\n(A) Hamming\n(B) Gaussian noise", co: "co1", bl: 1, v: "identify", a: "A" }, coMax, groups, [3, 2], new Set())).toHaveProperty("item");
  });
});

describe("Word files", () => {
  it("hold the header, the questions with marks, and tags only when asked", async () => {
    const t = defaultTemplate("c1");
    const p = paperOf({ ...t, groups: [{ ...t.groups[1]!, id: "g1", title: "Group B", count: 1, attempt: 1, marksEach: 5 }] }, [{ groupId: "g1", marks: 5, text: "Find $x^2$ for the signal.", coId: "co2", bloomLevel: 3, verb: "find", answer: "Substitute and simplify." }]);
    const read = async (b: Blob) => (await JSZip.loadAsync(await b.arrayBuffer())).file("word/document.xml")!.async("string");
    const withTags = await read(await paperDocx(p, course, cos, { tags: true }));
    expect(withTags).toContain("Digital Signal Processing (EC501)");
    expect(withTags).toContain("Time: 3 hours");
    expect(withTags).toContain("Find x^2 for the signal.");
    expect(withTags).toContain("(CO2, BL3)");
    expect(withTags).toContain("[5]");
    expect(await read(await paperDocx(p, course, cos, { tags: false }))).not.toContain("(CO2, BL3)");
    const key = await read(await keyDocx(p, course, cos));
    expect(key).toContain("Answer key and marking scheme");
    expect(key).toContain("Substitute and simplify.");
    expect(key).toContain("Blueprint");
  });
  it("escape characters that would break the file", async () => {
    const t = defaultTemplate("c1");
    const p = paperOf({ ...t, groups: [{ ...t.groups[0]!, id: "g1", count: 1, attempt: 1 }] }, [{ groupId: "g1", text: "Show that a < b & c > d." }]);
    const doc = await (await JSZip.loadAsync(await (await paperDocx(p, course, cos, { tags: false })).arrayBuffer())).file("word/document.xml")!.async("string");
    expect(doc).toContain("a &lt; b &amp; c &gt; d.");
  });
  it("name files with safe characters only", () => {
    expect(safeName("EC501: Mid-sem & model/paper?")).toBe("EC501 Mid-sem model paper");
    expect(safeName("???")).toBe("Question paper");
  });
});
