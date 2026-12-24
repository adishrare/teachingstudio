/**
 * Mapping between the app's workspace objects (camelCase) and Supabase rows (snake_case).
 * One TableSpec per collection. Used by workspace-sync.ts to load and to save changes.
 */
import { fromRow as highlightsFromRow, toRow as highlightsToRow } from "../highlights";
import { deriveBand, type BloomLevel } from "../assessment-framework";
import type {
  TrashItem,
  AcademicYear,
  AssignmentEvaluation,
  AssignmentTarget,
  AssignmentRecord,
  AssignmentSubmission,
  AttainmentAction,
  AttainmentSettings,
  QpTemplate,
  QuestionPaper,
  AttendanceEntry,
  AttendanceSession,
  CAParticipant,
  MaterialItem,
  MaterialText,
  TopicNote,
  MaterialTopic,
  MaterialView,
  CAResponse,
  CASession,
  CoPoMapping,
  Course,
  CourseOutcome,
  ProgramOutcome,
  QuestionItem,
  Rubric,
  RubricMark,
  Semester,
  StudentGroup,
  SyllabusDoc,
  SyllabusTopic,
  TeacherProfile,
  TestMark,
  TestRecord,
  WorkspaceState,
} from "../store";

export type Row = Record<string, unknown>;

export interface SyncContext {
  userId: string;
}

export interface TableSpec<T> {
  /** Supabase table name */
  table: string;
  /** Workspace collection */
  collection: keyof WorkspaceState;
  /** Stable key of an item in the collection */
  key: (item: T) => string;
  toRow: (item: T, ctx: SyncContext) => Row;
  fromRow: (row: Row) => T;
  /** Columns for upsert conflict resolution (default "id") */
  onConflict?: string;
  /** Columns identifying a row for deletion */
  deleteMatch: (item: T) => Row;
  /** Rows written by the server (students' live answers): never deleted by a teacher's save */
  noDelete?: boolean;
  /** Rows owned by students (e.g. assignment answers): loaded for the teacher, never written by the teacher */
  readOnly?: boolean;
  /** Table added by a later migration: if it is missing, saving the rest still works. */
  optionalTable?: boolean;
}

const nul = (v: unknown) => (v === "" || v === undefined ? null : v);
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const optStr = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : String(v));
const num = (v: unknown, d = 0) => (v === null || v === undefined || v === "" ? d : Number(v));
const optNum = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : Number(v));
const dateOnly = (v: unknown) => (v ? String(v).slice(0, 10) : "");
const clampTime = (v: number) => Math.min(120, Math.max(15, Math.round(v || 30)));

/**
 * Date-time inputs give local time without a zone ("2026-12-10T23:59"). Store an exact
 * instant (UTC) so the database enforces deadlines at the time the teacher meant, and show
 * it back in the viewer's local time.
 */
