/**
 * Round-trip test of the app's data layer (src/lib/sync) against real PostgreSQL with all
 * migrations and RLS: build a workspace that touches every collection, save it, reload it,
 * edit and delete, and check that nothing is lost, altered or leaked to another teacher.
 * Runs only with TEST_DATABASE_URL (see roles-and-ca.test.ts).
 */
process.env.TZ = "Asia/Kolkata";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { types, type Client } from "pg";
import { freshDatabase } from "./fresh-db";
import { fakeSupabase } from "./fake-supabase";
import { EMPTY_WORKSPACE, loadWorkspaceFromSupabase, saveWorkspaceDiff } from "../../src/lib/sync/workspace-sync";
import type { WorkspaceState } from "../../src/lib/store";

// Return dates, timestamps and numerics as text, as PostgREST does in JSON.
types.setTypeParser(1082, (v) => v);
types.setTypeParser(1114, (v) => v);
types.setTypeParser(1184, (v) => v);

const URL = process.env.TEST_DATABASE_URL;
const d = URL ? describe : describe.skip;
const id = () => crypto.randomUUID();

let db: Client;
let dropDb: (() => Promise<void>) | undefined;
let teacherId: string;
let otherTeacherId: string;

function buildWorkspace(): WorkspaceState {
  const ay = id(), sem = id(), course = id(), s1 = id(), s2 = id(), co1 = id(), co2 = id();
  const topic = id(), attSess = id(), grp = id(), q1 = id(), ca = id(), test = id(), asg = id(), doc = id();
  const po1 = id(), pso1 = id(), rDirect = id(), rLinked = id(), rExt = id(), act = id();
  const mt = id(), m1 = id(), m2 = id(), m3 = id();
  return {
    ...structuredClone(EMPTY_WORKSPACE),
    academicYears: [{ id: ay, label: "2026-2027" }],
    semesters: [{ id: sem, academicYearId: ay, name: "Odd", commencementDate: "2026-07-15", durationWeeks: 18, status: "active" }],
    courses: [
      {
        id: course, semesterId: sem, name: "Digital Signal Processing", code: "EC501", semesterNumber: 5, yearOfStudy: 3,
        section: "A", courseType: "theory",
        weeklySchedule: [{ day: "Mon", startTime: "10:00", endTime: "11:00", room: "CB-304" }],
        internalFullMarks: 30, externalFullMarks: 70, theoryCredits: 3.5,
      },
    ],
    students: [
      { id: s1, courseId: course, name: "Anika Sen", instituteRollNo: "2251001", universityRollNo: "12500122001", email: "anika@institute.edu.in" },
      { id: s2, courseId: course, name: "Bodhi Roy", instituteRollNo: "2251002", universityRollNo: "12500122002", email: "bodhi@institute.edu.in", parentEmail: "parent@example.com" },
    ],
    courseOutcomes: [
      { id: co1, courseId: course, code: "CO1", statement: "Apply the z-transform", bloomLevel: 3, targetLevel: 2 },
      { id: co2, courseId: course, code: "CO2", statement: "Design FIR filters", bloomLevel: 6, targetLevel: 2 },
    ],
    syllabusDocs: [{ id: doc, courseId: course, fileName: "syllabus.pdf", fileType: "pdf", isScannedWarning: false, coNotApplicable: false, uploadedAt: "2026-07-01T04:30:00.000Z" }],
    topics: [{ id: topic, courseId: course, moduleName: "Module 1", title: "Z-transform and ROC", lectureHours: 4, sortOrder: 0, coIds: [co1], plannedDate: "2026-07-20", assessmentGiven: false }],
    attendanceSessions: [{ id: attSess, courseId: course, sessionDate: "2026-07-20", sessionTime: "10:00", topicIds: [topic] }],
    attendanceEntries: [
      { id: id(), sessionId: attSess, studentId: s1, present: true, remark: "", remarkVisibleToStudent: false, remarkSource: "user" },
      { id: id(), sessionId: attSess, studentId: s2, present: false, remark: "Medical", remarkVisibleToStudent: true, remarkSource: "user" },
    ],
    studentGroups: [{ id: grp, courseId: course, name: "Lab A", kind: "lab", studentIds: [s1, s2], labDay: "Tue", labTime: "14:00", room: "Lab 2", archived: false }],
    questions: [
      {
        id: q1, courseId: course, topicId: topic, coId: co1, text: "ROC of a right-sided sequence lies…",
        options: ["inside a circle", "outside a circle", "in a ring", "nowhere"], correctIndex: 1, explanation: "Right-sided ⇒ |z| > r",
        bloomLevel: 3, verb: "determine", marks: 1, timeSec: 30, status: "approved", createdBy: "teacher",
      },
    ],
    caSessions: [
      {
        id: ca, courseId: course, title: "Quiz 1", date: "2026-07-21", mode: "theory", topicIds: [topic], questionIds: [q1],
        state: "approved", defaultTimeSec: 30, qrRotationSec: 10, negativeMarking: false, autoAttendance: true, currentQuestionIndex: 0,
      },
    ],
    tests: [
      {
        id: test, courseId: course, name: "Class Test 1", date: "2026-08-10", fullMarks: 20, tagged: true,
        items: [{ id: "i1", label: "Q1", coId: co1, bloomLevel: 3, verb: "calculate", marks: 20 }],
      },
    ],
    testMarks: [
      { testId: test, studentId: s1, itemId: "i1", marksObtained: 17.5 },
      { testId: test, studentId: s2, itemId: "i1", marksObtained: 9 },
    ],
    assignments: [
      {
        id: asg, courseId: course, title: "Assignment 1", mode: "written", instructions: "Answer all", releaseAt: "2026-08-01T09:00",
        dueAt: "2026-08-15T23:59", allowLate: true, lateUntil: "2026-08-17T23:59", latePenaltyPct: 10, deliveryType: "all", state: "open",
        questions: [{ id: "aq1", prompt: "Derive the DTFT", coId: co2, bloomLevel: 4, verb: "derive", marks: 5, modelAnswer: "…" }],
      },
    ],
    assignmentSubmissions: [],
    assignmentEvaluations: [],
    programOutcomes: [
      { id: po1, courseId: course, kind: "PO", code: "PO1", statement: "Engineering knowledge", sortOrder: 1 },
      { id: pso1, courseId: course, kind: "PSO", code: "PSO1", statement: "Signal processing systems", sortOrder: 1 },
    ],
    coPoMappings: [
      { courseId: course, coId: co1, poId: po1, strength: 3 },
      { courseId: course, coId: co2, poId: pso1, strength: 2 },
    ],
    rubrics: [
      { id: rDirect, courseId: course, tab: "theory", kind: "internal", name: "Viva", fullMarks: 5, source: "direct", coId: co1, bloomLevel: 3, links: [], examItems: [], excused: [], sortOrder: 0 },
      { id: rLinked, courseId: course, tab: "theory", kind: "internal", name: "Class work", fullMarks: 10, source: "linked", links: [{ type: "ca", id: ca }, { type: "test", id: test }], examItems: [], excused: [{ studentId: s2, linkKey: `ca:${ca}` }], sortOrder: 1 },
      { id: rExt, courseId: course, tab: "theory", kind: "external", name: "End-semester exam", fullMarks: 70, source: "uploaded", links: [], examItems: [{ id: "e1", label: "Q1", coId: co1, bloomLevel: 3, marks: 35 }, { id: "e2", label: "Q2", coId: co2, bloomLevel: 6, marks: 35 }], excused: [], sortOrder: 2 },
    ],
    rubricMarks: [
      { rubricId: rDirect, studentId: s1, itemId: "total", marks: 4.5 },
      { rubricId: rExt, studentId: s1, itemId: "e1", marks: 30 },
      { rubricId: rExt, studentId: s1, itemId: "e2", marks: 22.5 },
    ],
    attainmentSettings: [
      {
        courseId: course, sectionFullMarks: { "theory:internal": 30, "theory:external": 70 }, publishedTabs: [], thresholdPct: 60,
        levelCutsPct: [60, 70, 80], weights: { ca: 25, tests: 40, assignments: 25, rubrics: 10 }, directWeightPct: 90,
        exitSurvey: { ratings: { [co1]: 2.4 }, respondents: 41 },
      },
    ],
    attainmentActions: [
      { id: act, courseId: course, coId: co2, finding: "CO2 below target", action: "Extra design tutorial", owner: "Dr Teacher", result: "", status: "open", createdAt: "2026-12-01T05:00:00.000Z" },
    ],
    materialTopics: [{ id: mt, courseId: course, title: "Tutorials", sortOrder: 1 }],
    materials: [
      {
        id: m1, courseId: course, kind: "file", title: "Z-transform slides", topicIds: [topic, mt],
        versions: [{ version: 1, storagePath: `${course}/${m1}/v1-z.pdf`, fileName: "z.pdf", mimeType: "application/pdf", size: 1234, uploadedAt: "2026-07-20T04:30:00.000Z", scanned: false, pageCount: 2 }],
        currentVersion: 1, visibility: "scheduled", visibleFrom: "2026-07-21T09:30", allowDownload: false, sortOrder: 1, createdAt: "2026-07-20T04:30:00.000Z",
      },
      { id: m2, courseId: course, kind: "link", title: "NPTEL lecture", topicIds: [], url: "https://nptel.ac.in/courses/117", versions: [], currentVersion: 0, visibility: "visible", allowDownload: true, sortOrder: 2, createdAt: "2026-07-20T04:31:00.000Z" },
      { id: m3, courseId: course, kind: "note", title: "ROC summary", topicIds: [topic], noteText: "ROC excludes poles; $|z|>r$.", versions: [], currentVersion: 0, visibility: "hidden", allowDownload: true, sortOrder: 3, createdAt: "2026-07-20T04:32:00.000Z" },
    ],
    materialTexts: [{ materialId: m1, version: 1, pages: ["Slide 1: Z-transform", "Slide 2: ROC"] }],
    trash: [
      {
        id: "bbbbbbbb-0000-4000-8000-000000000001", courseId: course, kind: "material_topic", label: "Material topic: Week 9",
        deletedAt: "2026-12-08T06:00:00.000Z", records: { materialTopics: [{ id: "mt9", courseId: course, title: "Week 9", sortOrder: 9 }] },
        links: { materialTopicId: "mt9", materialIds: [m2] }, files: ["c/old.pdf"],
      },
    ],
    profile: { ...structuredClone(EMPTY_WORKSPACE.profile), fullName: "Dr Teacher", email: "t1@institute.edu.in", department: "ECE", patents: "Patent A\nPatent B", guidingPhd: true, phdGuidanceDetails: "2 scholars", orcid: "0000-0001" },
  };
}

