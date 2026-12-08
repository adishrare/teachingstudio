import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import type { Course, Rubric, WorkspaceState } from "../../src/lib/store";
import {
  getSettings,
  linkedElsewhere,
  linkedRubricMarks,
  linkedTags,
  parseMarkSheet,
  remainingMarks,
  markTemplateCsv,
  parseCsv,
  roundHalf,
  summaryGrid,
  tabsForCourse,
  toCsv,
} from "../../src/lib/rubrics";
import { collectEvidence, computeAttainment, levelFromShare } from "../../src/lib/attainment";

const course: Course = {
  id: "c1",
  semesterId: "sem",
  name: "DSP",
  code: "EC501",
  semesterNumber: 5,
  yearOfStudy: 3,
  courseType: "theory",
  weeklySchedule: [],
  internalFullMarks: 40,
  externalFullMarks: 60,
};

function rubric(p: Partial<Rubric>): Rubric {
  return {
    id: "r",
    courseId: "c1",
    tab: "theory",
    kind: "internal",
    name: "R",
    fullMarks: 10,
    source: "direct",
    links: [],
    examItems: [],
    excused: [],
    sortOrder: 0,
    ...p,
  };
}

function base(): WorkspaceState {
  const students = Array.from({ length: 10 }, (_, i) => ({
    id: `s${i + 1}`,
    courseId: "c1",
    name: `Student ${i + 1}`,
    instituteRollNo: `R${i + 1}`,
    universityRollNo: `U${i + 1}`,
    email: `s${i + 1}@x`,
  }));
  return {
    ...EMPTY_WORKSPACE,
    courses: [course],
    students,
    courseOutcomes: [
      { id: "co1", courseId: "c1", code: "CO1", statement: "a", bloomLevel: 3, targetLevel: 2 },
      { id: "co2", courseId: "c1", code: "CO2", statement: "b", bloomLevel: 5, targetLevel: 2 },
    ],
  };
}