export function localToIso(v: string | undefined | null): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function isoToLocal(v: unknown): string {
  if (!v) return "";
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const academicYears: TableSpec<AcademicYear> = {
  table: "academic_years",
  collection: "academicYears",
  key: (x) => x.id,
  toRow: (x, ctx) => ({ id: x.id, teacher_id: ctx.userId, label: x.label }),
  fromRow: (r) => ({ id: str(r.id), label: str(r.label) }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const semesters: TableSpec<Semester> = {
  table: "semesters",
  collection: "semesters",
  key: (x) => x.id,
  toRow: (x, ctx) => ({
    id: x.id,
    academic_year_id: x.academicYearId,
    teacher_id: ctx.userId,
    name: x.name,
    commencement_date: nul(x.commencementDate),
    duration_weeks: x.durationWeeks ?? null,
    status: x.status,
    ended_at: nul(x.endedAt),
    ended_by: x.endedBy ?? null,
  }),
  fromRow: (r) => ({
    id: str(r.id),
    academicYearId: str(r.academic_year_id),
    name: r.name as Semester["name"],
    commencementDate: dateOnly(r.commencement_date),
    durationWeeks: optNum(r.duration_weeks),
    status: r.status as Semester["status"],
    endedAt: optStr(r.ended_at),
    endedBy: (r.ended_by as Semester["endedBy"]) ?? undefined,
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const courses: TableSpec<Course> = {
  table: "courses",
  collection: "courses",
  key: (x) => x.id,
  toRow: (x, ctx) => ({
    id: x.id,
    semester_id: x.semesterId,
    teacher_id: ctx.userId,
    name: x.name,
    code: x.code,
    semester_number: x.semesterNumber,
    year_of_study: x.yearOfStudy,
    section: nul(x.section),
    course_type: x.courseType,
    weekly_schedule: x.weeklySchedule ?? [],
    internal_full_marks: x.internalFullMarks ?? null,
    external_full_marks: x.externalFullMarks ?? null,
    // Sent only where they apply, so other courses keep saving before migration 089 is run.
    ...(x.courseType === "integrated" || x.labInternalFullMarks !== undefined || x.labExternalFullMarks !== undefined
      ? { lab_internal_full_marks: x.labInternalFullMarks ?? null, lab_external_full_marks: x.labExternalFullMarks ?? null }
      : {}),
    theory_credits: x.courseType !== "sessional" ? (x.theoryCredits ?? null) : null,
    lab_credits: x.courseType !== "theory" ? (x.labCredits ?? null) : null,
    // Sent only when the teacher changed the zones, so sync works before migration 048 is run.
    ...(x.learnerCuts ? { learner_cuts: x.learnerCuts } : {}),
    // Likewise for migration 056: only sent when the teacher linked or unlinked the course.
    ...(x.offeringId !== undefined ? { offering_id: x.offeringId } : {}),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    semesterId: str(r.semester_id),
    name: str(r.name),
    code: str(r.code),
    semesterNumber: num(r.semester_number, 1),
    yearOfStudy: num(r.year_of_study, 1),
    section: optStr(r.section),
    courseType: r.course_type as Course["courseType"],
    weeklySchedule: (r.weekly_schedule as Course["weeklySchedule"]) ?? [],
    internalFullMarks: optNum(r.internal_full_marks),
    externalFullMarks: optNum(r.external_full_marks),
    labInternalFullMarks: optNum(r.lab_internal_full_marks),
    labExternalFullMarks: optNum(r.lab_external_full_marks),
    theoryCredits: optNum(r.theory_credits),
    labCredits: optNum(r.lab_credits),
    learnerCuts: (r.learner_cuts as Course["learnerCuts"] | null) ?? undefined,
    offeringId: (r.offering_id as string | null | undefined) ?? undefined,
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const courseOutcomes: TableSpec<CourseOutcome> = {
  table: "course_outcomes",
  collection: "courseOutcomes",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    code: x.code,
    statement: x.statement,
    bloom_level: x.bloomLevel,
    target_level: x.targetLevel,
    // Sent only for lab outcomes, so theory outcomes keep saving even before migration 088 is run.
    ...(x.kind === "lab" ? { kind: "lab" } : {}),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    code: str(r.code),
    statement: str(r.statement),
    bloomLevel: num(r.bloom_level, 1) as BloomLevel,
    targetLevel: num(r.target_level, 2),
    ...(r.kind === "lab" ? { kind: "lab" as const } : {}),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const syllabusDocs: TableSpec<SyllabusDoc> = {
  table: "syllabus_documents",
  collection: "syllabusDocs",
  key: (x) => x.id,
  toRow: (x, ctx) => ({
    id: x.id,
    course_id: x.courseId,
    file_name: x.fileName,
    file_type: x.fileType,
    is_scanned_warning: x.isScannedWarning,
    co_not_applicable: x.coNotApplicable,
    // Sent only for lab rows, so theory syncing works before migration 046 is run.
    ...(x.kind === "lab" ? { kind: "lab" } : {}),
    // Sent only when there are some, so syncing works before migration 090 is run.
    ...(x.references && x.references.length ? { references: x.references } : {}),
    created_by: ctx.userId,
    created_at: nul(x.uploadedAt),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    fileName: str(r.file_name),
    fileType: r.file_type as SyllabusDoc["fileType"],
    isScannedWarning: Boolean(r.is_scanned_warning),
    coNotApplicable: Boolean(r.co_not_applicable),
    ...(r.kind === "lab" ? { kind: "lab" as const } : {}),
    ...(Array.isArray(r.references) && r.references.length
      ? {
          references: (r.references as { kind?: string; citation?: unknown }[])
            .filter((x) => typeof x?.citation === "string")
            .slice(0, 40)
            .map((x) => ({
              kind: (x.kind === "text" || x.kind === "link" ? x.kind : "reference") as "text" | "reference" | "link",
              citation: String(x.citation).slice(0, 500),
            })),
        }
      : {}),
    uploadedAt: str(r.created_at),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const topics: TableSpec<SyllabusTopic> = {
  table: "topics",
  collection: "topics",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    module_name: x.moduleName,
    title: x.title,
    lecture_hours: x.lectureHours,
    sort_order: x.sortOrder,
    co_ids: x.coIds ?? [],
    planned_date: nul(x.plannedDate),
    actual_date: nul(x.actualDate),
    assessment_given: Boolean(x.assessmentGiven),
    ...(x.kind === "lab" ? { kind: "lab" } : {}),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    ...(r.kind === "lab" ? { kind: "lab" as const } : {}),
    moduleName: str(r.module_name),
    title: str(r.title),
    lectureHours: num(r.lecture_hours, 1),
    sortOrder: num(r.sort_order, 0),
    coIds: (r.co_ids as string[]) ?? [],
    plannedDate: optStr(r.planned_date),
    actualDate: optStr(r.actual_date),
    assessmentGiven: Boolean(r.assessment_given),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const attendanceSessions: TableSpec<AttendanceSession> = {
  table: "attendance_sessions",
  collection: "attendanceSessions",
  key: (x) => x.id,
  toRow: (x, ctx) => ({
    id: x.id,
    course_id: x.courseId,
    session_date: x.sessionDate,
    session_time: x.sessionTime,
    lab_group_label: nul(x.labGroupLabel),
    created_by: ctx.userId,
    // Sent only once topics have been chosen, so a database without migration 013 keeps working.
    ...(x.topicIds ? { topic_ids: x.topicIds } : {}),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    sessionDate: dateOnly(r.session_date),
    sessionTime: str(r.session_time),
    labGroupLabel: optStr(r.lab_group_label),
    ...(Array.isArray(r.topic_ids) && r.topic_ids.length ? { topicIds: (r.topic_ids as unknown[]).map(String) } : {}),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const attendanceEntries: TableSpec<AttendanceEntry> = {
  table: "attendance_entries",
  collection: "attendanceEntries",
  key: (x) => `${x.sessionId}|${x.studentId}`,
  onConflict: "session_id,student_id",
  toRow: (x) => ({
    id: x.id,
    session_id: x.sessionId,
    student_id: x.studentId,
    present: x.present,
    remark: x.remark ?? "",
    remark_visible_to_student: x.remarkVisibleToStudent,
    remark_source: x.remarkSource,
  }),
  fromRow: (r) => ({
    id: str(r.id),
    sessionId: str(r.session_id),
    studentId: str(r.student_id),
    present: Boolean(r.present),
    remark: str(r.remark),
    remarkVisibleToStudent: Boolean(r.remark_visible_to_student),
    remarkSource: r.remark_source as AttendanceEntry["remarkSource"],
  }),
  deleteMatch: (x) => ({ session_id: x.sessionId, student_id: x.studentId }),
};

export const studentGroups: TableSpec<StudentGroup> = {
  table: "student_groups",
  collection: "studentGroups",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    name: x.name,
    kind: x.kind,
    student_ids: x.studentIds ?? [],
    lab_day: nul(x.labDay),
    lab_time: nul(x.labTime),
    room: nul(x.room),
    archived: x.archived,
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    name: str(r.name),
    kind: r.kind as StudentGroup["kind"],
    studentIds: (r.student_ids as string[]) ?? [],
    labDay: optStr(r.lab_day),
    labTime: optStr(r.lab_time),
    room: optStr(r.room),
    archived: Boolean(r.archived),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const questions: TableSpec<QuestionItem> = {
  table: "questions",
  collection: "questions",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    topic_id: nul(x.topicId),
    co_id: x.coId,
    text: x.text,
    options: x.options,
    correct_index: x.correctIndex,
    explanation: x.explanation ?? "",
    bloom_level: x.bloomLevel,
    band: deriveBand(x.bloomLevel),
    verb: x.verb ?? "",
    marks: x.marks,
    time_sec: clampTime(x.timeSec),
    source_ref: nul(x.sourceRef),
    status: x.status,
    created_by: x.createdBy,
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    topicId: optStr(r.topic_id),
    coId: str(r.co_id),
    text: str(r.text),
    options: (r.options as QuestionItem["options"]) ?? ["", "", "", ""],
    correctIndex: num(r.correct_index, 0),
    explanation: str(r.explanation),
    bloomLevel: num(r.bloom_level, 1) as BloomLevel,
    verb: str(r.verb),
    marks: num(r.marks, 1),
    timeSec: num(r.time_sec, 30),
    sourceRef: optStr(r.source_ref),
    status: r.status as QuestionItem["status"],
    createdBy: r.created_by as QuestionItem["createdBy"],
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const caSessions: TableSpec<CASession> = {
  table: "ca_sessions",
  collection: "caSessions",
  key: (x) => x.id,
  // question_opened_at / question_ends_at are set by the database clock, never by the app.
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    title: x.title ?? "",
    session_date: nul(x.date),
    mode: x.mode,
    group_id: nul(x.groupId),
    lab_stage: x.labStage ?? null,
    topic_ids: x.topicIds ?? [],
    question_ids: x.questionIds ?? [],
    state: x.state,
    default_time_sec: x.defaultTimeSec,
    qr_rotation_sec: x.qrRotationSec,
    negative_marking: x.negativeMarking,
    auto_attendance: x.autoAttendance,
    current_question_index: x.currentQuestionIndex ?? 0,
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    title: str(r.title),
    date: dateOnly(r.session_date),
    mode: r.mode as CASession["mode"],
    groupId: optStr(r.group_id),
    labStage: (r.lab_stage as CASession["labStage"]) ?? undefined,
    topicIds: (r.topic_ids as string[]) ?? [],
    questionIds: (r.question_ids as string[]) ?? [],
    state: r.state as CASession["state"],
    defaultTimeSec: num(r.default_time_sec, 30),
    qrRotationSec: num(r.qr_rotation_sec, 10),
    negativeMarking: Boolean(r.negative_marking),
    autoAttendance: Boolean(r.auto_attendance),
    currentQuestionIndex: num(r.current_question_index, 0),
    questionEndsAtMs: r.question_ends_at ? new Date(String(r.question_ends_at)).getTime() : undefined,
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const caParticipants: TableSpec<CAParticipant> = {
  table: "ca_participants",
  collection: "caParticipants",
  key: (x) => `${x.sessionId}|${x.studentId}`,
  onConflict: "session_id,student_id",
  noDelete: true,
  toRow: (x, ctx) => ({
    session_id: x.sessionId,
    student_id: x.studentId,
    device_id: x.deviceId,
    joined_at: nul(x.joinedAt),
    locked_at: nul(x.lockedAt),
    locked_at_question: x.lockedAtQuestion ?? null,
    reinstated_by: x.reinstatedBy ? ctx.userId : null,
  }),
  fromRow: (r) => ({
    sessionId: str(r.session_id),
    studentId: str(r.student_id),
    deviceId: str(r.device_id),
    joinedAt: str(r.joined_at),
    lockedAt: optStr(r.locked_at),
    lockedAtQuestion: optNum(r.locked_at_question),
    reinstatedBy: optStr(r.reinstated_by),
  }),
  deleteMatch: (x) => ({ session_id: x.sessionId, student_id: x.studentId }),
};

export const caResponses: TableSpec<CAResponse> = {
  table: "ca_responses",
  collection: "caResponses",
  key: (x) => x.id,
  noDelete: true,
  toRow: (x) => ({
    id: x.id,
    session_id: x.sessionId,
    question_id: x.questionId,
    student_id: x.studentId,
    selected_option: x.selectedOption,
    is_correct: x.isCorrect,
    marks: x.marks,
    no_response: x.noResponse,
    response_time_ms: x.responseTimeMs ?? null,
    time_source: x.timeSource,
    token_slot: x.tokenSlot ?? null,
    nonce: x.nonce,
  }),
  fromRow: (r) => ({
    id: str(r.id),
    sessionId: str(r.session_id),
    questionId: str(r.question_id),
    studentId: str(r.student_id),
    selectedOption: r.selected_option === null ? null : num(r.selected_option),
    isCorrect: Boolean(r.is_correct),
    marks: num(r.marks),
    noResponse: Boolean(r.no_response),
    responseTimeMs: optNum(r.response_time_ms),
    timeSource: r.time_source as CAResponse["timeSource"],
    tokenSlot: optNum(r.token_slot),
    nonce: str(r.nonce),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const tests: TableSpec<TestRecord> = {
  table: "tests",
  collection: "tests",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    name: x.name,
    test_date: x.date,
    full_marks: x.fullMarks,
    tagged: x.tagged,
    items_json: x.items ?? [],
    // Sent only for a retest, so ordinary tests sync before migration 047 is run.
    ...(x.forStudentIds?.length ? { for_students: x.forStudentIds } : {}),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    name: str(r.name),
    date: dateOnly(r.test_date),
    fullMarks: num(r.full_marks),
    tagged: Boolean(r.tagged),
    items: (r.items_json as TestRecord["items"]) ?? [],
    ...(Array.isArray(r.for_students) && r.for_students.length ? { forStudentIds: (r.for_students as unknown[]).map(String) } : {}),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const testMarks: TableSpec<TestMark> = {
  table: "test_marks",
  collection: "testMarks",
  key: (x) => `${x.testId}|${x.studentId}|${x.itemId}`,
  onConflict: "test_id,student_id,item_id",
  toRow: (x) => ({
    test_id: x.testId,
    student_id: x.studentId,
    item_id: x.itemId,
    marks_obtained: x.marksObtained,
  }),
  fromRow: (r) => ({
    testId: str(r.test_id),
    studentId: str(r.student_id),
    itemId: str(r.item_id),
    marksObtained: num(r.marks_obtained),
  }),
  deleteMatch: (x) => ({ test_id: x.testId, student_id: x.studentId, item_id: x.itemId }),
};

export const assignments: TableSpec<AssignmentRecord> = {
  table: "assignments",
  collection: "assignments",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    title: x.title,
    mode: x.mode,
    instructions: x.instructions ?? "",
    release_at: localToIso(x.releaseAt),
    due_at: localToIso(x.dueAt),
    allow_late: x.allowLate,
    late_until: localToIso(x.lateUntil),
    late_penalty_pct: x.latePenaltyPct ?? 0,
    delivery_type: x.minAttendancePct !== undefined ? "attendance_min" : x.deliveryType === "attendance_min" ? "all" : x.deliveryType,
    delivery_rule: { type: x.minAttendancePct !== undefined ? "attendance_min" : x.deliveryType, minAttendancePct: x.minAttendancePct ?? null },
    min_attendance_pct: x.minAttendancePct ?? null,
    shuffle_k: x.shuffleK ?? null,
    state: x.state,
    questions_json: x.questions ?? [],
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    title: str(r.title),
    mode: r.mode as AssignmentRecord["mode"],
    instructions: str(r.instructions),
    releaseAt: isoToLocal(r.release_at),
    dueAt: isoToLocal(r.due_at),
    allowLate: Boolean(r.allow_late),
    lateUntil: isoToLocal(r.late_until) || undefined,
    latePenaltyPct: num(r.late_penalty_pct),
    deliveryType: (r.delivery_type as AssignmentRecord["deliveryType"]) ?? "all",
    minAttendancePct: optNum(r.min_attendance_pct),
    shuffleK: optNum(r.shuffle_k),
    state: r.state as AssignmentRecord["state"],
    questions: (r.questions_json as AssignmentRecord["questions"]) ?? [],
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const assignmentSubmissions: TableSpec<AssignmentSubmission> = {
  table: "assignment_submissions",
  collection: "assignmentSubmissions",
  key: (x) => x.id,
  readOnly: true,
  toRow: (x) => ({
    id: x.id,
    assignment_id: x.assignmentId,
    question_id: x.questionId,
    student_id: x.studentId,
    answer_text: x.answerText ?? "",
    status: x.status,
    paste_attempts: x.pasteAttempts ?? 0,
    saved_at: nul(x.savedAt),
    submitted_at: nul(x.submittedAt),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    assignmentId: str(r.assignment_id),
    questionId: str(r.question_id),
    studentId: str(r.student_id),
    answerText: str(r.answer_text),
    status: r.status as AssignmentSubmission["status"],
    pasteAttempts: num(r.paste_attempts),
    savedAt: str(r.saved_at),
    submittedAt: optStr(r.submitted_at),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const assignmentTargets: TableSpec<AssignmentTarget> = {
  table: "assignment_targets",
  collection: "assignmentTargets",
  key: (x) => `${x.assignmentId}:${x.studentId}`,
  onConflict: "assignment_id,student_id",
  toRow: (x) => ({ assignment_id: x.assignmentId, student_id: x.studentId, question_ids: x.questionIds ?? null }),
  fromRow: (r) => ({
    assignmentId: str(r.assignment_id),
    studentId: str(r.student_id),
    questionIds: Array.isArray(r.question_ids) ? (r.question_ids as string[]) : undefined,
  }),
  deleteMatch: (x) => ({ assignment_id: x.assignmentId, student_id: x.studentId }),
};

export const assignmentEvaluations: TableSpec<AssignmentEvaluation> = {
  table: "assignment_evaluations",
  collection: "assignmentEvaluations",
  key: (x) => x.submissionId,
  onConflict: "submission_id",
  toRow: (x, ctx) => ({
    submission_id: x.submissionId,
    marks: x.marks,
    comment: x.comment ?? "",
    proposed_by: x.proposedBy,
    accepted_at: nul(x.acceptedAt),
    accepted_by: x.acceptedAt ? ctx.userId : null,
    change_reason: x.changeReason ?? null,
    // Sent only when there are comments, so saving still works before migration 045 is run.
    ...(x.highlights?.length ? { highlights: highlightsToRow(x.highlights) } : {}),
  }),
  fromRow: (r) => ({
    submissionId: str(r.submission_id),
    marks: num(r.marks),
    comment: str(r.comment),
    proposedBy: r.proposed_by as AssignmentEvaluation["proposedBy"],
    acceptedAt: optStr(r.accepted_at),
    highlights: highlightsFromRow(r.highlights),
  }),
  deleteMatch: (x) => ({ submission_id: x.submissionId }),
};

// ---------------------------------------------------------------------------
// Phase 5: Evaluation Rubrics (3.17) and Attainments (3.18)
// ---------------------------------------------------------------------------
export const programOutcomes: TableSpec<ProgramOutcome> = {
  table: "program_outcomes",
  collection: "programOutcomes",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    kind: x.kind,
    code: x.code,
    statement: x.statement ?? "",
    sort_order: x.sortOrder ?? 0,
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    kind: r.kind === "PSO" ? "PSO" : "PO",
    code: str(r.code),
    statement: str(r.statement),
    sortOrder: num(r.sort_order),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const coPoMappings: TableSpec<CoPoMapping> = {
  table: "co_po_maps",
  collection: "coPoMappings",
  key: (x) => `${x.coId}|${x.poId}`,
  onConflict: "co_id,po_id",
  toRow: (x) => ({ course_id: x.courseId, co_id: x.coId, po_id: x.poId, strength: x.strength }),
  fromRow: (r) => ({
    courseId: str(r.course_id),
    coId: str(r.co_id),
    poId: str(r.po_id),
    strength: Math.min(3, Math.max(1, num(r.strength, 1))) as CoPoMapping["strength"],
  }),
  deleteMatch: (x) => ({ co_id: x.coId, po_id: x.poId }),
};

export const rubrics: TableSpec<Rubric> = {
  table: "rubrics",
  collection: "rubrics",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    tab: x.tab,
    kind: x.kind,
    name: x.name,
    full_marks: x.fullMarks,
    source: x.source,
    co_id: nul(x.coId),
    bloom_level: x.bloomLevel ?? null,
    links: x.links ?? [],
    exam_items: x.examItems ?? [],
    excused: x.excused ?? [],
    sort_order: x.sortOrder ?? 0,
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    tab: r.tab === "lab" ? "lab" : "theory",
    kind: r.kind === "external" ? "external" : "internal",
    name: str(r.name),
    fullMarks: num(r.full_marks),
    source: r.source as Rubric["source"],
    coId: optStr(r.co_id),
    bloomLevel: optNum(r.bloom_level) as Rubric["bloomLevel"],
    links: (r.links as Rubric["links"]) ?? [],
    examItems: (r.exam_items as Rubric["examItems"]) ?? [],
    excused: (r.excused as Rubric["excused"]) ?? [],
    sortOrder: num(r.sort_order),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const rubricMarks: TableSpec<RubricMark> = {
  table: "rubric_marks",
  collection: "rubricMarks",
  key: (x) => `${x.rubricId}|${x.studentId}|${x.itemId}`,
  onConflict: "rubric_id,student_id,item_id",
  toRow: (x) => ({ rubric_id: x.rubricId, student_id: x.studentId, item_id: x.itemId, marks: x.marks }),
  fromRow: (r) => ({
    rubricId: str(r.rubric_id),
    studentId: str(r.student_id),
    itemId: str(r.item_id),
    marks: num(r.marks),
  }),
  deleteMatch: (x) => ({ rubric_id: x.rubricId, student_id: x.studentId, item_id: x.itemId }),
};

export const attainmentSettings: TableSpec<AttainmentSettings> = {
  table: "attainment_settings",
  collection: "attainmentSettings",
  key: (x) => x.courseId,
  onConflict: "course_id",
  toRow: (x) => {
    const { courseId, ...settings } = x;
    return { course_id: courseId, settings };
  },
  fromRow: (r) => ({ ...((r.settings as Omit<AttainmentSettings, "courseId">) ?? {}), courseId: str(r.course_id) }) as AttainmentSettings,
  deleteMatch: (x) => ({ course_id: x.courseId }),
};

export const attainmentActions: TableSpec<AttainmentAction> = {
  table: "attainment_actions",
  collection: "attainmentActions",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    co_id: nul(x.coId),
    finding: x.finding ?? "",
    action: x.action ?? "",
    owner: x.owner ?? "",
    result: x.result ?? "",
    status: x.status,
    created_at: nul(x.createdAt),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    coId: str(r.co_id),
    finding: str(r.finding),
    action: str(r.action),
    owner: str(r.owner),
    result: str(r.result),
    status: (r.status as AttainmentAction["status"]) ?? "open",
    createdAt: str(r.created_at),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

// ---------------------------------------------------------------------------
// Phase 6: Study Materials (3.19)
// ---------------------------------------------------------------------------
export const materialTopics: TableSpec<MaterialTopic> = {
  table: "material_topics",
  collection: "materialTopics",
  key: (x) => x.id,
  toRow: (x) => ({ id: x.id, course_id: x.courseId, title: x.title, sort_order: x.sortOrder ?? 0 }),
  fromRow: (r) => ({ id: str(r.id), courseId: str(r.course_id), title: str(r.title), sortOrder: num(r.sort_order) }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const materials: TableSpec<MaterialItem> = {
  table: "materials",
  collection: "materials",
  key: (x) => x.id,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    kind: x.kind,
    title: x.title,
    topic_ids: x.topicIds ?? [],
    url: x.kind === "link" ? nul(x.url) : null,
    note_text: x.kind === "note" ? (x.noteText ?? "") : null,
    versions: x.versions ?? [],
    current_version: x.currentVersion ?? 0,
    visibility: x.visibility,
    visible_from: x.visibility === "scheduled" ? localToIso(x.visibleFrom) : null,
    allow_download: x.allowDownload,
    sort_order: x.sortOrder ?? 0,
    created_at: nul(x.createdAt),
    ...(x.audience?.length ? { audience: x.audience } : {}),
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    kind: r.kind as MaterialItem["kind"],
    title: str(r.title),
    topicIds: ((r.topic_ids as string[] | null) ?? []).map(String),
    url: optStr(r.url),
    noteText: r.note_text === null || r.note_text === undefined ? undefined : String(r.note_text),
    versions: (r.versions as MaterialItem["versions"]) ?? [],
    currentVersion: num(r.current_version),
    visibility: (r.visibility as MaterialItem["visibility"]) ?? "hidden",
    visibleFrom: isoToLocal(r.visible_from) || undefined,
    allowDownload: r.allow_download !== false,
    sortOrder: num(r.sort_order),
    createdAt: str(r.created_at),
    ...(Array.isArray(r.audience) && r.audience.length ? { audience: (r.audience as unknown[]).map(String) } : {}),
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

export const topicNotes: TableSpec<TopicNote> = {
  table: "topic_notes",
  collection: "topicNotes",
  key: (x) => `${x.courseId}|${x.topicId}`,
  onConflict: "course_id,topic_id",
  toRow: (x) => ({
    course_id: x.courseId,
    topic_id: x.topicId,
    source_key: x.sourceKey,
    notes: x.notes,
    edited: x.edited,
    updated_at: nul(x.updatedAt),
  }),
  fromRow: (r) => ({
    courseId: str(r.course_id),
    topicId: str(r.topic_id),
    sourceKey: str(r.source_key),
    notes: str(r.notes),
    edited: Boolean(r.edited),
    updatedAt: str(r.updated_at),
  }),
  deleteMatch: (x) => ({ course_id: x.courseId, topic_id: x.topicId }),
};

export const materialTexts: TableSpec<MaterialText> = {
  table: "material_texts",
  collection: "materialTexts",
  key: (x) => `${x.materialId}|${x.version}`,
  onConflict: "material_id,version",
  toRow: (x) => ({ material_id: x.materialId, version: x.version, pages: x.pages ?? [] }),
  fromRow: (r) => ({ materialId: str(r.material_id), version: num(r.version), pages: ((r.pages as string[]) ?? []).map(String) }),
  deleteMatch: (x) => ({ material_id: x.materialId, version: x.version }),
};

export const materialViews: TableSpec<MaterialView> = {
  table: "material_views",
  collection: "materialViews",
  key: (x) => `${x.materialId}|${x.studentId}`,
  readOnly: true,
  toRow: (x) => ({ material_id: x.materialId, student_id: x.studentId }),
  fromRow: (r) => ({
    materialId: str(r.material_id),
    studentId: str(r.student_id),
    firstOpenedAt: str(r.first_opened_at),
    lastOpenedAt: str(r.last_opened_at),
    openCount: num(r.open_count, 1),
  }),
  deleteMatch: (x) => ({ material_id: x.materialId, student_id: x.studentId }),
};

/** Save order: parents before children. Deletes run in reverse order. */
export const trashItems: TableSpec<TrashItem> = {
  table: "trash_items",
  collection: "trash",
  key: (x) => x.id,
  optionalTable: true,
  toRow: (x) => ({
    id: x.id,
    course_id: x.courseId,
    kind: x.kind,
    label: x.label.slice(0, 300),
    deleted_at: x.deletedAt,
    records: x.records,
    links: x.links ?? null,
    files: x.files ?? [],
  }),
  fromRow: (r) => ({
    id: str(r.id),
    courseId: str(r.course_id),
    kind: str(r.kind) as TrashItem["kind"],
    label: str(r.label),
    deletedAt: new Date(String(r.deleted_at)).toISOString(),
    records: (r.records as TrashItem["records"]) ?? {},
    ...(r.links ? { links: r.links as TrashItem["links"] } : {}),
    files: Array.isArray(r.files) ? (r.files as unknown[]).map(String) : [],
  }),
  deleteMatch: (x) => ({ id: x.id }),
};

/** Question paper formats and generated papers keep their body as one JSON document. */
export const qpTemplates: TableSpec<QpTemplate> = {
  table: "qp_templates",
  collection: "qpTemplates",
  key: (x) => x.id,
  toRow: (x) => {
    const { id, courseId, ...data } = x;
    return { id, course_id: courseId, data };
  },
  fromRow: (r) => ({ ...((r.data as Omit<QpTemplate, "id" | "courseId">) ?? {}), id: str(r.id), courseId: str(r.course_id) }) as QpTemplate,
  deleteMatch: (x) => ({ id: x.id }),
};

export const questionPapers: TableSpec<QuestionPaper> = {
  table: "question_papers",
  collection: "questionPapers",
  key: (x) => x.id,
  toRow: (x) => {
    const { id, courseId, ...data } = x;
    return { id, course_id: courseId, data };
  },
  fromRow: (r) => ({ ...((r.data as Omit<QuestionPaper, "id" | "courseId">) ?? {}), id: str(r.id), courseId: str(r.course_id) }) as QuestionPaper,
  deleteMatch: (x) => ({ id: x.id }),
};

export const SPECS_IN_ORDER: TableSpec<any>[] = [
  academicYears,
  semesters,
  courses,
  // students handled separately (students + course_enrollments)
  courseOutcomes,
  syllabusDocs,
  topics,
  attendanceSessions,
  attendanceEntries,
  studentGroups,
  questions,
  caSessions,
  caParticipants,
  caResponses,
  tests,
  testMarks,
  assignments,
  assignmentSubmissions,
  assignmentEvaluations,
  assignmentTargets,
  programOutcomes,
  coPoMappings,
  rubrics,
  rubricMarks,
  attainmentSettings,
  attainmentActions,
  qpTemplates,
  questionPapers,
  materialTopics,
  materials,
  materialTexts,
  materialViews,
  topicNotes,
  trashItems,
];

// ---------------------------------------------------------------------------
// Profile (profiles table). Several text fields are stored in jsonb columns.
// ---------------------------------------------------------------------------
function jsonText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n");
  return "";
}

type Flag = { active?: boolean; details?: string } | null | undefined;

export function profileToRow(p: TeacherProfile): Row {
  return {
    full_name: p.fullName,
    avatar_url: nul(p.avatarUrl),
    date_of_birth: nul(p.dateOfBirth),
    highest_degree: nul(p.highestDegree),
    department: nul(p.department),
    employment_history: p.employmentHistory ?? [],
    research_areas: nul(p.researchAreas),
    publications: p.publications ?? [],
    subjects_taught: { count: p.subjectsTaughtCount ?? 0, text: p.subjectsTaught ?? "" },
    software_knowledge: nul(p.softwareKnowledge),
    phd_guidance: { active: p.guidingPhd, details: p.phdGuidanceDetails ?? "" },
    sponsored_projects: { active: p.conductingSponsoredProjects, details: p.sponsoredProjectsDetails ?? "" },
    online_courses: { active: p.designedOnlineCourses, details: p.onlineCoursesDetails ?? "" },
    researcher_ids: {
      orcid: p.orcid ?? "",
      googleScholarUrl: p.googleScholarUrl ?? "",
      scopusId: p.scopusId ?? "",
      webOfScienceId: p.webOfScienceId ?? "",
      vidwanId: p.vidwanId ?? "",
    },
    patents: p.patents ?? "",
    books_chapters: p.booksAndChapters ?? "",
    awards: p.awardsAndHonours ?? "",
    memberships: p.professionalMemberships ?? "",
    conferences_fdps: p.conferencesFdps ?? "",
    invited_talks: p.invitedTalks ?? "",
    admin_responsibilities: p.adminResponsibilities ?? "",
    consultancy: nul(p.consultancyWork),
    reviewer_roles: nul(p.reviewerEditorialRoles),
    projects_supervised: p.projectsSupervised ?? "",
    cv_contact: {
      address: p.address ?? "",
      linkedinUrl: p.linkedinUrl ?? "",
      personalWebsite: p.personalWebsite ?? "",
      designation: p.designation ?? "",
      phone: p.phone ?? "",
      languages: p.languages ?? "",
      summary: p.summary ?? "",
      cvTheme: p.cvTheme ?? "",
    },
  };
}

export function profileFromRow(r: Row): TeacherProfile {
  const subjects = (r.subjects_taught ?? {}) as { count?: number; text?: string };
  const phd = r.phd_guidance as Flag;
  const sponsored = r.sponsored_projects as Flag;
  const online = r.online_courses as Flag;
  const ids = (r.researcher_ids ?? {}) as Record<string, string>;
  const contact = (r.cv_contact ?? {}) as Record<string, string>;
  return {
    fullName: str(r.full_name),
    email: str(r.email),
    avatarUrl: optStr(r.avatar_url),
    dateOfBirth: dateOnly(r.date_of_birth),
    highestDegree: str(r.highest_degree),
    department: str(r.department),
    employmentHistory: Array.isArray(r.employment_history) ? (r.employment_history as TeacherProfile["employmentHistory"]) : [],
    researchAreas: str(r.research_areas),
    publications: Array.isArray(r.publications) ? (r.publications as TeacherProfile["publications"]) : [],
    subjectsTaughtCount: Array.isArray(r.subjects_taught) ? 0 : num(subjects.count, 0),
    subjectsTaught: Array.isArray(r.subjects_taught) ? jsonText(r.subjects_taught) : str(subjects.text),
    softwareKnowledge: str(r.software_knowledge),
    guidingPhd: Boolean(phd?.active),
    phdGuidanceDetails: str(phd?.details),
    conductingSponsoredProjects: Boolean(sponsored?.active),
    sponsoredProjectsDetails: str(sponsored?.details),
    designedOnlineCourses: Boolean(online?.active),
    onlineCoursesDetails: str(online?.details),
    orcid: str(ids.orcid),
    googleScholarUrl: str(ids.googleScholarUrl),
    scopusId: str(ids.scopusId),
    webOfScienceId: str(ids.webOfScienceId),
    vidwanId: str(ids.vidwanId),
    patents: jsonText(r.patents),
    booksAndChapters: jsonText(r.books_chapters),
    awardsAndHonours: jsonText(r.awards),
    professionalMemberships: jsonText(r.memberships),
    conferencesFdps: jsonText(r.conferences_fdps),
    invitedTalks: jsonText(r.invited_talks),
    adminResponsibilities: jsonText(r.admin_responsibilities),
    consultancyWork: str(r.consultancy),
    reviewerEditorialRoles: str(r.reviewer_roles),
    projectsSupervised: jsonText(r.projects_supervised),
    address: str(contact.address),
    linkedinUrl: str(contact.linkedinUrl),
    personalWebsite: str(contact.personalWebsite),
    ...(contact.designation ? { designation: str(contact.designation) } : {}),
    ...(contact.phone ? { phone: str(contact.phone) } : {}),
    ...(contact.languages ? { languages: str(contact.languages) } : {}),
    ...(contact.summary ? { summary: str(contact.summary) } : {}),
    ...(contact.cvTheme ? { cvTheme: str(contact.cvTheme) } : {}),
  };
}
