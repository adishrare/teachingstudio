/**
 * Evaluation Rubrics (3.17): structure rules, linked-rubric marks, summary grid and
 * end-semester mark upload. Pure functions; no I/O.
 */
import type {
  AttainmentSettings,
  Course,
  Rubric,
  RubricKind,
  RubricLink,
  RubricMark,
  RubricTab,
  StudentRecord,
  WorkspaceState,
} from "./store";
import type { BloomLevel } from "./assessment-framework";

export const TAB_LABEL: Record<RubricTab, string> = { theory: "Theory", lab: "Laboratory" };
export const KIND_LABEL: Record<RubricKind, string> = { internal: "Internal", external: "External" };

export const sectionKey = (tab: RubricTab, kind: RubricKind) => `${tab}:${kind}`;
export const linkKey = (l: RubricLink) => `${l.type}:${l.id}`;

/** RB-1: tabs follow the course type. */
export function tabsForCourse(course: Pick<Course, "courseType">): RubricTab[] {
  if (course.courseType === "sessional") return ["lab"];
  if (course.courseType === "integrated") return ["theory", "lab"];
  return ["theory"];
}

/** Round to the nearest 0.5 (RB-10). */
export const roundHalf = (x: number) => Math.round(x * 2) / 2;
const round2 = (x: number) => Math.round(x * 100) / 100;

export function defaultSettings(course: Course): AttainmentSettings {
  const internal = course.internalFullMarks ?? 40;
  const external = course.externalFullMarks ?? 60;
  const sectionFullMarks: Record<string, number> = {};
  for (const tab of tabsForCourse(course)) {
    // An integrated course's laboratory part has its own marks when they were entered; otherwise it follows the theory pair.
    const own = tab === "lab" && course.courseType === "integrated";
    sectionFullMarks[sectionKey(tab, "internal")] = own ? (course.labInternalFullMarks ?? internal) : internal;
    sectionFullMarks[sectionKey(tab, "external")] = own ? (course.labExternalFullMarks ?? external) : external;
  }
  return {
    courseId: course.id,
    sectionFullMarks,
    publishedTabs: [],
    thresholdPct: 60,
    levelCutsPct: [60, 70, 80],
    weights: { ca: 25, tests: 40, assignments: 25, rubrics: 10 },
    directWeightPct: 90,
    exitSurvey: { ratings: {}, respondents: 0 },
  };
}

export function getSettings(state: WorkspaceState, course: Course): AttainmentSettings {
  const saved = state.attainmentSettings.find((s) => s.courseId === course.id);
  const d = defaultSettings(course);
  if (!saved) return d;
  return {
    ...d,
    ...saved,
    sectionFullMarks: { ...d.sectionFullMarks, ...saved.sectionFullMarks },
    weights: { ...d.weights, ...saved.weights },
    exitSurvey: { ...d.exitSurvey, ...saved.exitSurvey },
  };
}

export function putSettings(state: WorkspaceState, next: AttainmentSettings): WorkspaceState {
  return {
    ...state,
    attainmentSettings: [...state.attainmentSettings.filter((s) => s.courseId !== next.courseId), next],
  };
}

