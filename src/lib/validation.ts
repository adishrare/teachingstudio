import { z } from "zod";

// SEC-23: Schema validation for all forms and imports.

export const academicYearSchema = z.object({
  label: z
    .string()
    .regex(/^\d{4}-\d{4}$/, "Academic year must be in YYYY-YYYY format (e.g. 2026-2027)")
    .refine((val) => {
      const [start, end] = val.split("-").map(Number);
      return start !== undefined && end !== undefined && end === start + 1;
    }, "End year must be start year + 1"),
});

export const semesterSchema = z.object({
  academicYearId: z.string().min(1, "Select an academic year"),
  name: z.enum(["Odd", "Even"]),
  commencementDate: z.string().min(1, "Commencement date is required"),
  durationWeeks: z.number().int().positive().max(52).optional(),
});

export const scheduleSlotSchema = z.object({
  day: z.enum(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]),
  startTime: z.string().min(1),
  endTime: z.string().min(1),
  room: z.string().min(1, "Room number is required").max(40),
});

export const courseSchema = z.object({
  semesterId: z.string().min(1, "Select a semester"),
  name: z.string().min(2, "Course name is required").max(120),
  code: z.string().min(2, "Course code is required").max(30),
  semesterNumber: z.number().int().min(1).max(12),
  section: z.string().max(20).optional(),
  courseType: z.enum(["theory", "sessional", "integrated"]),
  weeklySchedule: z.array(scheduleSlotSchema).min(1, "Add at least one weekly class slot and room"),
  internalFullMarks: z.number().min(0).max(500).optional(),
  externalFullMarks: z.number().min(0).max(500).optional(),
});

export const studentSchema = z.object({
  name: z.string().min(2, "Student name is required").max(120),
  instituteRollNo: z.string().min(2, "Institute roll number is required").max(40),
  universityRollNo: z.string().min(2, "University roll number is required").max(40),
  email: z.string().email("Valid email address is required"),
  contactNumber: z.string().max(20).optional(),
  parentEmail: z.string().email("Valid parent email").optional().or(z.literal("")),
});

export const courseOutcomeSchema = z.object({
  code: z.string().regex(/^CO\d+$/i, "Use format CO1, CO2, ..."),
  statement: z.string().min(5, "CO statement is required").max(500),
  bloomLevel: z.number().int().min(1).max(6),
  targetLevel: z.number().min(0).max(3).default(2),
});

export const helpRequestSchema = z.object({
  name: z.string().min(2, "Name is required").max(100),
  department: z.string().min(2, "Department is required").max(100),
  role: z.enum(["Teacher", "Student", "HoD / Admin", "Coordinator", "Other"]),
  email: z.string().email("Valid email is required"),
  message: z.string().min(10, "Please include a short message (min 10 chars)").max(2000),
});

export const otpEmailSchema = z.object({
  email: z.string().email("Enter a valid HITK email address"),
});
