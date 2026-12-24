"use client";

import { deriveYearOfStudy, type BloomLevel } from "./assessment-framework";
import { sanitizePlainText } from "./sanitize";

export interface DemoSession {
  email: string;
  fullName: string;
  role: "teacher" | "student" | "dept_admin" | "institute_admin";
}

export interface AcademicYear {
  id: string;
  label: string;
}

export interface Semester {
  id: string;
  academicYearId: string;
  name: "Odd" | "Even";
  commencementDate: string;
  durationWeeks?: number;
  status: "active" | "ended" | "finalised";
  endedAt?: string;
  endedBy?: "newSchedule" | "manual";
}

export interface ScheduleSlot {
  day: "Mon" | "Tue" | "Wed" | "Thu" | "Fri" | "Sat";
  startTime: string;
  endTime: string;
  room: string;
}

export interface Course {
  id: string;
  semesterId: string;
  name: string;
  code: string;
  semesterNumber: number;
  yearOfStudy: number;
  section?: string;
  courseType: "theory" | "sessional" | "integrated";
  weeklySchedule: ScheduleSlot[];
  /** Full marks of the theory part (of a laboratory course: of the laboratory itself). */
  internalFullMarks?: number;
  externalFullMarks?: number;
  /** Laboratory part of an integrated course, which has theory and laboratory marks of its own; blank = same as the theory part. */
  labInternalFullMarks?: number;
  labExternalFullMarks?: number;
  /** Credit points: theory for theory and integrated courses; lab (sessional) for sessional and integrated. */
  theoryCredits?: number;
  labCredits?: number;
  /** Where the class-average zones split (see cutsFor in performance.ts). Unset means 30 / 40 / 80. */
  learnerCuts?: { veryLow: number; low: number; high: number };
  /** The department course offering this course is linked to (DA-7). Null clears an earlier link; undefined means no link. */
  offeringId?: string | null;
}

/** Which credits a course type has. */
export function creditFields(type: Course["courseType"]): { theory: boolean; lab: boolean } {
  return { theory: type !== "sessional", lab: type !== "theory" };
}

/** Credits as shown in course summaries: "T-3", "L-1.5". Empty when not entered. */
export function creditTags(c: Pick<Course, "courseType" | "theoryCredits" | "labCredits">): string[] {
  const f = creditFields(c.courseType);
  const n = (x: number) => (Number.isInteger(x) ? String(x) : String(Math.round(x * 10) / 10));
  const out: string[] = [];
  if (f.theory && c.theoryCredits !== undefined) out.push(`T-${n(c.theoryCredits)}`);
  if (f.lab && c.labCredits !== undefined) out.push(`L-${n(c.labCredits)}`);
  return out;
}

export interface StudentRecord {
  id: string;
  courseId: string;
  name: string;
  instituteRollNo: string;
  universityRollNo: string;
  email: string;
  contactNumber?: string;
  parentEmail?: string;
}

export interface CourseOutcome {
  id: string;
  courseId: string;
  code: string;
  statement: string;
  bloomLevel: BloomLevel;
  targetLevel: number;
  /** "lab" for the Course Outcomes of the laboratory syllabus of the course (coded LCO1, LCO2…); absent or "theory" for the theory syllabus. */
  kind?: "theory" | "lab";
}

/** The Course Outcomes of one syllabus of a course: theory, or its laboratory part. */
export function outcomesOfKind(all: CourseOutcome[], courseId: string, lab: boolean): CourseOutcome[] {
  return all.filter((c) => c.courseId === courseId && (c.kind === "lab") === lab);
}

export interface PublicationEntry {
  title: string;
  authors?: string;
  venue?: string;
  year: number;
  doi?: string;
  /** Journal article, Conference paper, Book chapter, … (from ORCID or Crossref). */
  type?: string;
}

export interface TeacherProfile {
  fullName: string;
  email: string;
  avatarUrl?: string;
  dateOfBirth: string;
  highestDegree: string;
  department: string;
  employmentHistory: { institute: string; startDate: string; endDate: string }[];
  researchAreas: string;
  publications: PublicationEntry[];
  subjectsTaughtCount: number;
  subjectsTaught: string;
  softwareKnowledge: string;
  guidingPhd: boolean;
  phdGuidanceDetails: string;
  conductingSponsoredProjects: boolean;
  sponsoredProjectsDetails: string;
  designedOnlineCourses: boolean;
  onlineCoursesDetails: string;
  orcid: string;
  googleScholarUrl: string;
  scopusId: string;
  webOfScienceId: string;
  vidwanId: string;
  patents: string;
  booksAndChapters: string;
  awardsAndHonours: string;
  professionalMemberships: string;
  conferencesFdps: string;
  invitedTalks: string;
  adminResponsibilities: string;
  consultancyWork: string;
  reviewerEditorialRoles: string;
  projectsSupervised: string;
  address: string;
  linkedinUrl: string;
  personalWebsite: string;
  /** CV header and sidebar (optional): e.g. "Assistant Professor", a phone number, languages, a short summary. */
  designation?: string;
  phone?: string;
  languages?: string;
  summary?: string;
  /** CV colour scheme: cocoa (default), espresso, terracotta or sandstone. */
  cvTheme?: string;
}

