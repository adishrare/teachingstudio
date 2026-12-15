/**
 * Question paper generator (DPR 3.24.1): the institution's own format, the part of the syllabus chosen, and
 * questions each tagged with one CO and one Bloom's level. This file holds the rules and the arithmetic; the AI
 * only proposes (see assignment-ai tasks qp_template and qp_paper) and the teacher edits.
 */
import { DEFAULT_BAND_NORMS, DEFAULT_VERB_BANK, deriveBand, type BloomLevel, type CognitiveBand } from "./assessment-framework";
import { theoryTopics } from "./lab-syllabus";
import type { Course, CourseOutcome, QpGroup, QpKind, QpQuestion, QpTemplate, QuestionPaper, SyllabusTopic, TestItem, TestRecord, WorkspaceState } from "./store";

export const QP_KINDS: Record<QpKind, string> = { mcq: "Multiple choice", short: "Short answer", long: "Long answer", numerical: "Numerical", design: "Design / open-ended" };
export const LOCQ_CAP = 40; // AF-4, AICTE Examination Reform Policy 2018

const uid = (p: string) => `${p}-${Math.random().toString(36).slice(2, 10)}`;
const clampInt = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const half = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v) * 2) / 2;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const text = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, max);

// ---- formats --------------------------------------------------------------------------------------
export function newGroup(over: Partial<QpGroup> = {}): QpGroup {
  return { id: uid("qg"), title: "Group A", basis: "type", instruction: "Answer all questions.", kind: "short", count: 5, attempt: 5, marksEach: 2, ...over };
}

/** Marks a student can earn in one group (questions to attempt times marks each). */
export const groupMarks = (g: QpGroup) => g.attempt * g.marksEach;
export const templateTotal = (t: Pick<QpTemplate, "groups">) => t.groups.reduce((n, g) => n + groupMarks(g), 0);

/** A plain starting format when the teacher has no sample paper to upload. */
export function defaultTemplate(courseId: string): QpTemplate {
  return {
    id: uid("qt"),
    courseId,
    name: "Standard three-group format",
    headerLines: ["{course} ({code})", "End-semester examination"],
    durationText: "3 hours",
    fullMarks: 60,
    instructions: ["Answer as directed in each group.", "Figures to the right show full marks.", "Assume suitable data where it is not given."],
    groups: [
      newGroup({ title: "Group A", instruction: "Answer all questions.", kind: "mcq", count: 10, attempt: 10, marksEach: 1 }),
      newGroup({ title: "Group B", instruction: "Answer any four questions.", kind: "short", count: 5, attempt: 4, marksEach: 5 }),
      newGroup({ title: "Group C", instruction: "Answer any three questions.", kind: "long", count: 5, attempt: 3, marksEach: 10 }),
    ],
    createdAt: new Date().toISOString(),
  };
}

/** Make anything the AI (or a half-edited form) gives into a well-formed format. */
export function normaliseTemplate(raw: unknown, courseId: string, sourceName?: string): QpTemplate {
  const r = (raw ?? {}) as Record<string, unknown>;
  const groups = (Array.isArray(r.groups) ? r.groups : []).slice(0, 12).map((g, i) => {
    const o = (g ?? {}) as Record<string, unknown>;
    const count = clampInt(o.count, 1, 40, 1);
    const kind = (Object.keys(QP_KINDS) as QpKind[]).includes(o.kind as QpKind) ? (o.kind as QpKind) : "short";
    const basis = o.basis === "module" || o.basis === "other" ? (o.basis as QpGroup["basis"]) : "type";
    return newGroup({
      title: text(o.title, 60) || `Group ${String.fromCharCode(65 + i)}`,
      basis,
      ...(text(o.moduleName, 120) ? { moduleName: text(o.moduleName, 120) } : {}),
      instruction: text(o.instruction, 200),
      kind,
      count,
      attempt: clampInt(o.attempt, 1, count, count),
      marksEach: half(o.marksEach, 0.5, 50, 1),
    });
  });
  const t: QpTemplate = {
    id: uid("qt"),
    courseId,
    name: text(r.name, 80) || sourceName?.replace(/\.[^.]+$/, "") || "Uploaded format",
    ...(sourceName ? { sourceName } : {}),
    headerLines: (Array.isArray(r.headerLines) ? r.headerLines : []).map((x) => text(x, 200)).filter(Boolean).slice(0, 12),
    durationText: text(r.durationText, 40),
    fullMarks: half(r.fullMarks, 1, 500, 0),
    instructions: (Array.isArray(r.instructions) ? r.instructions : []).map((x) => text(x, 300)).filter(Boolean).slice(0, 12),
    groups: groups.length ? groups : defaultTemplate(courseId).groups,
    createdAt: new Date().toISOString(),
  };
  if (!t.fullMarks) t.fullMarks = templateTotal(t);
  return t;
}

