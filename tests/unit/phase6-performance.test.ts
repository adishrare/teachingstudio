import { describe, expect, it } from "vitest";
import { EMPTY_WORKSPACE } from "../../src/lib/sync/workspace-sync";
import type { CAResponse, CASession, Course, QuestionItem, WorkspaceState } from "../../src/lib/store";
import {
  answers,
  auc,
  classesRemaining,
  classView,
  distribution,
  possibleGuessing,
  profileFor,
  skillRatings,
  studentSummaries,
  teachingView,
  theilSen,
} from "../../src/lib/performance";

const course: Course = {
  id: "c1",
  semesterId: "sem",
  name: "DSP",
  code: "EC501",
  semesterNumber: 5,
  yearOfStudy: 3,
  courseType: "theory",
  weeklySchedule: [
    { day: "Mon", startTime: "10:00", endTime: "11:00", room: "" },
    { day: "Wed", startTime: "10:00", endTime: "11:00", room: "" },
  ],
  internalFullMarks: 30,
  externalFullMarks: 70,
};

const q = (id: string, coId: string, bloom: 1 | 2 | 3 | 4 | 5 | 6 = 3): QuestionItem => ({
  id,
  courseId: "c1",
  coId,
  text: id,
  options: ["a", "b", "c", "d"],
  correctIndex: 0,
  explanation: "",
  bloomLevel: bloom,
  verb: "apply",
  marks: 1,
  timeSec: 60,
  status: "approved",
  createdBy: "teacher",
});

/**
 * 10 students, 5 sessions of 4 questions (2 on CO1, 2 on CO2).
 * s1 answers fast and right; s2 fast and wrong; s3 slow and right; s4 slow and wrong; others average.
 */
function world(): WorkspaceState {
  const students = Array.from({ length: 10 }, (_, i) => ({
    id: `s${i + 1}`,
    courseId: "c1",
    name: `Student ${i + 1}`,
    instituteRollNo: `R${i + 1}`,
    universityRollNo: `U${i + 1}`,
    email: "",
  }));
  const questions: QuestionItem[] = [];
  const sessions: CASession[] = [];
  const responses: CAResponse[] = [];
  for (let k = 0; k < 5; k++) {
    const qids = [`q${k}a`, `q${k}b`, `q${k}c`, `q${k}d`];
    questions.push(q(qids[0]!, "co1"), q(qids[1]!, "co1", 2), q(qids[2]!, "co2", 5), q(qids[3]!, "co2", 4));
    sessions.push({
      id: `ca${k}`,
      courseId: "c1",
      title: `Quiz ${k + 1}`,
      date: `2026-08-0${k + 1}`,
      mode: "theory",
      topicIds: [],
      questionIds: qids,
      state: "completed",
      defaultTimeSec: 60,
      qrRotationSec: 10,
      negativeMarking: false,
      autoAttendance: true,
      currentQuestionIndex: 0,
    });
    for (const st of students) {
      const n = Number(st.id.slice(1));
      qids.forEach((qid, j) => {
        const time = n === 1 || n === 2 ? 8000 + j * 300 : n === 3 || n === 4 ? 40000 + j * 300 : 15000 + n * 700 + j * 200;
        // CO1 accuracy rises across sessions for "average" students (k ≥ 2 → correct)
        const avgCorrect = j < 2 ? k >= 2 || n % 2 === 0 : n % 3 !== 0;
        const correct = n === 1 || n === 3 ? true : n === 2 || n === 4 ? j === 0 && k === 0 : avgCorrect;
        responses.push({
          id: `${st.id}-${qid}`,
          sessionId: `ca${k}`,
          questionId: qid,
          studentId: st.id,
          selectedOption: correct ? 0 : 1,
          isCorrect: correct,
          marks: correct ? 1 : 0,
          noResponse: false,
          responseTimeMs: time,
          timeSource: "device",
          nonce: `${st.id}${qid}`,
        });
      });
    }
  }
  const attSessions = Array.from({ length: 4 }, (_, i) => ({ id: `att${i}`, courseId: "c1", sessionDate: `2026-08-0${i + 1}`, sessionTime: "10:00" }));
  return {
    ...EMPTY_WORKSPACE,
    courses: [course],
    semesters: [{ id: "sem", academicYearId: "ay", name: "Odd", commencementDate: "2026-07-06", durationWeeks: 10, status: "active" }],
    students,
    courseOutcomes: [
      { id: "co1", courseId: "c1", code: "CO1", statement: "", bloomLevel: 3, targetLevel: 2 },
      { id: "co2", courseId: "c1", code: "CO2", statement: "", bloomLevel: 5, targetLevel: 2 },
    ],
    questions,
    caSessions: sessions,
    caResponses: responses,
    attendanceSessions: attSessions,
    // s4 present at 1 of 4 → 25%
    attendanceEntries: students.flatMap((st) =>
      attSessions.map((a, i) => ({ id: `${st.id}${a.id}`, sessionId: a.id, studentId: st.id, present: st.id === "s4" ? i === 0 : true, remark: "", remarkVisibleToStudent: false, remarkSource: "user" as const })),
    ),
    topics: [
      { id: "t1", courseId: "c1", moduleName: "M1", title: "A", lectureHours: 4, sortOrder: 1, coIds: [], actualDate: "2026-07-20" },
      { id: "t2", courseId: "c1", moduleName: "M1", title: "B", lectureHours: 6, sortOrder: 2, coIds: [] },
      { id: "t3", courseId: "c1", moduleName: "M2", title: "C", lectureHours: 10, sortOrder: 3, coIds: [] },
    ],
  };
}

