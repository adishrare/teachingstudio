/** "Download my data" (ST-8): a ZIP of a student's own profile, marks, submissions and attendance. Nothing about other students. */
import JSZip from "jszip";
import { myAssignmentResults, myAttendance, myCaResults, myCourses, myTestResults, type StudentProfile } from "./student-data";

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
const safe = (s: string) => s.replace(/[^A-Za-z0-9 _.-]+/g, "").trim().slice(0, 40) || "course";

export async function buildMyDataZip(profile: StudentProfile): Promise<Blob> {
  const zip = new JSZip();
  zip.file("README.txt", [
    "Your data from Wingfold Edu",
    `Prepared ${new Date().toLocaleString("en-IN")}.`,
    "",
    "This file holds your own profile, marks, answers and attendance. It holds nothing about other students.",
    "Class averages and the rest of the class are not included.",
    "To correct something, or to ask for deletion, use the buttons on your profile page.",
  ].join("\r\n"));
  zip.file("profile.csv", csv([
    ["Name", "Email", "Institute roll number", "University roll number", "Phone", "Parent email"],
    ...(profile.rolls.length ? profile.rolls : [{ instituteRollNo: "", universityRollNo: "" }]).map((r) => [profile.name, profile.email, r.instituteRollNo, r.universityRollNo, profile.phone, profile.parentEmail]),
  ]));
  const courses = await myCourses();
  for (const c of courses) {
    const dir = zip.folder(`${safe(c.code)} ${safe(c.name)}`)!;
    const [tests, att, ca, asg] = await Promise.all([myTestResults(c.id), myAttendance(c.id), myCaResults(c.id), myAssignmentResults(c.id)]);
    dir.file("tests.csv", csv([["Test", "Date", "Full marks", "Marks obtained"], ...tests.map((t) => [t.name, t.date, t.fullMarks, t.obtained])]));
    dir.file("attendance.csv", csv([["Date", "Time", "Present", "Remark"], ...att.map((a) => [a.date, a.time, a.present ? "Present" : "Absent", a.remark ?? ""])]));
    dir.file("continuous-assessment.csv", csv([
      ["Session date", "Question", "Your answer", "Correct answer", "Marks", "Out of"],
      ...ca.flatMap((s) => s.questions.map((q) => [s.at, q.text, q.selected === null ? "" : q.options[q.selected] ?? "", q.options[q.correctIndex] ?? "", q.marks, q.maxMarks])),
    ]));
    dir.file("assignments.csv", csv([
      ["Assignment", "Question", "Your answer", "Marks", "Out of", "Teacher comment"],
      ...asg.flatMap((a) => a.questions.map((q) => [a.title, q.prompt, q.answer, q.obtained, q.maxMarks, q.comment])),
    ]));
  }
  return zip.generateAsync({ type: "blob" });
}