/** Notes shown beside a format: where its parts disagree. */
export function templateIssues(t: QpTemplate): string[] {
  const out: string[] = [];
  const sum = templateTotal(t);
  if (sum !== t.fullMarks) out.push(`The groups add up to ${sum} marks, but the full marks are ${t.fullMarks}.`);
  if (!t.groups.length) out.push("The format has no groups.");
  for (const g of t.groups) if (g.attempt > g.count) out.push(`${g.title}: attempt ${g.attempt} is more than the ${g.count} questions set.`);
  return out;
}

// ---- scope ----------------------------------------------------------------------------------------
export const modulesOf = (topics: SyllabusTopic[]): string[] => [...new Set(topics.map((t) => t.moduleName.trim() || "Topics"))];

/** Topics the paper may draw on: the whole theory syllabus, or only the ones chosen. */
export function scopeTopics(state: WorkspaceState, courseId: string, scope: "whole" | "partial", topicIds: string[]): SyllabusTopic[] {
  const all = theoryTopics(state, courseId);
  return scope === "whole" ? all : all.filter((t) => topicIds.includes(t.id));
}

/** Module-wise groups get the syllabus modules in order, unless the format already names one. */
export function assignModules(groups: QpGroup[], modules: string[]): QpGroup[] {
  let next = 0;
  return groups.map((g) => {
    if (g.basis !== "module") return g;
    if (g.moduleName && modules.includes(g.moduleName)) return g;
    const m = modules.length ? modules[next % modules.length]! : "";
    next += 1;
    return { ...g, moduleName: m };
  });
}

// ---- checks ---------------------------------------------------------------------------------------
export interface PaperIssue {
  level: "block" | "warn";
  rule: string;
  text: string;
  questionId?: string;
}

/** How much of a question's marks a student can actually earn: a group of 5 set, 3 to attempt, counts 3/5. */
export const groupWeight = (g: QpGroup | undefined) => (g && g.count > 0 ? Math.min(1, g.attempt / g.count) : 1);

export interface Blueprint {
  rows: { co: CourseOutcome; LOCQ: number; IOCQ: number; HOCQ: number; total: number; pct: number }[];
  bands: Record<CognitiveBand, number>;
  total: number;
  /** Per band: share of the paper's marks. */
  share: Record<CognitiveBand, number>;
}

const r1 = (x: number) => Math.round(x * 10) / 10;

export function blueprint(paper: QuestionPaper, cos: CourseOutcome[]): Blueprint {
  const groups = new Map(paper.template.groups.map((g) => [g.id, g]));
  const rows = cos.map((co) => ({ co, LOCQ: 0, IOCQ: 0, HOCQ: 0, total: 0, pct: 0 }));
  const bands: Record<CognitiveBand, number> = { LOCQ: 0, IOCQ: 0, HOCQ: 0 };
  for (const q of paper.questions) {
    const w = q.marks * groupWeight(groups.get(q.groupId));
    const band = deriveBand(q.bloomLevel);
    bands[band] += w;
    const row = rows.find((x) => x.co.id === q.coId);
    if (row) {
      row[band] += w;
      row.total += w;
    }
  }
  const total = bands.LOCQ + bands.IOCQ + bands.HOCQ;
  for (const row of rows) {
    row.LOCQ = r1(row.LOCQ);
    row.IOCQ = r1(row.IOCQ);
    row.HOCQ = r1(row.HOCQ);
    row.total = r1(row.total);
    row.pct = total ? r1((row.total / total) * 100) : 0;
  }
  const share = { LOCQ: total ? r1((bands.LOCQ / total) * 100) : 0, IOCQ: total ? r1((bands.IOCQ / total) * 100) : 0, HOCQ: total ? r1((bands.HOCQ / total) * 100) : 0 };
  return { rows, bands: { LOCQ: r1(bands.LOCQ), IOCQ: r1(bands.IOCQ), HOCQ: r1(bands.HOCQ) }, total: r1(total), share };
}

