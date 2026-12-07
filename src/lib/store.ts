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
  internalFullMarks?: number;
  externalFullMarks?: number;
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
}

export interface TeacherProfile {
  fullName: string;
  email: string;
  dateOfBirth: string;
  highestDegree: string;
  department: string;
  researchAreas: string;
  softwareKnowledge: string;
  linkedinUrl: string;
  orcid: string;
  employmentHistory: { institute: string; startDate: string; endDate: string }[];
  publications: string[];
}

export interface SyllabusDoc {
  id: string;
  courseId: string;
  fileName: string;
  fileType: "pdf" | "docx" | "text";
  isScannedWarning: boolean;
  coNotApplicable: boolean;
  uploadedAt: string;
}

export interface SyllabusTopic {
  id: string;
  courseId: string;
  moduleName: string;
  title: string;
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
  profile: TeacherProfile;
}

const SESSION_KEY = "ts_demo_session";
const STATE_KEY = "ts_workspace_state_v1";

function uid(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const INITIAL_STATE: WorkspaceState = {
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
      externalFullMarks: 70,
    },
  ],
  students: [
    {
      id: "stu-1",
      courseId: "course-ece-501",
      name: "Aarav Sen",
      instituteRollNo: "HITK/ECE/24/001",
      universityRollNo: "12600324001",
      email: "aarav.sen@heritageit.edu.in",
    },
    {
      id: "stu-2",
      courseId: "course-ece-501",
      name: "Priya Chatterjee",
      instituteRollNo: "HITK/ECE/24/002",
      universityRollNo: "12600324002",
      email: "priya.chatterjee@heritageit.edu.in",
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
  profile: {
    fullName: "Dr. Pilot Faculty",
    email: "faculty.pilot@heritageit.edu.in",
    dateOfBirth: "",
    highestDegree: "Ph.D. (Engineering)",
    department: "Electronics & Communication Engineering",
    researchAreas: "Signal Processing, Embedded Systems, Engineering Education",
    softwareKnowledge: "MATLAB, Python, TypeScript",
    linkedinUrl: "",
    orcid: "",
    employmentHistory: [
      { institute: "Heritage Institute of Technology, Kolkata", startDate: "2018-08-01", endDate: "" },
    ],
    publications: [],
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
      syllabusDocs: parsed.syllabusDocs ?? INITIAL_STATE.syllabusDocs,
      topics: parsed.topics ?? INITIAL_STATE.topics,
      attendanceSessions: parsed.attendanceSessions ?? INITIAL_STATE.attendanceSessions,
      attendanceEntries: parsed.attendanceEntries ?? INITIAL_STATE.attendanceEntries,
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
