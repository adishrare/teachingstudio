/**
 * The NBA course file (DPR CF-1 to CF-3). `compileCourseFile` gathers each section from the workspace in the default NBA order
 * and lists what is missing before export; `courseFilePdf` writes one bookmarked PDF. Sections whose data does not exist yet
 * (gap analysis, scanned answer scripts) say so and fill in when those features arrive. Uses jsPDF, already in the app.
 */
import { computeAttainment } from "./attainment";
import { lessonPlan } from "./lesson-plan";
import { blueprint } from "./question-paper";
import type { Course, WorkspaceState } from "./store";

export type Block = { t: "p"; text: string } | { t: "table"; head: string[]; rows: string[][] };

export interface CourseFileSection {
  id: string;
  title: string;
  blocks: Block[];
  /** What the teacher still has to complete for this section (CF-3). */
  missing: string[];
  /** The feature that feeds this section does not exist yet. */
  notYet?: boolean;
}

/** Default NBA order (CF-2). The department admin can reorder it in a later stage. */
export const DEFAULT_SECTION_ORDER = ["details", "syllabus", "cos", "copo", "lesson-plan", "timetable", "attendance", "papers", "assignments", "rubrics", "marks", "attainment", "gaps", "remedial", "scripts"] as const;
/** Names of the sections, for the admin's ordering screen. */
export const SECTION_TITLES: Record<string, string> = {
  details: "Course details", syllabus: "Syllabus", cos: "Course outcomes and Bloom's levels", copo: "CO–PO and PSO matrix", "lesson-plan": "Lesson plan with actual dates", timetable: "Timetable",
  attendance: "Attendance summary", papers: "Question papers with blueprints", assignments: "Assignment sets", rubrics: "Evaluation rubrics", marks: "Question-wise marks summaries",
  attainment: "CO attainment sheets", gaps: "Gap analysis and action register", remedial: "Remedial work and its results", scripts: "Sample answer scripts",
};
export interface CoverPage { title: string; text: string }
const p = (text: string): Block => ({ t: "p", text });
const num = (x: number | null | undefined, d = 2) => (x == null || Number.isNaN(x) ? "–" : String(Math.round(x * 10 ** d) / 10 ** d));