/** The theory syllabus (the default) or the laboratory syllabus of a course. */
export type SyllabusKind = "theory" | "lab";

export interface SyllabusDoc {
  id: string;
  courseId: string;
  /** Left out for theory. */
  kind?: SyllabusKind;
  fileName: string;
  fileType: "pdf" | "docx" | "text";
  isScannedWarning: boolean;
  coNotApplicable: boolean;
  /** Text books, reference books and links listed at the end of the syllabus (read by AI). Left out when none. */
  references?: SyllabusReference[];
  uploadedAt: string;
}

export interface SyllabusReference {
  kind: "text" | "reference" | "link";
  citation: string;
}

export interface SyllabusTopic {
  id: string;
  courseId: string;
  /** Left out for theory topics; "lab" for laboratory experiments. */
  kind?: SyllabusKind;
  moduleName: string;
  title: string;
  /** Lecture hours for a theory topic; lab classes (sessions) for a lab experiment. */
  lectureHours: number;
  sortOrder: number;
  coIds: string[];
  plannedDate?: string;
  actualDate?: string;
  assessmentGiven?: boolean;
}

export interface AttendanceSession {
  id: string;
  courseId: string;
  sessionDate: string;
  sessionTime: string;
  labGroupLabel?: string;
  /** Syllabus topics taught in this class (3.11): fills the lesson plan's actual dates. */
  topicIds?: string[];
}

export interface AttendanceEntry {
  id: string;
  sessionId: string;
  studentId: string;
  present: boolean;
  remark: string;
  remarkVisibleToStudent: boolean;
  remarkSource: "user" | "system";
}

export interface StudentGroup {
  id: string;
  courseId: string;
  name: string;
  kind: "lab" | "team";
  studentIds: string[];
  labDay?: string;
  labTime?: string;
  room?: string;
  archived: boolean;
}

export interface QuestionItem {
  id: string;
  courseId: string;
  topicId?: string;
  coId: string;
  text: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  bloomLevel: BloomLevel;
  verb: string;
  marks: number;
  timeSec: number;
  sourceRef?: string;
  status: "draft" | "approved" | "retired";
  createdBy: "teacher" | "ai";
}

export type CASessionState =
  | "draft"
  | "approved"
  | "lecture_running"
  | "waiting_room"
  | "question_open"
  | "question_closed"
  | "paused"
  | "completed"
  | "cancelled";

export interface CASession {
  id: string;
  courseId: string;
  title: string;
  date: string;
  mode: "theory" | "lab";
  groupId?: string;
  labStage?: "pre" | "post";
  topicIds: string[];
  questionIds: string[];
  state: CASessionState;
  defaultTimeSec: number;
  qrRotationSec: number;
  negativeMarking: boolean;
  autoAttendance: boolean;
  currentQuestionIndex: number;
  questionEndsAtMs?: number;
}

export interface CAParticipant {
  sessionId: string;
  studentId: string;
  deviceId: string;
  joinedAt: string;
  lockedAt?: string;
  lockedAtQuestion?: number;
  reinstatedBy?: string;
}

export interface CAResponse {
  id: string;
  sessionId: string;
  questionId: string;
  studentId: string;
  selectedOption: number | null;
  isCorrect: boolean;
  marks: number;
  noResponse: boolean;
  responseTimeMs?: number;
  timeSource: "device" | "estimated";
  tokenSlot?: number;
  nonce: string;
}

export interface TestItem {
  id: string;
  label: string;
  coId: string;
  bloomLevel: BloomLevel;
  verb: string;
  marks: number;
}

export interface TestRecord {
  id: string;
  courseId: string;
  name: string;
  date: string;
  fullMarks: number;
  tagged: boolean;
  items: TestItem[];
  /** A retest set for these students only; it never counts toward the class's internal marks. */
  forStudentIds?: string[];
}

export interface TestMark {
  testId: string;
  studentId: string;
  itemId: string; // "total" for quick test
  marksObtained: number;
}

export interface RubricCriterion {
  name: string;
  marks: number;
  descriptor: string;
}