/** Compare collections ignoring order and fields that the server owns or formats. */
function normalise(ws: WorkspaceState) {
  const sortBy = (arr: any[], key: (x: any) => string) => [...arr].sort((a, b) => key(a).localeCompare(key(b)));
  return {
    academicYears: ws.academicYears,
    semesters: ws.semesters,
    courses: ws.courses,
    students: sortBy(ws.students, (x) => x.id),
    courseOutcomes: sortBy(ws.courseOutcomes, (x) => x.id),
    topics: ws.topics,
    attendanceSessions: ws.attendanceSessions,
    attendanceEntries: sortBy(ws.attendanceEntries.map(({ id: _i, ...r }) => r), (x) => x.studentId),
    studentGroups: ws.studentGroups.map((g) => ({ ...g, studentIds: [...g.studentIds].sort() })),
    questions: ws.questions,
    caSessions: ws.caSessions.map(({ questionEndsAtMs: _e, ...r }) => r),
    tests: ws.tests,
    testMarks: sortBy(ws.testMarks, (x) => x.studentId),
    assignments: ws.assignments,
    assignmentSubmissions: ws.assignmentSubmissions.map(({ savedAt: _s, ...r }) => r),
    assignmentEvaluations: ws.assignmentEvaluations,
    syllabusDocs: ws.syllabusDocs.map(({ uploadedAt: _u, ...r }) => r),
    programOutcomes: sortBy(ws.programOutcomes, (x) => x.code),
    coPoMappings: sortBy(ws.coPoMappings, (x) => x.coId + x.poId),
    rubrics: sortBy(ws.rubrics, (x) => x.name),
    rubricMarks: sortBy(ws.rubricMarks, (x) => x.rubricId + x.itemId),
    attainmentSettings: ws.attainmentSettings,
    attainmentActions: ws.attainmentActions.map(({ createdAt: _c, ...r }) => r),
    materialTopics: ws.materialTopics,
    materials: sortBy(ws.materials.map(({ createdAt: _c, ...r }) => ({ ...r, topicIds: [...r.topicIds].sort() })), (x) => x.title),
    materialTexts: ws.materialTexts,
    trash: ws.trash,
    profile: ws.profile,
  };
}