export function compileCourseFile(state: WorkspaceState, course: Course, order: readonly string[] = DEFAULT_SECTION_ORDER): CourseFileSection[] {
  const cid = course.id;
  const cos = state.courseOutcomes.filter((c) => c.courseId === cid);
  const topics = state.topics.filter((t) => t.courseId === cid).sort((a, b) => a.sortOrder - b.sortOrder);
  const sessions = state.attendanceSessions.filter((s) => s.courseId === cid);
  const students = state.students.filter((s) => s.courseId === cid);
  const sem = state.semesters.find((s) => s.id === course.semesterId);
  const year = state.academicYears.find((y) => y.id === sem?.academicYearId);
  const pos = state.programOutcomes.filter((x) => x.courseId === cid).sort((a, b) => a.sortOrder - b.sortOrder);
  const maps = state.coPoMappings.filter((m) => m.courseId === cid);
  const papers = state.questionPapers.filter((q) => q.courseId === cid);
  const assignments = state.assignments.filter((a) => a.courseId === cid && a.state !== "draft" && a.mode !== "remedial");
  const remedial = state.assignments.filter((a) => a.courseId === cid && a.mode === "remedial");
  const rubrics = state.rubrics.filter((r) => r.courseId === cid);
  const tests = state.tests.filter((t) => t.courseId === cid);
  const actions = state.attainmentActions.filter((a) => a.courseId === cid);
  const coCode = (id: string) => cos.find((c) => c.id === id)?.code ?? "?";

  const build: Record<string, () => CourseFileSection> = {
    details: () => ({
      id: "details", title: "Course details", missing: [],
      blocks: [{ t: "table", head: ["Item", "Detail"], rows: [
        ["Course", `${course.name} (${course.code})`],
        ["Teacher", state.profile.fullName || "–"],
        ["Academic year, semester", `${year?.label ?? "–"}, ${sem?.name ?? "–"} semester from ${sem?.commencementDate ?? "–"}`],
        ["Semester number, year of study, section", `${course.semesterNumber}, ${course.yearOfStudy}${course.section ? `, ${course.section}` : ""}`],
        ["Type", course.courseType === "theory" ? "Theory" : course.courseType === "sessional" ? "Laboratory" : "Laboratory integrated"],
        ["Credits", `Theory ${course.theoryCredits ?? "–"}, lab ${course.labCredits ?? "–"}`],
        ["Marks", marksText(course)],
        ["Students enrolled", String(students.length)],
      ] }],
    }),
    syllabus: () => ({
      id: "syllabus", title: "Syllabus", missing: topics.length ? [] : ["No syllabus topics entered"],
      blocks: topics.length ? [{ t: "table", head: ["Module", "Topic", "Hours", "COs"], rows: topics.map((t) => [t.moduleName, t.title, String(t.lectureHours), t.coIds.map(coCode).join(", ")]) }] : [p("No syllabus topics entered.")],
    }),
    cos: () => ({
      id: "cos", title: "Course outcomes and Bloom's levels", missing: cos.length ? [] : ["No course outcomes entered"],
      blocks: cos.length ? [{ t: "table", head: ["CO", "Statement", "Bloom's level", "Target level"], rows: cos.map((c) => [c.code, c.statement, String(c.bloomLevel), String(c.targetLevel)]) }] : [p("No course outcomes entered.")],
    }),
    copo: () => {
      const ok = cos.length > 0 && pos.length > 0 && maps.length > 0;
      return {
        id: "copo", title: "CO–PO and PSO matrix", missing: ok ? [] : ["CO–PO mapping not completed"],
        blocks: ok ? [{ t: "table", head: ["CO", ...pos.map((x) => x.code)], rows: cos.map((c) => [c.code, ...pos.map((x) => String(maps.find((m) => m.coId === c.id && m.poId === x.id)?.strength ?? "–"))]) }] : [p("CO–PO mapping not completed.")],
      };
    },
    "lesson-plan": () => {
      const plan = topics.length ? lessonPlan(topics, sessions, course.weeklySchedule, sem?.commencementDate ?? "") : [];
      const rows = plan.flatMap((tp) => tp.rows.map((r) => [tp.topic.title, `${r.n} of ${r.of}`, r.planned ? `${r.planned.date} ${r.planned.time}` : "–", r.actual ? `${r.actual.date} ${r.actual.time}` : "–"]));
      const missing: string[] = [];
      if (!topics.length) missing.push("No lesson plan: syllabus not entered");
      else if (!sessions.length) missing.push("No classes recorded in Attendance, so actual dates are empty");
      return { id: "lesson-plan", title: "Lesson plan with actual dates", missing, blocks: rows.length ? [{ t: "table", head: ["Topic", "Lecture", "Planned", "Actual"], rows }] : [p("No lesson plan yet.")] };
    },
    timetable: () => ({
      id: "timetable", title: "Timetable", missing: course.weeklySchedule.length ? [] : ["No weekly timetable entered"],
      blocks: course.weeklySchedule.length ? [{ t: "table", head: ["Day", "From", "To", "Room"], rows: course.weeklySchedule.map((s) => [s.day, s.startTime, s.endTime, s.room || "–"]) }] : [p("No weekly timetable entered.")],
    }),
    attendance: () => {
      const rows = students.map((s) => {
        const mine = state.attendanceEntries.filter((e) => e.studentId === s.id && sessions.some((x) => x.id === e.sessionId));
        const present = mine.filter((e) => e.present).length;
        return [s.instituteRollNo, s.name, `${present}/${sessions.length}`, sessions.length ? `${num((present * 100) / sessions.length, 1)}%` : "–"];
      });
      return { id: "attendance", title: "Attendance summary", missing: sessions.length ? [] : ["No attendance recorded"], blocks: [p(`${sessions.length} classes held, ${students.length} students.`), ...(rows.length && sessions.length ? [{ t: "table", head: ["Roll no.", "Name", "Present", "Percent"], rows } as Block] : [])] };
    },
    papers: () => {
      const external = rubrics.some((r) => r.kind === "external" && r.examItems.length > 0);
      const blocks: Block[] = [];
      for (const q of papers) {
        const b = blueprint(q, cos);
        blocks.push(p(`${q.name}: ${q.questions.length} questions, ${b.total} marks. LOCQ ${b.share.LOCQ}%, IOCQ ${b.share.IOCQ}%, HOCQ ${b.share.HOCQ}%.`));
        blocks.push({ t: "table", head: ["CO", "LOCQ", "IOCQ", "HOCQ", "Total", "Share"], rows: b.rows.map((r) => [r.co.code, String(r.LOCQ), String(r.IOCQ), String(r.HOCQ), String(r.total), `${r.pct}%`]) });
      }
      const missing: string[] = [];
      if (!papers.length) missing.push("No tagged question paper prepared");
      if (!external) missing.push("No end-semester question paper entered (CO-tagged items)");
      return { id: "papers", title: "Question papers with blueprints", missing, blocks: blocks.length ? blocks : [p("No tagged question paper prepared.")] };
    },
    assignments: () => ({
      id: "assignments", title: "Assignment sets", missing: assignments.length ? [] : ["No assignment set given"],
      blocks: assignments.length ? [{ t: "table", head: ["Title", "Type", "Due", "Questions", "Marks"], rows: assignments.map((a) => [a.title, a.mode, a.dueAt ? a.dueAt.slice(0, 10) : "–", String(a.questions.length), String(a.questions.reduce((n, x) => n + x.marks, 0))]) }] : [p("No assignment set given.")],
    }),
    rubrics: () => ({
      id: "rubrics", title: "Evaluation rubrics", missing: rubrics.length ? [] : ["No evaluation rubrics defined"],
      blocks: rubrics.length ? [{ t: "table", head: ["Rubric", "Kind", "Part", "Full marks", "Source"], rows: rubrics.map((r) => [r.name, r.kind, r.tab, String(r.fullMarks), r.source]) }] : [p("No evaluation rubrics defined.")],
    }),
    marks: () => {
      const blocks: Block[] = [];
      for (const t of tests.filter((x) => !x.forStudentIds)) {
        const rows = t.items.map((it) => {
          const m = state.testMarks.filter((x) => x.testId === t.id && x.itemId === it.id);
          const avg = m.length ? m.reduce((n, x) => n + x.marksObtained, 0) / m.length : null;
          return [it.label, coCode(it.coId), `BL${it.bloomLevel}`, String(it.marks), num(avg), m.length ? `${num((m.filter((x) => x.marksObtained >= it.marks * 0.5).length * 100) / m.length, 0)}%` : "–"];
        });
        blocks.push(p(`${t.name} (${t.date}), full marks ${t.fullMarks}.`));
        if (rows.length) blocks.push({ t: "table", head: ["Question", "CO", "Bloom", "Marks", "Average", "Scored 50%+"], rows });
      }
      return { id: "marks", title: "Question-wise marks summaries", missing: tests.length ? [] : ["No tests recorded"], blocks: blocks.length ? blocks : [p("No tests recorded.")] };
    },
    attainment: () => {
      const r = computeAttainment(state, course);
      const missing = r.evidenceCount ? [] : ["No marks to compute CO attainment from"];
      const blocks: Block[] = [{ t: "table", head: ["CO", "Internal", "External", "Direct", "Indirect", "Final", "Target", "Met"], rows: r.cos.map((c) => [c.co.code, num(c.internal), num(c.external), num(c.direct), num(c.indirect), num(c.final), String(c.target), c.met == null ? "–" : c.met ? "Yes" : "No"]) }];
      if (r.pos.length) blocks.push({ t: "table", head: ["PO / PSO", "Attainment", "Mapped COs"], rows: r.pos.map((x) => [x.po.code, num(x.value), String(x.mappedCos)]) });
      if (actions.length) { blocks.push(p("Actions taken on weak COs")); blocks.push({ t: "table", head: ["CO", "Finding", "Action", "Owner", "Status", "Result"], rows: actions.map((a) => [coCode(a.coId), a.finding, a.action, a.owner, a.status, a.result]) }); }
      return { id: "attainment", title: "CO attainment sheets", missing, blocks };
    },
    gaps: () => ({ id: "gaps", title: "Gap analysis and action register", missing: ["Gap analysis: not available yet"], notYet: true, blocks: [p("Not available yet. This section fills in when the gap analysis is built.")] }),
    remedial: () => ({
      id: "remedial", title: "Remedial work and its results", missing: [], notYet: !remedial.length,
      blocks: remedial.length ? [{ t: "table", head: ["Remedial set", "Due", "State", "Questions"], rows: remedial.map((a) => [a.title, a.dueAt ? a.dueAt.slice(0, 10) : "–", a.state, String(a.questions.length)]) }] : [p("No remedial work was set.")],
    }),
    scripts: () => ({ id: "scripts", title: "Sample answer scripts", missing: ["Scanned answer scripts: not available yet"], notYet: true, blocks: [p("Not available yet. Scanned sample scripts will appear here once script scanning is built.")] }),
  };
  const known = order.filter((id) => build[id]);
  const rest = DEFAULT_SECTION_ORDER.filter((id) => !known.includes(id));
  return [...known, ...rest].map((id) => build[id]!());
}