export interface AssignmentQuestion {
  id: string;
  prompt: string;
  coId: string;
  bloomLevel: BloomLevel;
  verb: string;
  marks: number;
  modelAnswer: string;
  /** Optional marking rubric (2 to 6 criteria adding up to `marks`). When present, AI can propose marks per criterion for the teacher to accept. */
  rubric?: RubricCriterion[];
}

export type AssignmentState =
  | "draft"
  | "scheduled"
  | "open"
  | "closed"
  | "under_evaluation"
  | "results_published";

export interface AssignmentRecord {
  id: string;
  courseId: string;
  title: string;
  mode: "pdf" | "written" | "ai" | "remedial";
  instructions: string;
  releaseAt: string;
  dueAt: string;
  allowLate: boolean;
  lateUntil?: string;
  latePenaltyPct: number;
  deliveryType: "all" | "selected" | "attendance_min";
  /** Only students whose attendance in the course is at least this many percent may take it; undefined = everyone. */
  minAttendancePct?: number;
  shuffleK?: number;
  state: AssignmentState;
  questions: AssignmentQuestion[];
}

export interface AssignmentSubmission {
  id: string;
  assignmentId: string;
  questionId: string;
  studentId: string;
  answerText: string;
  status: "draft" | "submitted" | "late" | "not_submitted";
  pasteAttempts: number;
  savedAt: string;
  submittedAt?: string;
}

export interface AssignmentEvaluation {
  submissionId: string;
  marks: number;
  comment: string;
  proposedBy: "teacher" | "ai";
  acceptedAt?: string;
  /** Why a mark was changed after results were published; the database logs it (AS-31). */
  changeReason?: string;
  /** Comments on highlighted parts of the answer (AS-26). */
  highlights?: { start: number; end: number; comment: string }[];
}

/** Who gets an assignment. No rows for an assignment = every enrolled student; otherwise one row per student who gets it. */
export interface AssignmentTarget {
  assignmentId: string;
  studentId: string;
  /** The questions this student gets (shuffle, AS-11); undefined = all of them. */
  questionIds?: string[];
}

// ---------------------------------------------------------------------------
// Phase 5: Evaluation Rubrics (3.17) and Attainments (3.18)
// ---------------------------------------------------------------------------

/** A programme outcome or programme-specific outcome used in this course's CO–PO mapping. */
export interface ProgramOutcome {
  id: string;
  courseId: string;
  kind: "PO" | "PSO";
  code: string; // PO1 … PO12, PSO1 …
  statement: string;
  sortOrder: number;
}

/** One cell of the course articulation matrix: CO × PO/PSO with strength 1–3 (3.10.3). */
export interface CoPoMapping {
  courseId: string;
  coId: string;
  poId: string;
  strength: 1 | 2 | 3;
}

export type RubricTab = "theory" | "lab";
export type RubricKind = "internal" | "external";
export type RubricSource = "direct" | "linked" | "uploaded";
/** "attendance" links the course's attendance (its id is the course id): the rubric gives each student their attendance % of its full marks. */
export type RubricLinkType = "assignment" | "ca" | "test" | "attendance";

export interface RubricLink {
  type: RubricLinkType;
  id: string;
}

/** A question of the CO-tagged end-semester paper (RB-15). */
export interface ExamItem {
  id: string;
  label: string;
  coId: string;
  bloomLevel: BloomLevel;
  marks: number;
}

export interface Rubric {
  id: string;
  courseId: string;
  tab: RubricTab;
  kind: RubricKind;
  name: string;
  fullMarks: number;
  source: RubricSource;
  /** Direct-entry rubrics: chosen by the teacher. Linked/external rubrics take tags from their items. */
  coId?: string;
  bloomLevel?: BloomLevel;
  links: RubricLink[];
  /** External rubrics: the CO-tagged end-semester question paper. */
  examItems: ExamItem[];
  /** RB-11: absences the teacher has excused, per student and linked item ("type:id"). */
  excused: { studentId: string; linkKey: string }[];
  sortOrder: number;
}

/** Marks entered or uploaded for a rubric. itemId is "total" or an exam item id. */
export interface RubricMark {
  rubricId: string;
  studentId: string;
  itemId: string;
  marks: number;
}

export interface AttainmentSettings {
  courseId: string;
  /** RB-2: full marks of each sub-category, e.g. theory internal 40. */
  sectionFullMarks: Record<string, number>; // key `${tab}:${kind}`
  /** RB-20: tabs whose rubric totals students can see. */
  publishedTabs: RubricTab[];
  /** 3.18.2 step 1: a student attains a CO when their score reaches this percentage. */
  thresholdPct: number;
  /** 3.18.2 step 2: minimum share of students for levels 1, 2 and 3. */
  levelCutsPct: [number, number, number];
  /** 3.18.1: weights of the internal components (percent). */
  weights: { ca: number; tests: number; assignments: number; rubrics: number };
  /** 3.18.2 step 4: weight of direct attainment (the rest is indirect). */
  directWeightPct: number;
  /** Course exit survey: mean rating 1–3 for each CO, and the number of respondents. */
  exitSurvey: { ratings: Record<string, number>; respondents: number };
}