export function checkPaper(paper: QuestionPaper, cos: CourseOutcome[], yearOfStudy: number): PaperIssue[] {
  const issues: PaperIssue[] = [];
  const groups = new Map(paper.template.groups.map((g) => [g.id, g]));
  const coById = new Map(cos.map((c) => [c.id, c]));
  for (const g of paper.template.groups) {
    const qs = paper.questions.filter((q) => q.groupId === g.id);
    if (qs.length !== g.count) issues.push({ level: "warn", rule: "format", text: `${g.title} should have ${g.count} question${g.count === 1 ? "" : "s"}; it has ${qs.length}.` });
    for (const q of qs) if (q.marks !== g.marksEach) issues.push({ level: "warn", rule: "format", text: `${g.title}: a question carries ${q.marks} marks; the format says ${g.marksEach}.`, questionId: q.id });
  }
  for (const q of paper.questions) {
    const co = coById.get(q.coId);
    const label = groups.get(q.groupId)?.title ?? "Question";
    if (!co) {
      issues.push({ level: "block", rule: "AF-1", text: `${label}: a question has no CO.`, questionId: q.id });
      continue;
    }
    if (q.bloomLevel > co.bloomLevel) issues.push({ level: "block", rule: "AF-3", text: `${label}: ${co.code} allows Bloom level ${co.bloomLevel} at most; this question is at ${q.bloomLevel}.`, questionId: q.id });
    if (!DEFAULT_VERB_BANK[q.bloomLevel].includes(q.verb.toLowerCase())) issues.push({ level: "warn", rule: "AF-2", text: `${label}: "${q.verb}" is not a level ${q.bloomLevel} verb.`, questionId: q.id });
    if (q.bloomLevel >= 4 && q.answer.trim().length < 15) issues.push({ level: "warn", rule: "AF-8", text: `${label}: a level ${q.bloomLevel} question needs a marking scheme.`, questionId: q.id });
  }
  const bp = blueprint(paper, cos);
  if (bp.share.LOCQ > LOCQ_CAP) issues.push({ level: "block", rule: "AF-4", text: `Lower-order questions carry ${bp.share.LOCQ}% of the marks; the limit is ${LOCQ_CAP}%.` });
  const norm = DEFAULT_BAND_NORMS[Math.min(5, Math.max(1, yearOfStudy))];
  if (norm && bp.total > 0) {
    const range = { LOCQ: norm.locq, IOCQ: norm.iocq, HOCQ: norm.hocq };
    const out = (["LOCQ", "IOCQ", "HOCQ"] as const).filter((b) => bp.share[b] < range[b][0] - 0.5 || bp.share[b] > range[b][1] + 0.5);
    if (out.length) issues.push({ level: "warn", rule: "AF-6", text: `${out.join(", ")} ${out.length === 1 ? "is" : "are"} outside the year ${yearOfStudy} norm.` });
  }
  if (bp.total !== paper.template.fullMarks) issues.push({ level: "warn", rule: "format", text: `The paper carries ${bp.total} marks to attempt; the format says ${paper.template.fullMarks}.` });
  for (const row of bp.rows) if (row.total === 0 && paper.questions.length) issues.push({ level: "warn", rule: "coverage", text: `${row.co.code} has no marks in this paper.` });
  return issues;
}

/** The paper cannot be exported while a blocking rule fails (QP-4). */
export const exportBlockers = (issues: PaperIssue[]) => issues.filter((i) => i.level === "block");

// ---- from AI --------------------------------------------------------------------------------------
export interface AiQuestion {
  group: number;
  q: string;
  co: string;
  bl: number;
  v: string;
  m: number;
  a: string;
  t?: string;
}

/** Turn the AI's answer into questions; anything that does not fit its group or the course is dropped, not guessed. */
export function questionsFromAi(raw: AiQuestion[], template: QpTemplate, cos: CourseOutcome[], topics: SyllabusTopic[]): { questions: QpQuestion[]; dropped: number } {
  const coByCode = new Map(cos.map((c) => [c.code.toUpperCase(), c]));
  const topicIds = new Set(topics.map((t) => t.id));
  const per = new Map<string, number>();
  const out: QpQuestion[] = [];
  let dropped = 0;
  for (const r of raw) {
    const g = template.groups[Number(r.group)];
    const co = coByCode.get(String(r.co ?? "").replace(/\s+/g, "").toUpperCase());
    const bl = Math.round(Number(r.bl));
    const q = text(r.q, 1500);
    if (!g || !co || !(bl >= 1 && bl <= 6) || q.length < 8 || (per.get(g.id) ?? 0) >= g.count) {
      dropped += 1;
      continue;
    }
    per.set(g.id, (per.get(g.id) ?? 0) + 1);
    out.push({
      id: uid("qq"),
      groupId: g.id,
      text: q,
      marks: g.marksEach,
      coId: co.id,
      bloomLevel: bl as BloomLevel,
      verb: text(r.v, 30).toLowerCase() || DEFAULT_VERB_BANK[bl as BloomLevel][0]!,
      ...(r.t && topicIds.has(String(r.t)) ? { topicId: String(r.t) } : {}),
      answer: text(r.a, 2000),
    });
  }
  const order = new Map(template.groups.map((g, i) => [g.id, i]));
  out.sort((a, b) => (order.get(a.groupId) ?? 0) - (order.get(b.groupId) ?? 0));
  return { questions: out, dropped };
}