describe("PT-10: distributions", () => {
  it("mean, SD, variance, quartiles and 10-point bins", () => {
    const d = distribution([10, 20, 30, 40, 100])!;
    expect(d).toMatchObject({ n: 5, mean: 40, p25: 20, p50: 30, p75: 40 });
    expect(d.variance).toBe(1000);
    expect(d.sd).toBe(31.6);
    expect(d.bins).toEqual([0, 1, 1, 1, 1, 0, 0, 0, 0, 1]);
    expect(distribution([])).toBeNull();
  });
});

describe("PT-2 to PT-5: one student", () => {
  it("rolling CA mean, slow/fast labels, low attendance and at risk", () => {
    const s = studentSummaries(world(), course);
    const by = (id: string) => s.find((x) => x.student.id === id)!;
    expect(by("s1").caRolling).toEqual({ mean: 100, status: "fast" });
    expect(by("s1").labels).toContain("Fast learner (CA)");
    expect(by("s4").caRolling.status).toBe("slow");
    expect(by("s4").attendance).toBe(25);
    expect(by("s4").labels).toEqual(["Slow learner (CA)", "Low attendance", "At risk"]);
    expect(by("s1").byCo.co1).toBe(100);
    expect(by("s3").byBloom[5]).toBe(100);
  });
});

describe("PT-11 to PT-13: the class", () => {
  it("heat map rows, CO levels by the 3.18 rule, and lists", () => {
    const v = classView(world(), course);
    expect(v.heat).toHaveLength(10);
    expect(v.coLevels.map((c) => c.label).sort()).toEqual(["CO1", "CO2"]);
    for (const c of v.coLevels) expect(c.level).toBeGreaterThanOrEqual(0);
    expect(v.lists["At risk"]!.map((s) => s.id)).toEqual(["s4"]);
    expect(v.lists["Slow learners"]!.map((s) => s.id)).toContain("s2");
    expect(v.components.find((c) => c.key === "ca")!.dist!.n).toBe(10);
  });
});