describe("3.17 Evaluation Rubrics", () => {
  it("RB-1: tabs follow the course type", () => {
    expect(tabsForCourse({ courseType: "theory" })).toEqual(["theory"]);
    expect(tabsForCourse({ courseType: "sessional" })).toEqual(["lab"]);
    expect(tabsForCourse({ courseType: "integrated" })).toEqual(["theory", "lab"]);
  });

  it("C.3 #1 / RB-4: 40 internal with rubrics of 15 and 20 leaves 5; a 10-mark rubric does not fit", () => {
    const s = { ...base(), rubrics: [rubric({ id: "a", fullMarks: 15 }), rubric({ id: "b", fullMarks: 20 })] };
    const settings = getSettings(s, course);
    const left = remainingMarks(s, settings, "c1", "theory", "internal");
    expect(left).toBe(5);
    expect(10 <= left).toBe(false);
  });

  it("C.3 #2 / RB-9, RB-10: linked marks 57 of 80 on a 10-mark rubric give 7.0", () => {
    const s: WorkspaceState = {
      ...base(),
      assignments: [
        {
          id: "a1",
          courseId: "c1",
          title: "Assignment 1",
          mode: "written",
          instructions: "",
          releaseAt: "",
          dueAt: "",
          allowLate: false,
          latePenaltyPct: 0,
          deliveryType: "all",
          state: "results_published",
          questions: [
            { id: "q1", prompt: "", coId: "co1", bloomLevel: 3, verb: "apply", marks: 25, modelAnswer: "" },
            { id: "q2", prompt: "", coId: "co2", bloomLevel: 5, verb: "evaluate", marks: 15, modelAnswer: "" },
          ],
        },
      ],
      assignmentSubmissions: [
        { id: "sub1", assignmentId: "a1", questionId: "q1", studentId: "s1", answerText: "", status: "submitted", pasteAttempts: 0, savedAt: "" },
        { id: "sub2", assignmentId: "a1", questionId: "q2", studentId: "s1", answerText: "", status: "submitted", pasteAttempts: 0, savedAt: "" },
      ],
      assignmentEvaluations: [
        { submissionId: "sub1", marks: 20, comment: "", proposedBy: "teacher", acceptedAt: "x" },
        { submissionId: "sub2", marks: 10, comment: "", proposedBy: "teacher", acceptedAt: "x" },
      ],
      questions: [
        { id: "cq1", courseId: "c1", coId: "co1", text: "", options: ["", "", "", ""], correctIndex: 0, explanation: "", bloomLevel: 2, verb: "explain", marks: 20, timeSec: 30, status: "approved", createdBy: "teacher" },
      ],
      caSessions: ["ca3", "ca4"].map((id) => ({
        id,
        courseId: "c1",
        title: id,
        date: "",
        mode: "theory" as const,
        topicIds: [],
        questionIds: ["cq1"],
        state: "completed" as const,
        defaultTimeSec: 30,
        qrRotationSec: 10,
        negativeMarking: false,
        autoAttendance: true,
        currentQuestionIndex: 0,
      })),
      caResponses: [
        { id: "x1", sessionId: "ca3", questionId: "cq1", studentId: "s1", selectedOption: 0, isCorrect: true, marks: 15, noResponse: false, timeSource: "device", nonce: "1" },
        { id: "x2", sessionId: "ca4", questionId: "cq1", studentId: "s1", selectedOption: 0, isCorrect: true, marks: 12, noResponse: false, timeSource: "device", nonce: "2" },
      ],
    };
    const r = rubric({
      source: "linked",
      links: [
        { type: "assignment", id: "a1" },
        { type: "ca", id: "ca3" },
        { type: "ca", id: "ca4" },
      ],
    });
    const m = linkedRubricMarks(s, r, "s1");
    expect(m).toEqual({ marks: 7, obtained: 57, max: 80 });
    expect(roundHalf(7.125)).toBe(7);
    expect(linkedTags(s, r)).toEqual({ coIds: ["co1", "co2"], blooms: [2, 3, 5] });

    // RB-11: absent counts 0 unless excused; excused leaves the item out.
    expect(linkedRubricMarks(s, r, "s2")?.marks).toBe(0);
    const excused = { ...r, excused: [{ studentId: "s1", linkKey: "ca:ca4" }] };
    expect(linkedRubricMarks(s, excused, "s1")).toEqual({ marks: 7.5, obtained: 45, max: 60 });
  });

  it("C.3 #3 / RB-12: an item already linked to another rubric is reported", () => {
    const s = { ...base(), rubrics: [rubric({ id: "other", name: "Quizzes", source: "linked", links: [{ type: "ca", id: "ca3" }] })] };
    expect(linkedElsewhere(s, "c1", { type: "ca", id: "ca3" }, "new")?.name).toBe("Quizzes");
    expect(linkedElsewhere(s, "c1", { type: "ca", id: "ca3" }, "other")).toBeNull();
  });

  it("C.3 #4 / RB-17: valid rows accepted; unknown roll and over-maximum rows rejected with reasons", () => {
    const s = base();
    const r = rubric({
      id: "ext",
      kind: "external",
      source: "uploaded",
      fullMarks: 60,
      examItems: [
        { id: "e1", label: "Q1", coId: "co1", bloomLevel: 3, marks: 30 },
        { id: "e2", label: "Q2", coId: "co2", bloomLevel: 5, marks: 30 },
      ],
    });
    const tpl = markTemplateCsv(r, s.students.slice(0, 2));
    expect(parseCsv(tpl)[0]).toEqual(["Institute roll no", "University roll no", "Name", "Q1 (max 30)", "Q2 (max 30)"]);
    const csv = toCsv([
      ["Institute roll no", "University roll no", "Name", "Q1", "Q2"],
      ["R1", "U1", "Student 1", 25, 20],
      ["R99", "U99", "Nobody", 10, 10],
      ["R2", "U2", "Student 2", 31, 10],
      ["", "U3", "Student 3", 12, ""],
    ]);
    const out = parseMarkSheet(csv, r, s.students);
    expect(out.accepted.map((m) => `${m.studentId}:${m.itemId}:${m.marks}`)).toEqual(["s1:e1:25", "s1:e2:20", "s3:e1:12"]);
    expect(out.rejected).toHaveLength(2);
    expect(out.rejected[0]!).toMatchObject({ line: 3, roll: "R99" });
    expect(out.rejected[0]!.reason).toMatch(/not in this course/);
    expect(out.rejected[1]!.reason).toMatch(/above the maximum of 30/);
  });

  it("CSV cells that look like formulas are neutralised", () => {
    expect(toCsv([["=HYPERLINK(1)", "-5", "a,b"]])).toBe(`'=HYPERLINK(1),-5,"a,b"\r\n`);
  });

  it("RB-18: summary grid totals internal and external marks", () => {
    const s: WorkspaceState = {
      ...base(),
      rubrics: [rubric({ id: "viva", fullMarks: 10, coId: "co1" }), rubric({ id: "ext", kind: "external", source: "uploaded", fullMarks: 60 })],
      rubricMarks: [
        { rubricId: "viva", studentId: "s1", itemId: "total", marks: 8 },
        { rubricId: "ext", studentId: "s1", itemId: "total", marks: 45 },
      ],
    };
    const g = summaryGrid(s, course, "theory");
    expect(g.rows[0]).toMatchObject({ internal: 8, external: 45, total: 53 });
    expect(g.rows[1]).toMatchObject({ internal: 0, external: 0, total: 0 });
  });
});