export function courseRubrics(state: WorkspaceState, courseId: string, tab?: RubricTab, kind?: RubricKind): Rubric[] {
  return state.rubrics
    .filter((r) => r.courseId === courseId && (!tab || r.tab === tab) && (!kind || r.kind === kind))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/** RB-4: marks still free in a sub-category (optionally ignoring one rubric being edited). */
export function remainingMarks(
  state: WorkspaceState,
  settings: AttainmentSettings,
  courseId: string,
  tab: RubricTab,
  kind: RubricKind,
  ignoreRubricId?: string,
): number {
  const full = settings.sectionFullMarks[sectionKey(tab, kind)] ?? 0;
  const used = courseRubrics(state, courseId, tab, kind)
    .filter((r) => r.id !== ignoreRubricId)
    .reduce((n, r) => n + r.fullMarks, 0);
  return round2(full - used);
}

/** RB-5: a sub-category is fully allotted when its rubrics add up to its full marks. */
export function isAllotted(state: WorkspaceState, settings: AttainmentSettings, courseId: string, tab: RubricTab, kind: RubricKind) {
  const full = settings.sectionFullMarks[sectionKey(tab, kind)] ?? 0;
  return full > 0 && remainingMarks(state, settings, courseId, tab, kind) === 0;
}

/** RB-12: the rubric an item is already linked to, if any (other than `exceptRubricId`). */
export function linkedElsewhere(state: WorkspaceState, courseId: string, link: RubricLink, exceptRubricId?: string): Rubric | null {
  const key = linkKey(link);
  return (
    state.rubrics.find((r) => r.courseId === courseId && r.id !== exceptRubricId && r.links.some((l) => linkKey(l) === key)) ?? null
  );
}

/** A student's attendance in a course, as a percentage of the classes recorded for them (null: none yet). */
export function attendancePercent(state: WorkspaceState, courseId: string, studentId: string): number | null {
  const sessions = new Set(state.attendanceSessions.filter((s) => s.courseId === courseId && !s.labGroupLabel).map((s) => s.id));
  const entries = state.attendanceEntries.filter((e) => sessions.has(e.sessionId) && e.studentId === studentId);
  if (entries.length === 0) return null;
  return round2((entries.filter((e) => e.present).length / entries.length) * 100);
}

/** The attendance link of a course (a rubric linked to it takes nothing else). */
export const attendanceLink = (courseId: string): RubricLink => ({ type: "attendance", id: courseId });
export const isAttendanceRubric = (rubric: Pick<Rubric, "links">) => rubric.links.some((l) => l.type === "attendance");

/** Items a rubric can link to (RB-8), with their maximum marks. */
export function linkableItems(state: WorkspaceState, courseId: string): { link: RubricLink; name: string; max: number }[] {
  const out: { link: RubricLink; name: string; max: number }[] = [{ link: attendanceLink(courseId), name: "Attendance", max: 100 }];
  for (const a of state.assignments.filter((x) => x.courseId === courseId)) {
    out.push({ link: { type: "assignment", id: a.id }, name: a.title, max: itemMax(state, { type: "assignment", id: a.id }) });
  }
  for (const s of state.caSessions.filter((x) => x.courseId === courseId && x.state !== "cancelled")) {
    out.push({ link: { type: "ca", id: s.id }, name: s.title, max: itemMax(state, { type: "ca", id: s.id }) });
  }
  for (const t of state.tests.filter((x) => x.courseId === courseId)) {
    out.push({ link: { type: "test", id: t.id }, name: t.name, max: itemMax(state, { type: "test", id: t.id }) });
  }
  return out;
}

export function itemName(state: WorkspaceState, link: RubricLink): string {
  if (link.type === "attendance") return "Attendance";
  if (link.type === "assignment") return state.assignments.find((a) => a.id === link.id)?.title ?? "Deleted assignment";
  if (link.type === "ca") return state.caSessions.find((s) => s.id === link.id)?.title ?? "Deleted session";
  return state.tests.find((t) => t.id === link.id)?.name ?? "Deleted test";
}

/** Maximum marks of one linked item. */
export function itemMax(state: WorkspaceState, link: RubricLink): number {
  if (link.type === "attendance") return 100;
  if (link.type === "assignment") {
    const a = state.assignments.find((x) => x.id === link.id);
    return a ? a.questions.reduce((n, q) => n + q.marks, 0) : 0;
  }
  if (link.type === "ca") {
    const s = state.caSessions.find((x) => x.id === link.id);
    if (!s) return 0;
    return s.questionIds.reduce((n, qid) => n + (state.questions.find((q) => q.id === qid)?.marks ?? 0), 0);
  }
  const t = state.tests.find((x) => x.id === link.id);
  if (!t) return 0;
  return t.tagged && t.items.length > 0 ? t.items.reduce((n, i) => n + i.marks, 0) : t.fullMarks;
}

/**
 * A student's marks on one linked item. `present` is false when the student was absent
 * from the CA session, did not submit the assignment, or has no marks for the test.
 */
export function itemObtained(state: WorkspaceState, link: RubricLink, studentId: string): { obtained: number; present: boolean } {
  if (link.type === "attendance") {
    const pct = attendancePercent(state, link.id, studentId);
    return { obtained: pct ?? 0, present: pct !== null };
  }
  if (link.type === "assignment") {
    const subs = state.assignmentSubmissions.filter(
      (s) => s.assignmentId === link.id && s.studentId === studentId && (s.status === "submitted" || s.status === "late"),
    );
    let obtained = 0;
    for (const s of subs) {
      const ev = state.assignmentEvaluations.find((e) => e.submissionId === s.id && e.acceptedAt);
      if (ev) obtained += ev.marks;
    }
    return { obtained, present: subs.length > 0 };
  }
  if (link.type === "ca") {
    const rs = state.caResponses.filter((r) => r.sessionId === link.id && r.studentId === studentId);
    const joined = state.caParticipants.some((p) => p.sessionId === link.id && p.studentId === studentId);
    const total = rs.reduce((n, r) => n + r.marks, 0);
    return { obtained: Math.max(0, total), present: joined || rs.length > 0 };
  }
  const ms = state.testMarks.filter((m) => m.testId === link.id && m.studentId === studentId);
  return { obtained: ms.reduce((n, m) => n + m.marksObtained, 0), present: ms.length > 0 };
}

/**
 * RB-10 / RB-11: marks of a linked rubric for one student.
 * Absent or not submitted counts 0, unless the teacher excused it (then the item is left out).
 * A rubric linked to attendance gives the student's attendance % of its full marks, to one decimal
 * (37% of 10 = 3.7); null until a class has been recorded for the student.
 */
export function linkedRubricMarks(
  state: WorkspaceState,
  rubric: Rubric,
  studentId: string,
): { marks: number; obtained: number; max: number } | null {
  const att = rubric.links.find((l) => l.type === "attendance");
  if (att) {
    const pct = attendancePercent(state, att.id, studentId);
    if (pct === null) return null;
    return { marks: Math.round((pct / 100) * rubric.fullMarks * 10) / 10, obtained: pct, max: 100 };
  }
  let obtained = 0;
  let max = 0;
  for (const l of rubric.links) {
    const excused = rubric.excused.some((e) => e.studentId === studentId && e.linkKey === linkKey(l));
    if (excused) continue;
    const m = itemMax(state, l);
    if (m <= 0) continue;
    max += m;
    obtained += itemObtained(state, l, studentId).obtained;
  }
  if (max <= 0) return null;
  return { marks: roundHalf((obtained / max) * rubric.fullMarks), obtained: round2(obtained), max: round2(max) };
}

/** RB-9: the distinct COs and Bloom's levels of the items linked to a rubric. */
export function linkedTags(state: WorkspaceState, rubric: Rubric): { coIds: string[]; blooms: BloomLevel[] } {
  const cos = new Set<string>();
  const bl = new Set<BloomLevel>();
  for (const l of rubric.links) {
    if (l.type === "attendance") continue;
    if (l.type === "assignment") {
      for (const q of state.assignments.find((a) => a.id === l.id)?.questions ?? []) {
        cos.add(q.coId);
        bl.add(q.bloomLevel);
      }
    } else if (l.type === "ca") {
      for (const qid of state.caSessions.find((s) => s.id === l.id)?.questionIds ?? []) {
        const q = state.questions.find((x) => x.id === qid);
        if (q) {
          cos.add(q.coId);
          bl.add(q.bloomLevel);
        }
      }
    } else {
      for (const it of state.tests.find((t) => t.id === l.id)?.items ?? []) {
        cos.add(it.coId);
        bl.add(it.bloomLevel);
      }
    }
  }
  return { coIds: [...cos].filter(Boolean), blooms: [...bl].sort() };
}

/** A student's marks for any rubric (null when no marks have been entered). */
export function rubricMarkFor(state: WorkspaceState, rubric: Rubric, studentId: string): number | null {
  if (rubric.source === "linked") return linkedRubricMarks(state, rubric, studentId)?.marks ?? null;
  const ms = state.rubricMarks.filter((m) => m.rubricId === rubric.id && m.studentId === studentId);
  if (ms.length === 0) return null;
  const items = ms.filter((m) => m.itemId !== "total");
  if (items.length > 0) return round2(items.reduce((n, m) => n + m.marks, 0));
  return round2(ms[0]!.marks);
}

/** RB-6: a rubric is locked once marks exist for it. */
export function hasMarks(state: WorkspaceState, rubric: Rubric): boolean {
  if (rubric.source === "linked") return false;
  return state.rubricMarks.some((m) => m.rubricId === rubric.id);
}

export interface SummaryRow {
  student: StudentRecord;
  marks: Record<string, number | null>;
  internal: number;
  external: number;
  total: number;
}

/** RB-18: one row per student with every rubric's marks and the totals of a tab. */
export function summaryGrid(state: WorkspaceState, course: Course, tab: RubricTab): { rubrics: Rubric[]; rows: SummaryRow[] } {
  const rubrics = [...courseRubrics(state, course.id, tab, "internal"), ...courseRubrics(state, course.id, tab, "external")];
  const students = state.students.filter((s) => s.courseId === course.id);
  const rows = students.map((student) => {
    const marks: Record<string, number | null> = {};
    let internal = 0;
    let external = 0;
    for (const r of rubrics) {
      const m = rubricMarkFor(state, r, student.id);
      marks[r.id] = m;
      if (m !== null) {
        if (r.kind === "internal") internal += m;
        else external += m;
      }
    }
    return { student, marks, internal: round2(internal), external: round2(external), total: round2(internal + external) };
  });
  return { rubrics, rows };
}

// ---------------------------------------------------------------------------
// CSV (RB-14, RB-17). Excel opens and saves these files directly.
// ---------------------------------------------------------------------------

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? "" : String(v);
    // Leading = + - @ would run as a formula in a spreadsheet: prefix with an apostrophe.
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
    } else cur += ch;
  }
  if (cur !== "" || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** Column headings of a mark sheet: question-wise when the paper is tagged, otherwise one total. */
function markColumns(rubric: Rubric): { id: string; label: string; max: number }[] {
  if (rubric.examItems.length > 0) return rubric.examItems.map((i) => ({ id: i.id, label: i.label, max: i.marks }));
  return [{ id: "total", label: "Total", max: rubric.fullMarks }];
}

export function markTemplateCsv(rubric: Rubric, students: StudentRecord[]): string {
  const cols = markColumns(rubric);
  const head = ["Institute roll no", "University roll no", "Name", ...cols.map((c) => `${c.label} (max ${c.max})`)];
  return toCsv([head, ...students.map((s) => [s.instituteRollNo, s.universityRollNo, s.name, ...cols.map(() => "")])]);
}

/** RB-17: accept the valid rows; list every row that could not be accepted, with the reason. */
export function parseMarkSheet(
  text: string,
  rubric: Rubric,
  students: StudentRecord[],
): { accepted: RubricMark[]; rejected: { line: number; roll: string; reason: string }[] } {
  const rows = parseCsv(text);
  const cols = markColumns(rubric);
  const accepted: RubricMark[] = [];
  const rejected: { line: number; roll: string; reason: string }[] = [];
  if (rows.length === 0) return { accepted, rejected: [{ line: 1, roll: "", reason: "The file is empty." }] };
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const looksLikeHeader = header.some((h) => h.includes("roll"));
  const body = looksLikeHeader ? rows.slice(1) : rows;
  const offset = looksLikeHeader ? 2 : 1;
  const norm = (v: string) => v.trim().toLowerCase();
  const seen = new Set<string>();
  body.forEach((r, i) => {
    const line = i + offset;
    const inst = norm(r[0] ?? "");
    const univ = norm(r[1] ?? "");
    const roll = (r[0] || r[1] || "").trim();
    const st = students.find(
      (s) => (inst && norm(s.instituteRollNo) === inst) || (univ && norm(s.universityRollNo) === univ),
    );
    if (!st) {
      rejected.push({ line, roll, reason: "Roll number is not in this course's student list." });
      return;
    }
    if (seen.has(st.id)) {
      rejected.push({ line, roll, reason: "This student appears more than once." });
      return;
    }
    const values: RubricMark[] = [];
    let total = 0;
    for (let c = 0; c < cols.length; c++) {
      const col = cols[c]!;
      const raw = (r[3 + c] ?? "").trim();
      if (raw === "") continue;
      const v = Number(raw);
      if (!Number.isFinite(v) || v < 0) {
        rejected.push({ line, roll, reason: `${col.label}: "${raw}" is not a valid mark.` });
        return;
      }
      if (v > col.max) {
        rejected.push({ line, roll, reason: `${col.label}: ${v} is above the maximum of ${col.max}.` });
        return;
      }
      total += v;
      values.push({ rubricId: rubric.id, studentId: st.id, itemId: col.id, marks: v });
    }
    if (values.length === 0) {
      rejected.push({ line, roll, reason: "No marks in this row." });
      return;
    }
    if (total > rubric.fullMarks + 1e-9) {
      rejected.push({ line, roll, reason: `Total ${total} is above the rubric's full marks of ${rubric.fullMarks}.` });
      return;
    }
    seen.add(st.id);
    accepted.push(...values);
  });
  return { accepted, rejected };
}