d("workspace sync (src/lib/sync) against real PostgreSQL", () => {
  beforeAll(async () => {
    const fresh = await freshDatabase();
    db = fresh.db;
    dropDb = fresh.drop;
    await db.query("insert into public.role_grants (email, role) values ('t1@institute.edu.in','teacher'), ('t2@institute.edu.in','teacher') on conflict do nothing");
    teacherId = (await db.query("insert into auth.users (email) values ('t1@institute.edu.in') returning id")).rows[0].id;
    otherTeacherId = (await db.query("insert into auth.users (email) values ('t2@institute.edu.in') returning id")).rows[0].id;
  });

  afterAll(async () => {
    await dropDb?.();
  });

  let saved: WorkspaceState;

  it("saves a full workspace and loads it back unchanged", async () => {
    const client = fakeSupabase(db, teacherId);
    const ws = buildWorkspace();
    await saveWorkspaceDiff(client, structuredClone(EMPTY_WORKSPACE), ws, { userId: teacherId });
    const loaded = await loadWorkspaceFromSupabase(client, teacherId);
    expect(normalise(loaded)).toEqual(normalise(ws));
    saved = loaded;
  });

  it("loads students' submissions read-only and saves the teacher's evaluation of them", async () => {
    const client = fakeSupabase(db, teacherId);
    const asg = saved.assignments[0]!;
    const sub = (
      await db.query(
        "insert into public.assignment_submissions (assignment_id, question_id, student_id, answer_text, status) values ($1, 'aq1', $2, 'student answer', 'submitted') returning id",
        [asg.id, saved.students[0]!.id]
      )
    ).rows[0].id as string;
    const withSub = await loadWorkspaceFromSupabase(client, teacherId);
    expect(withSub.assignmentSubmissions.map((x) => x.answerText)).toEqual(["student answer"]);

    // Teacher edits to a submission are not written; evaluations are.
    const next = structuredClone(withSub);
    next.assignmentSubmissions[0]!.answerText = "tampered by teacher";
    next.assignmentEvaluations = [{ submissionId: sub, marks: 4, comment: "Good", proposedBy: "teacher", acceptedAt: new Date().toISOString() }];
    await saveWorkspaceDiff(client, withSub, next, { userId: teacherId });
    const after = await loadWorkspaceFromSupabase(client, teacherId);
    expect(after.assignmentSubmissions[0]!.answerText).toBe("student answer");
    expect(after.assignmentEvaluations).toMatchObject([{ submissionId: sub, marks: 4, comment: "Good" }]);
    saved = after;
  });

  it("stores assignment deadlines as the exact local time the teacher entered", async () => {
    const r = await db.query("select due_at at time zone 'Asia/Kolkata' as local_due from public.assignments");
    expect(String(r.rows[0].local_due)).toContain("2026-08-15 23:59");
  });

  it("writes only changes, and applies edits and deletions", async () => {
    const client = fakeSupabase(db, teacherId);
    const next: WorkspaceState = structuredClone(saved);
    next.courses[0]!.name = "DSP (revised)";
    next.students = next.students.filter((s) => s.name !== "Bodhi Roy");
    next.testMarks = next.testMarks.filter((m) => saved.students.find((s) => s.id === m.studentId)?.name !== "Bodhi Roy");
    next.attendanceEntries = next.attendanceEntries.filter((e) => saved.students.find((s) => s.id === e.studentId)?.name !== "Bodhi Roy");
    next.topics.push({ ...next.topics[0]!, id: id(), title: "DFT", sortOrder: 1 });
    next.profile.department = "Electronics and Communication";
    await saveWorkspaceDiff(client, saved, next, { userId: teacherId });

    const reloaded = await loadWorkspaceFromSupabase(client, teacherId);
    expect(reloaded.courses[0]!.name).toBe("DSP (revised)");
    expect(reloaded.students.map((s) => s.name)).toEqual(["Anika Sen"]);
    expect(reloaded.topics.map((t) => t.title)).toEqual(["Z-transform and ROC", "DFT"]);
    expect(reloaded.profile.department).toBe("Electronics and Communication");
    const orphan = await db.query("select count(*)::int as n from public.students where name = 'Bodhi Roy'");
    expect(orphan.rows[0].n).toBe(0);
    saved = reloaded;
  });

  it("gives another teacher an empty workspace and refuses writes into this teacher's course", async () => {
    const other = fakeSupabase(db, otherTeacherId);
    const theirs = await loadWorkspaceFromSupabase(other, otherTeacherId);
    expect(theirs.courses).toHaveLength(0);
    expect(theirs.students).toHaveLength(0);

    const forged = structuredClone(EMPTY_WORKSPACE);
    forged.topics = [{ ...saved.topics[0]!, id: id(), title: "Injected" }];
    await expect(saveWorkspaceDiff(other, structuredClone(EMPTY_WORKSPACE), forged, { userId: otherTeacherId })).rejects.toThrow(
      /row-level security/
    );
  });

  it("never deletes students' live answers when a stale workspace is saved", async () => {
    const client = fakeSupabase(db, teacherId);
    const ca = saved.caSessions[0]!;
    await db.query(
      "insert into public.ca_responses (session_id, question_id, student_id, selected_option, is_correct, marks, nonce) values ($1, $2, $3, 1, true, 1, 'live-answer-nonce')",
      [ca.id, ca.questionIds[0], saved.students[0]!.id]
    );
    const withAnswer = await loadWorkspaceFromSupabase(client, teacherId);
    expect(withAnswer.caResponses).toHaveLength(1);
    // A save based on an older workspace (without the answer) must not remove it.
    await saveWorkspaceDiff(client, withAnswer, { ...withAnswer, caResponses: [] }, { userId: teacherId });
    const n = await db.query("select count(*)::int as n from public.ca_responses");
    expect(n.rows[0].n).toBe(1);
  });

  it("still saves (and loads) when migration 014 has not been run: the Trash is skipped", async () => {
    const client = fakeSupabase(db, teacherId);
    const before = await loadWorkspaceFromSupabase(client, teacherId);
    await db.query("drop table public.trash_items");
    await db.query("notify pgrst, 'reload schema'");
    await new Promise((r) => setTimeout(r, 500));
    const topic = before.topics[0]!;
    const after = {
      ...before,
      topics: before.topics.filter((t) => t.id !== topic.id),
      trash: [{ id: id(), courseId: topic.courseId, kind: "topic" as const, label: topic.title, deletedAt: new Date().toISOString(), records: { topics: [topic] }, files: [] }],
    };
    await saveWorkspaceDiff(client, before, after, { userId: teacherId });
    const reloaded = await loadWorkspaceFromSupabase(client, teacherId);
    expect(reloaded.topics.some((t) => t.id === topic.id)).toBe(false);
    expect(reloaded.trash).toEqual([]);
  });
});
