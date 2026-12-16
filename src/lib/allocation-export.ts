/** Excel and PDF of the allocation matrix (DA-10): students by subjects with the teacher of each subject, and the checks. */
import { writeXlsx } from "./matrix-export";
import type { Allocation, AllocationChecks } from "./admin";

type Cell = string | number | null;
const label = (c: Allocation["courses"][number]) => `${c.code}${c.section ? ` (${c.section})` : ""}`;

export function allocationSheets(a: Allocation, checks: AllocationChecks | null): { name: string; rows: Cell[][] }[] {
  const matrix: Cell[][] = [
    ["Roll no", "Student", ...a.courses.map(label)],
    ["", "Teacher", ...a.courses.map((c) => c.teacher)],
    ["", "Students", ...a.courses.map((c) => c.students)],
    ...a.students.map((s) => [s.roll.toUpperCase(), s.name, ...a.courses.map((c) => (s.courses.includes(c.courseId) ? "Yes" : ""))] as Cell[]),
  ];
  const sheets = [{ name: "Allocation", rows: matrix }];
  const flags: Cell[][] = [["Check", "Item", "Detail"]];
  for (const c of a.emptyCourses) flags.push(["Course with no students", `${c.code} ${c.name}`, c.teacher]);
  for (const t of a.teachersWithoutCourses) flags.push(["Teacher with no course", t, ""]);
  for (const d of a.duplicates) flags.push(["Possible duplicate record", d.roll.toUpperCase(), d.emails.join(", ")]);
  for (const o of checks?.offeringsWithoutCourse ?? []) flags.push(["Offering with no course", `${o.code} ${o.name}`, `Semester ${o.semester}${o.section ? `, section ${o.section}` : ""}`]);
  for (const r of checks?.rosterNotEnrolled ?? []) flags.push(["On the roster but in no course", `${r.roll.toUpperCase()} ${r.name}`, `Semester ${r.semester}${r.section ? `, section ${r.section}` : ""}`]);
  for (const m of checks?.missingFromSubject ?? []) flags.push(["Not in every subject of the section", `${m.roll.toUpperCase()} ${m.name}`, `Missing ${m.missing.join(", ")}`]);
  sheets.push({ name: "Checks", rows: flags });
  return sheets;
}
export const allocationXlsx = (a: Allocation, checks: AllocationChecks | null) => writeXlsx(allocationSheets(a, checks));

/** Landscape A4. The subjects are split over several column blocks when there are many. */
export async function allocationPdf(a: Allocation, checks: AllocationChecks | null, title: string): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "landscape" });
  const W = 297, H = 210, M = 10, first = 62, colW = 22, perPage = Math.max(1, Math.floor((W - 2 * M - first) / colW));
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text(title, M, M + 4);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  doc.text(`Generated ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}. A dot means the student is enrolled in the subject.`, M, M + 9);
  for (let b = 0; b < Math.max(1, Math.ceil(a.courses.length / perPage)); b++) {
    const cols = a.courses.slice(b * perPage, (b + 1) * perPage);
    let y = M + 16;
    const head = () => {
      doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.text("Student", M, y + 3);
      cols.forEach((c, i) => { const x = M + first + i * colW; doc.text(label(c).slice(0, 14), x, y + 3); doc.setFont("helvetica", "normal"); doc.setFontSize(6); doc.text(c.teacher.slice(0, 18), x, y + 6.5); doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); });
      y += 9; doc.setFont("helvetica", "normal"); doc.setFontSize(7.5);
    };
    if (b > 0) { doc.addPage(); y = M; }
    head();
    for (const s of a.students) {
      if (y + 4.5 > H - M) { doc.addPage(); y = M; head(); }
      doc.text(`${s.name} (${s.roll.toUpperCase()})`.slice(0, 40), M, y + 3);
      cols.forEach((c, i) => { if (s.courses.includes(c.courseId)) doc.text("•", M + first + i * colW + 3, y + 3); });
      y += 4.5;
    }
  }
  const flags = allocationSheets(a, checks)[1]!.rows.slice(1);
  if (flags.length) {
    doc.addPage(); let y = M + 4;
    doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text("Checks", M, y); y += 7;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5);
    for (const f of flags) { if (y > H - M) { doc.addPage(); y = M + 4; } doc.text(`${f[0]}: ${f[1]}${f[2] ? ` (${f[2]})` : ""}`.slice(0, 150), M, y); y += 4.8; }
  }
  return doc.output("blob");
}