/** Items to complete before export (CF-3), grouped by section; "not available yet" items are listed apart. */
export function courseFileMissing(sections: CourseFileSection[]): { todo: { section: string; item: string }[]; later: { section: string; item: string }[] } {
  const todo: { section: string; item: string }[] = [];
  const later: { section: string; item: string }[] = [];
  for (const s of sections) for (const item of s.missing) (s.notYet ? later : todo).push({ section: s.title, item });
  return { todo, later };
}

/** One PDF with a bookmark for each section (CF-1). */
export async function courseFilePdf(sections: CourseFileSection[], course: Course, teacher: string, covers: CoverPage[] = [], institute: { name: string; universityName: string; address: string; logo?: string | null } | null = null): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const W = 210, M = 15, H = 297;
  let y = 0;
  const wrap = (s: string, w: number, size: number) => { doc.setFontSize(size); return doc.splitTextToSize(s, w) as string[]; };
  const ensure = (h: number) => { if (y + h > H - M) { doc.addPage(); y = M; } };
  // The institute's own cover pages come first (CF-2).
  for (const c of covers) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(20);
    doc.text(wrap(c.title, W - 2 * M, 20), W / 2, 80, { align: "center" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(12);
    doc.text(wrap(c.text, W - 2 * M, 12), W / 2, 110, { align: "center" });
    doc.addPage();
  }
  if (institute?.logo) { try { doc.addImage(institute.logo, institute.logo.includes("image/png") ? "PNG" : "JPEG", W / 2 - 15, 20, 30, 30); } catch { /* a bad logo never blocks the file */ } }
  if (institute?.name) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.text(wrap(institute.name, W - 2 * M, 16), W / 2, 62, { align: "center" });
    doc.setFont("helvetica", "normal"); doc.setFontSize(10.5);
    const sub = [institute.universityName ? `Affiliated to ${institute.universityName}` : "", institute.address].filter(Boolean);
    if (sub.length) doc.text(sub.flatMap((t) => wrap(t, W - 2 * M, 10.5)), W / 2, 72, { align: "center" });
  }
  doc.setFont("helvetica", "bold"); doc.setFontSize(20);
  doc.text("Course file", W / 2, 90, { align: "center" });
  doc.setFontSize(14); doc.text(`${course.name} (${course.code})`, W / 2, 105, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(11);
  doc.text(teacher || "", W / 2, 116, { align: "center" });
  doc.text(`Compiled ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`, W / 2, 124, { align: "center" });
  for (const [i, s] of sections.entries()) {
    doc.addPage(); y = M;
    doc.outline.add(null, `${i + 1}. ${s.title}`, { pageNumber: doc.getNumberOfPages() });
    doc.setFont("helvetica", "bold"); doc.setFontSize(15); doc.text(`${i + 1}. ${s.title}`, M, y + 6); y += 14;
    for (const b of s.blocks) {
      if (b.t === "p") {
        doc.setFont("helvetica", "normal"); const lines = wrap(b.text, W - 2 * M, 10.5);
        for (const l of lines) { ensure(6); doc.text(l, M, y); y += 5.2; }
        y += 3;
      } else {
        const cols = b.head.length, cw = (W - 2 * M) / cols;
        const row = (cells: string[], bold: boolean) => {
          doc.setFont("helvetica", bold ? "bold" : "normal");
          const wrapped = cells.map((c) => wrap(String(c), cw - 2, 9));
          const h = Math.max(...wrapped.map((l) => l.length)) * 4.2 + 2.5;
          ensure(h);
          if (bold) { doc.setFillColor(235, 235, 235); doc.rect(M, y - 4, W - 2 * M, h, "F"); }
          wrapped.forEach((l, k) => doc.text(l, M + k * cw + 1, y));
          doc.setDrawColor(210); doc.line(M, y - 4 + h, W - M, y - 4 + h);
          y += h;
        };
        row(b.head, true);
        for (const r of b.rows) row(r, false);
        y += 4;
      }
    }
  }
  return doc.output("blob");
}

/** "Theory: internal 40, external 60; laboratory: internal 25, external 25" - what the course's marks are for, by course type. */
export function marksText(course: { courseType: "theory" | "sessional" | "integrated"; internalFullMarks?: number; externalFullMarks?: number; labInternalFullMarks?: number; labExternalFullMarks?: number }): string {
  const pair = (i?: number, e?: number) => `internal ${i ?? "–"}, external ${e ?? "–"}`;
  if (course.courseType === "sessional") return `Laboratory: ${pair(course.internalFullMarks, course.externalFullMarks)}`;
  if (course.courseType === "integrated") return `Theory: ${pair(course.internalFullMarks, course.externalFullMarks)}; laboratory: ${pair(course.labInternalFullMarks ?? course.internalFullMarks, course.labExternalFullMarks ?? course.externalFullMarks)}`;
  return `Theory: ${pair(course.internalFullMarks, course.externalFullMarks)}`;
}
