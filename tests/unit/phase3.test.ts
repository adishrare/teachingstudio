import { describe, expect, it } from "vitest";
import {
  computeQrTimeSlot,
  computeSessionAnalytics,
  generateCaQrToken,
  matchStudentsByRollList,
  matchStudentsByRollRange,
  shuffleQuestionOptions,
  verifyCaQrToken,
} from "../../src/lib/continuous-assessment";
import type { QuestionItem, StudentRecord } from "../../src/lib/store";

describe("Phase 3: Continuous Assessment (3.15)", () => {
  it("SEC-20 / CA-32: generates and verifies HMAC-SHA-256 rotating QR tokens within current/previous window", async () => {
    const secret = "test-secret";
    const sessionId = "sess-1";
    const nowMs = 1_700_000_000_000;
    const slot = computeQrTimeSlot(nowMs, 10);
    const token = await generateCaQrToken(secret, sessionId, 0, slot);

    expect(token).toHaveLength(16);

    // Valid in current window
    const resCurrent = await verifyCaQrToken(secret, sessionId, 0, token, nowMs, 10);
    expect(resCurrent.valid).toBe(true);

    // Valid in next window (previous slot grace, CA-32)
    const resPrev = await verifyCaQrToken(secret, sessionId, 0, token, nowMs + 10_000, 10);
    expect(resPrev.valid).toBe(true);

    // Expired after 2 windows
    const resExpired = await verifyCaQrToken(secret, sessionId, 0, token, nowMs + 25_000, 10);
    expect(resExpired.valid).toBe(false);

    // Wrong question index rejected
    const resWrongQ = await verifyCaQrToken(secret, sessionId, 1, token, nowMs, 10);
    expect(resWrongQ.valid).toBe(false);
  });

  it("CA-14: shuffles options while preserving the correct answer text", () => {
    const q: QuestionItem = {
      id: "q1",
      courseId: "c1",
      coId: "co1",
      text: "Sample question?",
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      correctIndex: 2,
      explanation: "Gamma is correct",
      bloomLevel: 2,
      verb: "explain",
      marks: 1,
      timeSec: 30,
      status: "draft",
      createdBy: "teacher",
    };
    const shuffled = shuffleQuestionOptions(q);
    expect(shuffled.status).toBe("approved");
    expect(shuffled.options[shuffled.correctIndex]).toBe("Gamma");
  });

  it("LG-3 / LG-4: matches students by roll-number range and roll-number list", () => {
    const students: StudentRecord[] = [
      { id: "s1", courseId: "c1", name: "A", instituteRollNo: "R001", universityRollNo: "U001", email: "a@institute.edu.in" },
      { id: "s2", courseId: "c1", name: "B", instituteRollNo: "R002", universityRollNo: "U002", email: "b@institute.edu.in" },
      { id: "s3", courseId: "c1", name: "C", instituteRollNo: "R003", universityRollNo: "U003", email: "c@institute.edu.in" },
    ];

    const ranged = matchStudentsByRollRange(students, "R001", "R002", "institute");
    expect(ranged.map((s) => s.id)).toEqual(["s1", "s2"]);

    const listed = matchStudentsByRollList(students, "R001, R003, R999", "institute");
    expect(listed.matched.map((s) => s.id)).toEqual(["s1", "s3"]);
    expect(listed.notFound).toEqual(["R999"]);
  });

  it("CA-42 / CA-44 / CA-48: computes session mean, facility flags, and remedial suggestions", () => {
    const q: QuestionItem = {
      id: "q1",
      courseId: "c1",
      coId: "co1",
      text: "Hard question",
      options: ["A", "B", "C", "D"],
      correctIndex: 0,
      explanation: "",
      bloomLevel: 3,
      verb: "calculate",
      marks: 1,
      timeSec: 30,
      status: "approved",
      createdBy: "teacher",
    };
    const sess = {
      id: "s1",
      courseId: "c1",
      title: "Test",
      date: "2026-07-15",
      mode: "theory" as const,
      topicIds: [],
      questionIds: ["q1"],
      state: "completed" as const,
      defaultTimeSec: 30,
      qrRotationSec: 10,
      negativeMarking: false,
      autoAttendance: true,
      currentQuestionIndex: 0,
    };
    const participants = [
      { sessionId: "s1", studentId: "st1", deviceId: "d1", joinedAt: "2026-07-15T10:00:00Z" },
      { sessionId: "s1", studentId: "st2", deviceId: "d2", joinedAt: "2026-07-15T10:00:00Z" },
    ];
    const responses = [
      { id: "r1", sessionId: "s1", questionId: "q1", studentId: "st1", selectedOption: 1, isCorrect: false, marks: 0, noResponse: false, responseTimeMs: 4200, timeSource: "device" as const, nonce: "n1" },
      { id: "r2", sessionId: "s1", questionId: "q1", studentId: "st2", selectedOption: 1, isCorrect: false, marks: 0, noResponse: false, responseTimeMs: 5800, timeSource: "device" as const, nonce: "n2" },
    ];
    const students: StudentRecord[] = [
      { id: "st1", courseId: "c1", name: "S1", instituteRollNo: "1", universityRollNo: "1", email: "1@institute.edu.in" },
      { id: "st2", courseId: "c1", name: "S2", instituteRollNo: "2", universityRollNo: "2", email: "2@institute.edu.in" },
    ];
    const cos = [{ id: "co1", courseId: "c1", code: "CO1", statement: "Test", bloomLevel: 3 as const, targetLevel: 2 }];

    const analytics = computeSessionAnalytics(sess, [q], participants, responses, [sess], responses, students, cos);
    expect(analytics.meanPct).toBe(0);
    expect(analytics.questionStats[0]?.flagged).toBe(true); // 0% facility < 20%
    expect(analytics.questionStats[0]?.medianResponseMs).toBe(5000);
    expect(analytics.remedialNeeded.length).toBeGreaterThan(0);
  });
});