/** 3.18.3 action register: one entry for each CO below its target. */
export interface AttainmentAction {
  id: string;
  courseId: string;
  coId: string;
  finding: string;
  action: string;
  owner: string;
  result: string;
  status: "open" | "in_progress" | "closed";
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Phase 6: Study Materials (3.19)
// ---------------------------------------------------------------------------

/** An extra topic for materials beyond the syllabus, e.g. "Tutorials" (SM-1). */
export interface MaterialTopic {
  id: string;
  courseId: string;
  title: string;
  sortOrder: number;
}

/** One uploaded version of a file (SM-9). */
export interface MaterialVersion {
  version: number;
  storagePath: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  /** No readable text: not usable for AI questions until a text version is uploaded (SM-7). */
  scanned: boolean;
  pageCount: number;
}

export type MaterialKind = "file" | "link" | "note";
export type MaterialVisibility = "hidden" | "visible" | "scheduled";

export interface MaterialItem {
  id: string;
  courseId: string;
  kind: MaterialKind;
  title: string;
  /** Syllabus topic ids or material topic ids; empty = Unsorted (SM-2). */
  topicIds: string[];
  url?: string;
  noteText?: string;
  versions: MaterialVersion[];
  currentVersion: number;
  visibility: MaterialVisibility;
  /** Shown only to these students (study notes for one learner); left out for the whole class. */
  audience?: string[];
  /** Scheduled release, local date-time "YYYY-MM-DDTHH:mm" (SM-10). */
  visibleFrom?: string;
  allowDownload: boolean;
  sortOrder: number;
  createdAt: string;
}

/** Text extracted from one version, page- or slide-wise (SM-7). Teacher only. */
export interface MaterialText {
  materialId: string;
  version: number;
  pages: string[];
}

/**
 * Compact AI notes for one topic, written once from its material and reused for every question
 * request until the material changes (3.15.5, SM-8). Teacher only; never shown to students.
 */
export interface TopicNote {
  courseId: string;
  topicId: string;
  /** Fingerprint of the material the notes were written from. */
  sourceKey: string;
  notes: string;
  edited: boolean;
  updatedAt: string;
}

/** First and last time a student opened an item (SM-14). Written by the student's app. */
export interface MaterialView {
  materialId: string;
  studentId: string;
  firstOpenedAt: string;
  lastOpenedAt: string;
  openCount: number;
}

/** Kinds of record that go to the Trash when deleted (kept for TRASH_DAYS, then removed for good). */
export type TrashKind = "attendance_day" | "topic" | "all_topics" | "course_outcomes" | "program_outcome" | "attainment_action" | "rubric" | "material" | "material_topic" | "test";

/**
 * A deleted item waiting in the Trash. `records` holds the removed records by collection, exactly as they
 * were, so Restore can put them back; `files` are storage paths removed only when the item is purged.
 */
export interface TrashItem {
  id: string;
  courseId: string;
  kind: TrashKind;
  label: string;
  deletedAt: string;
  records: Partial<Record<TrashCollection, unknown[]>>;
  /** Material topic only: the materials that were filed under it, re-linked on restore. */
  links?: { materialTopicId: string; materialIds: string[] };
  files: string[];
}

export type TrashCollection = Exclude<keyof WorkspaceState, "profile" | "trash">;

// ---- Question papers (DPR 3.24.1) ----------------------------------------------------------------
export type QpKind = "mcq" | "short" | "long" | "numerical" | "design";

/** One group (section) of a paper, as the institution's own format sets it out. */
export interface QpGroup {
  id: string;
  /** "Group A", "Module 1", "Part II" ... as printed. */
  title: string;
  /** What decides the group: a syllabus module, the kind of question, or something else. */
  basis: "module" | "type" | "other";
  /** For a module-wise group: the syllabus module it draws on. */
  moduleName?: string;
  /** "Answer any five questions." as printed under the group title. */
  instruction: string;
  kind: QpKind;
  /** Questions set, and questions to attempt (internal choice when attempt is less than count). */
  count: number;
  attempt: number;
  marksEach: number;
}

export interface QpTemplate {
  id: string;
  courseId: string;
  name: string;
  /** The file this format was read from, if any. */
  sourceName?: string;
  /** Printed above the questions; {course}, {code} and {semester} are filled in at export. */
  headerLines: string[];
  durationText: string;
  fullMarks: number;
  instructions: string[];
  groups: QpGroup[];
  createdAt: string;
}

export interface QpQuestion {
  id: string;
  groupId: string;
  text: string;
  marks: number;
  coId: string;
  bloomLevel: BloomLevel;
  verb: string;
  topicId?: string;
  /** Answer key and marking scheme. */
  answer: string;
}

export interface QuestionPaper {
  id: string;
  courseId: string;
  name: string;
  /** The format as it was when the paper was made. */
  template: QpTemplate;
  scope: "whole" | "partial";
  topicIds: string[];
  questions: QpQuestion[];
  /** The tagged test made from this paper (QP-6), once there is one. */
  testId?: string;
  createdAt: string;
}

export interface WorkspaceState {
  academicYears: AcademicYear[];
  semesters: Semester[];
  courses: Course[];
  students: StudentRecord[];
  courseOutcomes: CourseOutcome[];
  syllabusDocs: SyllabusDoc[];
  topics: SyllabusTopic[];
  attendanceSessions: AttendanceSession[];
  attendanceEntries: AttendanceEntry[];
  studentGroups: StudentGroup[];
  questions: QuestionItem[];
  caSessions: CASession[];
  caParticipants: CAParticipant[];
  caResponses: CAResponse[];
  tests: TestRecord[];
  testMarks: TestMark[];
  assignments: AssignmentRecord[];
  assignmentSubmissions: AssignmentSubmission[];
  assignmentEvaluations: AssignmentEvaluation[];
  assignmentTargets: AssignmentTarget[];
  programOutcomes: ProgramOutcome[];
  coPoMappings: CoPoMapping[];
  rubrics: Rubric[];
  rubricMarks: RubricMark[];
  attainmentSettings: AttainmentSettings[];
  attainmentActions: AttainmentAction[];
  qpTemplates: QpTemplate[];
  questionPapers: QuestionPaper[];
  materialTopics: MaterialTopic[];
  materials: MaterialItem[];
  materialTexts: MaterialText[];
  topicNotes: TopicNote[];
  materialViews: MaterialView[];
  trash: TrashItem[];
  profile: TeacherProfile;
}

/**
 * Remove courses and everything that belongs to them (students' course records, COs, syllabus,
 * attendance, groups, questions, CA, tests, assignments, rubrics, attainment, materials).
 * On the live site the database also cascades these rows when a course is deleted.
 */
export function removeCourses(state: WorkspaceState, courseIds: Set<string>): WorkspaceState {
  if (courseIds.size === 0) return state;
  const inCourse = (x: { courseId: string | null }) => x.courseId !== null && courseIds.has(x.courseId);
  const keep = <T extends { courseId: string | null }>(xs: T[]) => xs.filter((x) => !inCourse(x));
  const ids = <T extends { id: string; courseId: string | null }>(xs: T[]) => new Set(xs.filter(inCourse).map((x) => x.id));

  const attSessions = ids(state.attendanceSessions);
  const caSessions = ids(state.caSessions);
  const tests = ids(state.tests);
  const assignments = ids(state.assignments);
  const submissions = new Set(state.assignmentSubmissions.filter((s) => assignments.has(s.assignmentId)).map((s) => s.id));
  const rubrics = ids(state.rubrics);
  const materials = ids(state.materials);

  return {
    ...state,
    courses: state.courses.filter((c) => !courseIds.has(c.id)),
    students: keep(state.students),
    courseOutcomes: keep(state.courseOutcomes),
    syllabusDocs: keep(state.syllabusDocs),
    topics: keep(state.topics),
    attendanceSessions: keep(state.attendanceSessions),
    attendanceEntries: state.attendanceEntries.filter((e) => !attSessions.has(e.sessionId)),
    studentGroups: keep(state.studentGroups),
    questions: keep(state.questions),
    caSessions: keep(state.caSessions),
    caParticipants: state.caParticipants.filter((p) => !caSessions.has(p.sessionId)),
    caResponses: state.caResponses.filter((r) => !caSessions.has(r.sessionId)),
    tests: keep(state.tests),
    testMarks: state.testMarks.filter((m) => !tests.has(m.testId)),
    assignments: keep(state.assignments),
    assignmentSubmissions: state.assignmentSubmissions.filter((s) => !assignments.has(s.assignmentId)),
    assignmentEvaluations: state.assignmentEvaluations.filter((e) => !submissions.has(e.submissionId)),
    assignmentTargets: state.assignmentTargets.filter((t) => !assignments.has(t.assignmentId)),
    programOutcomes: keep(state.programOutcomes),
    coPoMappings: keep(state.coPoMappings),
    rubrics: keep(state.rubrics),
    rubricMarks: state.rubricMarks.filter((m) => !rubrics.has(m.rubricId)),
    attainmentSettings: keep(state.attainmentSettings),
    attainmentActions: keep(state.attainmentActions),
    qpTemplates: keep(state.qpTemplates),
    questionPapers: keep(state.questionPapers),
    materialTopics: keep(state.materialTopics),
    materials: keep(state.materials),
    materialTexts: state.materialTexts.filter((t) => !materials.has(t.materialId)),
    topicNotes: keep(state.topicNotes),
    trash: state.trash.filter((t) => !courseIds.has(t.courseId)),
    materialViews: state.materialViews.filter((v) => !materials.has(v.materialId)),
  };
}

const SESSION_KEY = "ts_demo_session";
const STATE_KEY = "ts_workspace_state_v1";

function uid(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export const INITIAL_STATE: WorkspaceState = {
  academicYears: [{ id: "ay-2026", label: "2026-2027" }],
  semesters: [
    {
      id: "sem-odd-2026",
      academicYearId: "ay-2026",
      name: "Odd",
      commencementDate: "2026-07-15",
      durationWeeks: 18,
      status: "active",
    },
  ],
  courses: [
    {
      id: "course-ece-501",
      semesterId: "sem-odd-2026",
      name: "Digital Signal Processing",
      code: "EC501",
      semesterNumber: 5,
      yearOfStudy: deriveYearOfStudy(5),
      section: "A",
      courseType: "theory",
      weeklySchedule: [
        { day: "Mon", startTime: "10:00", endTime: "11:00", room: "CB-304" },
        { day: "Wed", startTime: "11:00", endTime: "12:00", room: "CB-304" },
      ],
      internalFullMarks: 30,
      theoryCredits: 3,
      externalFullMarks: 70,
    },
  ],
  students: [
    {
      id: "stu-1",
      courseId: "course-ece-501",
      name: "Aarav Sen",
      instituteRollNo: "ECE/24/001",
      universityRollNo: "12600324001",
      email: "aarav.sen@institute.edu.in",
    },
    {
      id: "stu-2",
      courseId: "course-ece-501",
      name: "Priya Chatterjee",
      instituteRollNo: "ECE/24/002",
      universityRollNo: "12600324002",
      email: "priya.chatterjee@institute.edu.in",
    },
  ],
  courseOutcomes: [
    {
      id: "co-1",
      courseId: "course-ece-501",
      code: "CO1",
      statement: "Apply discrete-time Fourier and Z-transform methods to analyse LTI systems.",
      bloomLevel: 4,
      targetLevel: 2,
    },
    {
      id: "co-2",
      courseId: "course-ece-501",
      code: "CO2",
      statement: "Design FIR and IIR digital filters meeting given frequency specifications.",
      bloomLevel: 6,
      targetLevel: 2,
    },
  ],
  syllabusDocs: [],
  topics: [
    {
      id: "top-1",
      courseId: "course-ece-501",
      moduleName: "Module 1: Discrete-Time Signals & Systems",
      title: "Sampling theorem, aliasing, and LTI system properties",
      lectureHours: 3,
      sortOrder: 1,
      coIds: ["co-1"],
      plannedDate: "2026-07-15",
      actualDate: "2026-07-15",
      assessmentGiven: false,
    },
    {
      id: "top-2",
      courseId: "course-ece-501",
      moduleName: "Module 1: Discrete-Time Signals & Systems",
      title: "Z-transform, ROC, and inverse Z-transform",
      lectureHours: 4,
      sortOrder: 2,
      coIds: ["co-1"],
      plannedDate: "2026-07-22",
      assessmentGiven: false,
    },
    {
      id: "top-3",
      courseId: "course-ece-501",
      moduleName: "Module 2: Digital Filter Design",
      title: "FIR filter design using windowing methods",
      lectureHours: 4,
      sortOrder: 3,
      coIds: ["co-2"],
      plannedDate: "2026-08-05",
      assessmentGiven: false,
    },
  ],
  attendanceSessions: [
    {
      id: "att-sess-1",
      courseId: "course-ece-501",
      sessionDate: "2026-07-15",
      sessionTime: "10:00",
    },
  ],
  attendanceEntries: [
    {
      id: "att-ent-1",
      sessionId: "att-sess-1",
      studentId: "stu-1",
      present: true,
      remark: "Active participation in derivation",
      remarkVisibleToStudent: true,
      remarkSource: "user",
    },
    {
      id: "att-ent-2",
      sessionId: "att-sess-1",
      studentId: "stu-2",
      present: true,
      remark: "",
      remarkVisibleToStudent: false,
      remarkSource: "user",
    },
  ],
  studentGroups: [],
  questions: [
    {
      id: "q-ca-1",
      courseId: "course-ece-501",
      topicId: "top-1",
      coId: "co-1",
      text: "To avoid aliasing when sampling a band-limited signal with maximum frequency fm, the sampling rate fs must satisfy:",
      options: ["fs < fm", "fs = fm", "fs >= 2 fm", "fs <= 2 fm"],
      correctIndex: 2,
      explanation: "By Nyquist-Shannon sampling theorem, fs >= 2 fm prevents spectral overlap.",
      bloomLevel: 2,
      verb: "explain",
      marks: 1,
      timeSec: 30,
      sourceRef: "Module 1, Slide 4",
      status: "approved",
      createdBy: "teacher",
    },
    {
      id: "q-ca-2",
      courseId: "course-ece-501",
      topicId: "top-2",
      coId: "co-1",
      text: "A causal LTI system is BIBO stable if and only if the Region of Convergence (ROC) of H(z):",
      options: [
        "Contains the unit circle |z| = 1",
        "Lies strictly inside |z| = 0.5",
        "Excludes z = infinity",
        "Is a finite-width ring",
      ],
      correctIndex: 0,
      explanation: "Causality + stability requires all poles inside the unit circle so ROC includes |z| = 1.",
      bloomLevel: 4,
      verb: "analyse",
      marks: 1,
      timeSec: 45,
      sourceRef: "Module 1, Slide 12",
      status: "approved",
      createdBy: "teacher",
    },
  ],
  caSessions: [
    {
      id: "ca-sess-demo",
      courseId: "course-ece-501",
      title: "Lecture 1 Quick Check — Sampling & Z-Transform",
      date: "2026-07-15",
      mode: "theory",
      topicIds: ["top-1", "top-2"],
      questionIds: ["q-ca-1", "q-ca-2"],
      state: "approved",
      defaultTimeSec: 30,
      qrRotationSec: 10,
      negativeMarking: false,
      autoAttendance: true,
      currentQuestionIndex: 0,
    },
  ],
  caParticipants: [],
  caResponses: [],
  tests: [
    {
      id: "test-ct1",
      courseId: "course-ece-501",
      name: "Class Test 1",
      date: "2026-08-10",
      fullMarks: 15,
      tagged: true,
      items: [
        { id: "ti-1", label: "Q1 (Z-Transform)", coId: "co-1", bloomLevel: 3, verb: "calculate", marks: 7 },
        { id: "ti-2", label: "Q2 (FIR Design)", coId: "co-2", bloomLevel: 5, verb: "evaluate", marks: 8 },
      ],
    },
  ],
  testMarks: [
    { testId: "test-ct1", studentId: "stu-1", itemId: "ti-1", marksObtained: 6 },
    { testId: "test-ct1", studentId: "stu-1", itemId: "ti-2", marksObtained: 7 },
    { testId: "test-ct1", studentId: "stu-2", itemId: "ti-1", marksObtained: 5 },
    { testId: "test-ct1", studentId: "stu-2", itemId: "ti-2", marksObtained: 6.5 },
  ],
  assignments: [
    {
      id: "asg-1",
      courseId: "course-ece-501",
      title: "Assignment 1: Filter Design & Stability",
      mode: "written",
      instructions: "Show all steps clearly. Use LaTeX notation for transfer functions.",
      releaseAt: "2026-08-01T09:00",
      dueAt: "2026-08-20T23:59",
      allowLate: false,
      latePenaltyPct: 0,
      deliveryType: "all",
      state: "open",
      questions: [
        {
          id: "aq-1",
          prompt: "Design a linear-phase FIR low-pass filter using Hamming window for fc = 1 kHz, fs = 8 kHz, N = 7.",
          coId: "co-2",
          bloomLevel: 6,
          verb: "design",
          marks: 10,
          modelAnswer: "Compute wc = 2*pi*fc/fs = pi/4; compute hd[n] = sin(wc*(n-3))/(pi*(n-3)); multiply by Hamming window w[n].",
        },
      ],
    },
  ],
  assignmentSubmissions: [],
  assignmentEvaluations: [],
  assignmentTargets: [],
  programOutcomes: [],
  coPoMappings: [],
  rubrics: [],
  rubricMarks: [],
  attainmentSettings: [],
  attainmentActions: [],
  qpTemplates: [],
  questionPapers: [],
  materialTopics: [],
  materials: [],
  materialTexts: [],
  topicNotes: [],
  trash: [],
  materialViews: [],
  profile: {
    fullName: "Dr. Pilot Faculty",
    email: "faculty.demo@institute.edu.in",
    avatarUrl: "",
    dateOfBirth: "",
    highestDegree: "Ph.D. (Engineering)",
    department: "Electronics & Communication Engineering",
    employmentHistory: [
      { institute: "Demo Institute of Technology", startDate: "2018-08-01", endDate: "" },
    ],
    researchAreas: "Signal Processing, Embedded Systems, Engineering Education",
    publications: [],
    subjectsTaughtCount: 4,
    subjectsTaught: "Digital Signal Processing, Signals & Systems, Microprocessors, Embedded Systems",
    softwareKnowledge: "MATLAB, Python, TypeScript",
    guidingPhd: false,
    phdGuidanceDetails: "",
    conductingSponsoredProjects: false,
    sponsoredProjectsDetails: "",
    designedOnlineCourses: false,
    onlineCoursesDetails: "",
    orcid: "",
    googleScholarUrl: "",
    scopusId: "",
    webOfScienceId: "",
    vidwanId: "",
    patents: "",
    booksAndChapters: "",
    awardsAndHonours: "",
    professionalMemberships: "IEEE, IETE",
    conferencesFdps: "",
    invitedTalks: "",
    adminResponsibilities: "",
    consultancyWork: "",
    reviewerEditorialRoles: "",
    projectsSupervised: "",
    address: "Demo Institute of Technology, Kolkata",
    linkedinUrl: "",
    personalWebsite: "",
  },
};

export function getDemoSession(): DemoSession | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DemoSession;
  } catch {
    return null;
  }
}