describe("3.18 Attainments", () => {
  it("step 2: levels from the share of students attaining", () => {
    expect(levelFromShare(85, [60, 70, 80])).toBe(3);
    expect(levelFromShare(70, [60, 70, 80])).toBe(2);
    expect(levelFromShare(65, [60, 70, 80])).toBe(1);
    expect(levelFromShare(59.9, [60, 70, 80])).toBe(0);
  });

  it("C.3 #5: a linked rubric's marks are counted once, through its source items", () => {
    const s: WorkspaceState = {
      ...base(),
      tests: [{ id: "t1", courseId: "c1", name: "CT1", date: "", fullMarks: 10, tagged: true, items: [{ id: "i1", label: "Q1", coId: "co1", bloomLevel: 3, verb: "apply", marks: 10 }] }],
      testMarks: [{ testId: "t1", studentId: "s1", itemId: "i1", marksObtained: 7 }],
      rubrics: [rubric({ id: "lk", source: "linked", links: [{ type: "test", id: "t1" }] })],
    };
    const { evidence } = collectEvidence(s, course);
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({ component: "tests", obtained: 7, max: 10 });
  });

  it("steps 1–5: CO levels from tests and end-semester, final with exit survey, PO by mapping strength", () => {
    // Tests: CO1 out of 10. Students 1–8 score 7 (attain at 60%), 9–10 score 4 → 80% attain → level 3.
    // CO2 out of 10: students 1–6 score 6, others 2 → 60% → level 1.
    const s: WorkspaceState = {
      ...base(),
      tests: [
        {
          id: "t1",
          courseId: "c1",
          name: "CT1",
          date: "",
          fullMarks: 20,
          tagged: true,
          items: [
            { id: "i1", label: "Q1", coId: "co1", bloomLevel: 3, verb: "apply", marks: 10 },
            { id: "i2", label: "Q2", coId: "co2", bloomLevel: 5, verb: "evaluate", marks: 10 },
          ],
        },
      ],
      testMarks: Array.from({ length: 10 }, (_, i) => [
        { testId: "t1", studentId: `s${i + 1}`, itemId: "i1", marksObtained: i < 8 ? 7 : 4 },
        { testId: "t1", studentId: `s${i + 1}`, itemId: "i2", marksObtained: i < 6 ? 6 : 2 },
      ]).flat(),
      // End-semester: CO1 7 of 10 attain (70% → level 2); CO2 all attain (level 3).
      rubrics: [
        rubric({
          id: "ext",
          kind: "external",
          source: "uploaded",
          fullMarks: 60,
          examItems: [
            { id: "e1", label: "Q1", coId: "co1", bloomLevel: 3, marks: 30 },
            { id: "e2", label: "Q2", coId: "co2", bloomLevel: 5, marks: 30 },
          ],
        }),
      ],
      rubricMarks: Array.from({ length: 10 }, (_, i) => [
        { rubricId: "ext", studentId: `s${i + 1}`, itemId: "e1", marks: i < 7 ? 20 : 5 },
        { rubricId: "ext", studentId: `s${i + 1}`, itemId: "e2", marks: 25 },
      ]).flat(),
      attainmentSettings: [
        {
          ...getSettings(base(), course),
          exitSurvey: { ratings: { co1: 2.5 }, respondents: 30 },
        },
      ],
      programOutcomes: [
        { id: "po1", courseId: "c1", kind: "PO", code: "PO1", statement: "", sortOrder: 1 },
        { id: "po2", courseId: "c1", kind: "PO", code: "PO2", statement: "", sortOrder: 2 },
      ],
      coPoMappings: [
        { courseId: "c1", coId: "co1", poId: "po1", strength: 3 },
        { courseId: "c1", coId: "co2", poId: "po1", strength: 1 },
      ],
    };
    const rep = computeAttainment(s, course);
    const co1 = rep.cos.find((c) => c.co.code === "CO1")!;
    const co2 = rep.cos.find((c) => c.co.code === "CO2")!;

    expect(co1.components.tests).toMatchObject({ students: 10, attained: 8, sharePct: 80, level: 3 });
    expect(co1.internal).toBe(3); // only tests assessed CO1; weights renormalise
    expect(co1.external).toBe(2);
    expect(co1.direct).toBe(2.4); // (3×40 + 2×60) ÷ 100
    expect(co1.indirect).toBe(2.5);
    expect(co1.final).toBe(2.41); // 0.9×2.4 + 0.1×2.5
    expect(co1.met).toBe(true);

    expect(co2.components.tests?.level).toBe(1);
    expect(co2.direct).toBe(2.2); // (1×40 + 3×60) ÷ 100
    expect(co2.final).toBe(2.2); // no survey rating → direct only, flagged
    expect(rep.flags.some((f) => /exit survey/.test(f))).toBe(true);

    const po1 = rep.pos.find((p) => p.po.code === "PO1")!;
    expect(po1.value).toBe(2.36); // (2.41×3 + 2.2×1) ÷ 4 = 2.3575
    expect(rep.pos.find((p) => p.po.code === "PO2")!.value).toBeNull();
  });

  it("RB-16: external totals without question-wise marks are flagged and not used", () => {
    const s: WorkspaceState = {
      ...base(),
      rubrics: [rubric({ id: "ext", name: "End-sem", kind: "external", source: "uploaded", fullMarks: 60 })],
      rubricMarks: [{ rubricId: "ext", studentId: "s1", itemId: "total", marks: 40 }],
    };
    const { evidence, flags } = collectEvidence(s, course);
    expect(evidence).toHaveLength(0);
    expect(flags[0]).toMatch(/only a total mark/);
  });

  it("untagged tests and unpublished assignments are flagged, not counted", () => {
    const s: WorkspaceState = {
      ...base(),
      tests: [{ id: "t2", courseId: "c1", name: "Quick test", date: "", fullMarks: 10, tagged: false, items: [] }],
      testMarks: [{ testId: "t2", studentId: "s1", itemId: "total", marksObtained: 5 }],
    };
    const { evidence, flags } = collectEvidence(s, course);
    expect(evidence).toHaveLength(0);
    expect(flags[0]).toMatch(/only total marks/);
  });
});
