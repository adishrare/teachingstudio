import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import type { Course, WorkspaceState } from "../../src/lib/store";
import { getSettings } from "../../src/lib/rubrics";
import { bandOf, diagnose, pearson, slope } from "../../src/lib/co-diagnosis";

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

// 20 students; Q1 is a remember question, Q2 an apply question, 10 marks each, both on CO1.
const SCORES: [number, number, number][] = [
  [2, 10, 10], // [how many students, Q1, Q2]
  [2, 9, 8],
  [4, 9, 4],
  [4, 9, 2],
  [2, 8, 1],
  [6, 4, 1],
];

function scenario(): WorkspaceState {
  const rows = SCORES.flatMap(([n, q1, q2]) => Array.from({ length: n }, () => [q1, q2] as const));
  const students = rows.map((_, i) => ({ id: `s${i + 1}`, courseId: "c1", name: `Student ${i + 1}`, instituteRollNo: `R${i + 1}`, universityRollNo: `U${i + 1}`, email: `s${i + 1}@x` }));
  const empty = { ...EMPTY_WORKSPACE, courses: [course] } as WorkspaceState;
  return {
    ...EMPTY_WORKSPACE,
    // The cut-offs in use: level 1 at 40%, level 2 at 50%, level 3 at 60% of students.
    attainmentSettings: [{ ...getSettings(empty, course), levelCutsPct: [40, 50, 60] }],
    courses: [course],
    students,
    courseOutcomes: [{ id: "co1", courseId: "c1", code: "CO1", statement: "Explain", bloomLevel: 2, targetLevel: 2 }],
    programOutcomes: [{ id: "po1", courseId: "c1", kind: "PO", code: "PO1", statement: "", sortOrder: 1 }],
    coPoMappings: [{ courseId: "c1", coId: "co1", poId: "po1", strength: 3 }],
    tests: [
      {
        id: "t1",
        courseId: "c1",
        name: "CT1",
        date: "2026-09-01",
        fullMarks: 20,
        tagged: true,
        items: [
          { id: "i1", label: "Q1", coId: "co1", bloomLevel: 1, verb: "define", marks: 10 },
          { id: "i2", label: "Q2", coId: "co1", bloomLevel: 3, verb: "apply", marks: 10 },
        ],
      },
    ],
    testMarks: rows.flatMap(([q1, q2], i) => [
      { testId: "t1", studentId: `s${i + 1}`, itemId: "i1", marksObtained: q1 },
      { testId: "t1", studentId: `s${i + 1}`, itemId: "i2", marksObtained: q2 },
    ]),
  } as WorkspaceState;
}

describe("CO diagnosis", () => {
  it("sets five bands against the threshold", () => {
    expect([39, 40, 59, 60, 74, 75, 89, 90].map((p) => bandOf(p, 60))).toEqual(["weak", "average", "average", "strong", "strong", "stronger", "stronger", "strongest"]);
  });

  it("finds the shortfall, the bands, and who is close behind", () => {
    const d = diagnose(scenario(), course);
    const co = d.cos[0]!;
    expect(co.level).toBe(1); // 8 of 20 reach 60%: level 1
    expect(co.required).toBe(3); // mapped at strength 3
    expect(co.lagging).toBe(true);
    expect(co.attained).toBe(8);
    expect(co.neededSharePct).toBe(60);
    expect(co.studentsNeeded).toBe(4); // 12 of 20 are needed
    expect(co.bands).toEqual({ weak: 6, average: 6, strong: 4, stronger: 2, strongest: 2 });
    const close = co.pictures.filter((p) => p.close);
    expect(close).toHaveLength(4); // 55%
    expect(co.pictures.filter((p) => p.far)).toHaveLength(8); // 45% and 25%
    expect(d.overall.bands.weak).toBe(6);
  });

  it("explains the lag: component, thinking level, hard questions", () => {
    const co = diagnose(scenario(), course).cos[0]!;
    expect(co.components[0]).toMatchObject({ component: "tests", sharePct: 40, contribution: 20 });
    expect(co.bloom).toEqual([{ level: 1, pct: 75 }, { level: 3, pct: 34 }]);
    expect(co.higherOrderGap).toBe(true);
    const q2 = co.items.find((i) => i.label.endsWith("Q2"))!;
    expect(q2.difficulty).toBe(0.34);
    expect(q2.discrimination).toBeGreaterThanOrEqual(0.3);
    expect(q2.verdict).toBe("concept");
    expect(co.trend.slope).toBeNull(); // one assessment only
  });

  it("proposes remedies for the near group first, then the far group, then the class", () => {
    const co = diagnose(scenario(), course).cos[0]!;
    expect(co.remedies.map((r) => r.id)).toEqual(["near", "far", "component", "bloom", "concept"]);
    expect(co.remedies[0]!.studentIds).toHaveLength(4);
    expect(co.remedies[0]!.detail).toMatch(/4 of the 4 more students/);
    expect(co.remedies[1]!.studentIds).toHaveLength(8);
  });

  it("marks the PO below its mapped strength and lists the students close behind", () => {
    const po = diagnose(scenario(), course).pos[0]!;
    expect(po).toMatchObject({ code: "PO1", required: 3, lagging: true, laggingCos: ["CO1"] });
    expect(po.priority).toHaveLength(4);
    expect(po.priority[0]).toMatchObject({ count: 1, cos: ["CO1"] });
  });

  it("says nothing when the CO reaches the level it is mapped at", () => {
    const s = scenario();
    s.coPoMappings = [{ courseId: "c1", coId: "co1", poId: "po1", strength: 1 }];
    const co = diagnose(s, course).cos[0]!;
    expect(co.lagging).toBe(false);
    expect(co.remedies).toEqual([]);
  });

  it("slope and correlation helpers", () => {
    expect(slope([50, 45, 40])).toBe(-5);
    expect(slope([50, 55])).toBeNull();
    const xs = Array.from({ length: 10 }, (_, i) => i);
    expect(pearson(xs, xs.map((x) => x * 2))).toBe(1);
    expect(pearson(xs.slice(0, 5), xs.slice(0, 5))).toBeNull();
  });
});