describe("PT-15: syllabus coverage", () => {
  it("counts the timetabled classes left and says whether the course is on track", () => {
    const ws = world();
    // Semester 6 Jul + 10 weeks → ends 14 Sep. From Mon 31 Aug: Mon/Wed × 2 weeks = 4 classes.
    expect(classesRemaining(ws, course, new Date("2026-08-31T08:00:00"))).toBe(4);
    const t = teachingView(ws, course, new Date("2026-08-31T08:00:00"));
    expect(t.coverage).toMatchObject({ topicsDone: 1, topicsTotal: 3, hoursDone: 4, hoursRemaining: 16, classesRemaining: 4, status: "Behind by 12 classes" });
    expect(teachingView(ws, course, new Date("2026-07-06T08:00:00")).coverage.status).toBe("On track");
  });

  it("PT-19: band mix of assessed items against the year-3 norm", () => {
    const t = teachingView(world(), course);
    // Per session: BL3 + BL2 (CO1) and BL5 + BL4 (CO2) → LOCQ 25%, IOCQ 50%, HOCQ 25%
    expect(t.balance.map((b) => [b.band, b.pct, b.within])).toEqual([
      ["LOCQ", 25, true],
      ["IOCQ", 50, true],
      ["HOCQ", 25, true],
    ]);
    expect(t.totalAssessedMarks).toBe(20);
  });
});

describe("3.20.6 speed and accuracy profiles", () => {
  const all = answers(world(), "c1");

  it("RT-1: speed is standardised on the same question (negative = faster)", () => {
    const a1 = all.find((a) => a.studentId === "s1" && a.questionId === "q0a")!;
    const a3 = all.find((a) => a.studentId === "s3" && a.questionId === "q0a")!;
    expect(a1.z!).toBeLessThan(0);
    expect(a3.z!).toBeGreaterThan(0);
  });

  it("RT-3/RT-4: FC, FW, CC, CW with consistency, and not enough data", () => {
    expect(profileFor(all, "s1")).toMatchObject({ profile: "FC", consistent: true, answers: 20, sessions: 5 });
    expect(profileFor(all, "s2").profile).toBe("FW");
    expect(profileFor(all, "s3").profile).toBe("CC");
    expect(profileFor(all, "s4").profile).toBe("CW");
    const few = all.filter((a) => a.sessionIndex < 2);
    expect(profileFor(few, "s1")).toMatchObject({ profile: null, note: "Not enough data" });
  });

  it("RT-2: accuracy is smoothed toward the class mean", () => {
    const r = profileFor(all, "s1");
    expect(r.accuracyPct!).toBeLessThan(100);
    expect(r.accuracyPct!).toBeGreaterThan(85);
  });

  it("RT-5: answers under max(3 s, 10% of the limit) are possible rapid guesses", () => {
    expect(all.filter((a) => a.rapid)).toHaveLength(0); // limit 60 s → cut 6 s; fastest is 8 s
    const ws = world();
    ws.caResponses = ws.caResponses.map((r) => (r.studentId === "s2" ? { ...r, responseTimeMs: 2000 } : r));
    const g = possibleGuessing(answers(ws, "c1"));
    expect(g).toEqual([{ studentId: "s2", rapid: 20, answers: 20 }]);
  });
});

describe("3.20.7 models", () => {
  it("ML-4: Theil–Sen reports a trend only when the 95% interval excludes zero", () => {
    expect(theilSen([40, 45, 52, 58, 63, 70])).toMatchObject({ direction: "rising", first: 40, last: 70 });
    expect(theilSen([70, 64, 60, 52, 48, 41])!.direction).toBe("falling");
    expect(theilSen([50, 70, 40, 65, 45, 60])!.direction).toBe("no clear trend");
    expect(theilSen([1, 2, 3])).toBeNull();
  });

  it("AUC: perfect, inverse and uninformative", () => {
    expect(auc([0.9, 0.8, 0.2, 0.1], [true, true, false, false])).toBe(1);
    expect(auc([0.1, 0.2, 0.8, 0.9], [true, true, false, false])).toBe(0);
    expect(auc([0.5, 0.5], [true, false])).toBe(0.5);
    expect(auc([0.5], [true])).toBeNull();
  });

  it("ML-1/ML-7: ratings separate strong and weak students; reliability is checked against a baseline", () => {
    const r = skillRatings(answers(world(), "c1"));
    expect(r.student.get("s1")!.get("co1")!).toBeGreaterThan(r.student.get("s4")!.get("co1")!);
    expect(r.quality.answers).toBeGreaterThan(50);
    expect(typeof r.quality.reliable).toBe("boolean");
  });
});