/** Question numbers as printed: 1, 2, 3 ... continuing through the groups. */
export function numbered(paper: QuestionPaper): { q: QpQuestion; no: number; group: QpGroup }[] {
  const out: { q: QpQuestion; no: number; group: QpGroup }[] = [];
  let n = 0;
  for (const g of paper.template.groups) for (const q of paper.questions.filter((x) => x.groupId === g.id)) out.push({ q, no: ++n, group: g });
  return out;
}

/** The header lines with the course's own details filled in. */
export function headerFor(t: QpTemplate, course: Course): string[] {
  return t.headerLines.map((l) => l.replace(/\{course\}/gi, course.name).replace(/\{code\}/gi, course.code).replace(/\{semester\}/gi, `Semester ${course.semesterNumber}`));
}

// ---- not repeating earlier papers (QP-3) --------------------------------------------------------
const norm = (t: string) => t.toLowerCase().replace(/\$[^$]*\$/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const START = 60;

/** The opening words of the questions in the last n papers, newest first, for the AI to avoid (at most 60). */
export function avoidFromPapers(papers: QuestionPaper[], n: number, exceptId?: string): string[] {
  if (n <= 0) return [];
  const last = [...papers].filter((p) => p.id !== exceptId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, n);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of last) for (const q of p.questions) {
    const k = norm(q.text).slice(0, START);
    if (k.length < 8 || seen.has(k)) continue;
    seen.add(k);
    out.push(q.text.replace(/\s+/g, " ").trim().slice(0, START));
  }
  return out.slice(0, 60);
}

/** Questions that open like one in the last n papers are dropped; the AI is asked not to repeat them, this checks it did not. */
export function dropRepeats(questions: QpQuestion[], papers: QuestionPaper[], n: number, exceptId?: string): { questions: QpQuestion[]; dropped: number } {
  if (n <= 0) return { questions, dropped: 0 };
  const last = [...papers].filter((p) => p.id !== exceptId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, n);
  const used = new Set(last.flatMap((p) => p.questions.map((q) => norm(q.text).slice(0, START))).filter((k) => k.length >= 8));
  const keep = questions.filter((q) => !used.has(norm(q.text).slice(0, START)));
  return { questions: keep, dropped: questions.length - keep.length };
}

// ---- a paper as a tagged test (QP-6) ------------------------------------------------------------
/**
 * A tagged test with one item for every question, so marks entry and attainment follow. Where a group has internal choice
 * ("answer any 3 of 5") there is one item for each answer a student gives, since a student's marks cannot exceed what they
 * attempted; such an item takes the CO and Bloom's level of the question in that place.
 */
export function paperToTest(paper: QuestionPaper, testId: string, date: string): TestRecord {
  const items: TestItem[] = [];
  let no = 0;
  for (const g of paper.template.groups) {
    const qs = paper.questions.filter((q) => q.groupId === g.id);
    if (g.attempt >= g.count) {
      for (const q of qs) items.push({ id: `${testId}-${q.id}`, label: `Q${++no}`, coId: q.coId, bloomLevel: q.bloomLevel, verb: q.verb, marks: q.marks });
    } else {
      for (let i = 0; i < g.attempt; i++) {
        const q = qs[i] ?? qs[qs.length - 1];
        if (!q) continue;
        items.push({ id: `${testId}-${g.id}-${i}`, label: `${g.title} answer ${i + 1}`, coId: q.coId, bloomLevel: q.bloomLevel, verb: q.verb, marks: g.marksEach });
      }
      no += g.count;
    }
  }
  return { id: testId, courseId: paper.courseId, name: paper.name, date, fullMarks: items.reduce((n, i) => n + i.marks, 0), tagged: true, items };
}
