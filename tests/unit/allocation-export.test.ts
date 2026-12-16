import { describe, expect, it } from "vitest";
import { allocationSheets } from "../../src/lib/allocation-export";

describe("allocation export", () => {
  const a = {
    courses: [{ courseId: "c1", code: "EC501", name: "EM", type: "theory", section: "A", semester: "05", teacher: "Dr One", students: 2 }, { courseId: "c2", code: "EC502", name: "SS", type: "theory", section: null, semester: "05", teacher: "Dr Two", students: 1 }],
    students: [{ roll: "r1", name: "A", courses: ["c1", "c2"] }, { roll: "r2", name: "B", courses: ["c1"] }],
    emptyCourses: [], teachersWithoutCourses: ["Dr Idle"], duplicates: [],
  };
  const checks = { offeringsWithoutCourse: [{ code: "EC503", name: "X", semester: 5, section: "A" }], rosterNotEnrolled: [{ roll: "r9", name: "Roster", semester: 5, section: "A" }], missingFromSubject: [{ roll: "r2", name: "B", semester: 5, section: "A", missing: ["EC502"] }] };
  it("has the matrix with teacher and size rows, then one line per check", () => {
    const [m, c] = allocationSheets(a, checks);
    expect(m!.rows[0]).toEqual(["Roll no", "Student", "EC501 (A)", "EC502"]);
    expect(m!.rows[1]).toEqual(["", "Teacher", "Dr One", "Dr Two"]);
    expect(m!.rows[3]).toEqual(["R1", "A", "Yes", "Yes"]);
    expect(m!.rows[4]).toEqual(["R2", "B", "Yes", ""]);
    expect(c!.rows.map((r) => r[0])).toEqual(["Check", "Teacher with no course", "Offering with no course", "On the roster but in no course", "Not in every subject of the section"]);
  });
  it("works without the checks", () => {
    expect(allocationSheets(a, null)[1]!.rows).toHaveLength(2);
  });
});