export function setDemoSession(session: DemoSession): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

// SEC-38: Clear cached personal data on sign-out
export function clearSessionAndCache(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(SESSION_KEY);
  if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: "CLEAR_USER_CACHE" });
  }
}

export function loadWorkspaceState(): WorkspaceState {
  if (typeof window === "undefined") return INITIAL_STATE;
  const raw = window.localStorage.getItem(STATE_KEY);
  if (!raw) {
    window.localStorage.setItem(STATE_KEY, JSON.stringify(INITIAL_STATE));
    return INITIAL_STATE;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceState>;
    return {
      ...INITIAL_STATE,
      ...parsed,
      profile: {
        ...INITIAL_STATE.profile,
        ...(parsed.profile ?? {}),
      },
      syllabusDocs: parsed.syllabusDocs ?? INITIAL_STATE.syllabusDocs,
      topics: parsed.topics ?? INITIAL_STATE.topics,
      attendanceSessions: parsed.attendanceSessions ?? INITIAL_STATE.attendanceSessions,
      attendanceEntries: parsed.attendanceEntries ?? INITIAL_STATE.attendanceEntries,
      studentGroups: parsed.studentGroups ?? INITIAL_STATE.studentGroups,
      questions: parsed.questions ?? INITIAL_STATE.questions,
      caSessions: parsed.caSessions ?? INITIAL_STATE.caSessions,
      caParticipants: parsed.caParticipants ?? INITIAL_STATE.caParticipants,
      caResponses: parsed.caResponses ?? INITIAL_STATE.caResponses,
      tests: parsed.tests ?? INITIAL_STATE.tests,
      testMarks: parsed.testMarks ?? INITIAL_STATE.testMarks,
      assignments: parsed.assignments ?? INITIAL_STATE.assignments,
      assignmentSubmissions: parsed.assignmentSubmissions ?? INITIAL_STATE.assignmentSubmissions,
      assignmentEvaluations: parsed.assignmentEvaluations ?? INITIAL_STATE.assignmentEvaluations,
      assignmentTargets: parsed.assignmentTargets ?? [],
      programOutcomes: parsed.programOutcomes ?? [],
      coPoMappings: parsed.coPoMappings ?? [],
      rubrics: parsed.rubrics ?? [],
      rubricMarks: parsed.rubricMarks ?? [],
      attainmentSettings: parsed.attainmentSettings ?? [],
      attainmentActions: parsed.attainmentActions ?? [],
      qpTemplates: parsed.qpTemplates ?? [],
      questionPapers: parsed.questionPapers ?? [],
      materialTopics: parsed.materialTopics ?? [],
      materials: parsed.materials ?? [],
      materialTexts: parsed.materialTexts ?? [],
      topicNotes: parsed.topicNotes ?? [],
      trash: parsed.trash ?? [],
      materialViews: parsed.materialViews ?? [],
    };
  } catch {
    return INITIAL_STATE;
  }
}

export function saveWorkspaceState(state: WorkspaceState): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STATE_KEY, JSON.stringify(state));
}

export function createId(): string {
  return uid();
}

export function cleanText(v: string): string {
  return sanitizePlainText(v);
}
