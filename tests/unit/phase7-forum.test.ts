import { describe, expect, it } from "vitest";
import {
  allowedScopes,
  badgeList,
  badgesFor,
  canAccessForumItem,
  canDelete,
  canEdit,
  canMarkup,
  canModerate,
  displayAuthor,
  rubricFromScores,
  type ForumUser,
  type PostRecord,
} from "../../src/lib/forum";

const user = (p: Partial<ForumUser>): ForumUser => ({ id: "u", name: "U", role: "student", teaches: [], enrolled: {}, groups: [], ...p });
const teacher = user({ id: "t", role: "teacher", teaches: ["c1", "c2", "c3"] });
const student = user({ id: "s", enrolled: { c1: "rec-s" }, groups: ["g1"] });
const other = user({ id: "s2", enrolled: { c1: "rec-s2" } });
const outsider = user({ id: "x", enrolled: { c9: "rec-x" } });
const admin = user({ id: "a", role: "admin" });
const facX = user({ id: "fx", role: "teacher" });
const facY = user({ id: "fy", role: "teacher" });
const facZ = user({ id: "fz", role: "teacher" });

const post = (p: Partial<PostRecord>): PostRecord => ({
  id: "p",
  channel: "COURSE",
  scope: "COURSE_ALL",
  courseId: "c1",
  groupId: null,
  authorId: "s",
  authorStudentId: "rec-s",
  authorName: "S",
  authorRole: "student",
  title: "Q",
  content: "",
  anonymous: false,
  pinned: false,
  locked: false,
  status: "open",
  acceptedReplyId: null,
  targetUserIds: [],
  attachments: [],
  createdAt: new Date().toISOString(),
  editedAt: null,
  ...p,
});

describe("C.4 forum privacy and access (TypeScript guard)", () => {
  it("#1 signed out: rejected", () => {
    expect(canAccessForumItem(null, post({}))).toBe(false);
  });

  it("#2 a student outside the course sees nothing of it", () => {
    expect(canAccessForumItem(outsider, post({}))).toBe(false);
  });

  it("#3 PRIVATE_TEACHER: only its author and the course teacher", () => {
    const p = post({ scope: "PRIVATE_TEACHER" });
    expect(canAccessForumItem(student, p)).toBe(true);
    expect(canAccessForumItem(teacher, p)).toBe(true);
    expect(canAccessForumItem(other, p)).toBe(false);
  });

  it("#4 an institute admin cannot open a course or group forum", () => {
    expect(canAccessForumItem(admin, post({}))).toBe(false);
    expect(canAccessForumItem(admin, post({ channel: "GROUP", scope: "GROUP", groupId: "g1" }))).toBe(false);
  });

  it("#5 a teacher may post to all their courses", () => {
    expect(allowedScopes(teacher, "COURSE", "c1")).toContain("ALL_MY_COURSES");
    expect(allowedScopes(student, "COURSE", "c1")).toEqual(["COURSE_ALL", "PRIVATE_TEACHER"]);
  });

  it("#6 faculty posts are private to admins; another faculty member cannot see them", () => {
    expect(allowedScopes(facX, "FACULTY")).toEqual(["PRIVATE_ADMIN"]);
    const p = post({ channel: "FACULTY", scope: "PRIVATE_ADMIN", courseId: null, authorId: "fx", authorRole: "teacher" });
    expect(canAccessForumItem(facX, p)).toBe(true);
    expect(canAccessForumItem(admin, p)).toBe(true);
    expect(canAccessForumItem(facY, p)).toBe(false);
    expect(canAccessForumItem(student, p)).toBe(false);
  });

  it("#7 SELECTED_FACULTY reaches only the targets", () => {
    const p = post({ channel: "FACULTY", scope: "SELECTED_FACULTY", courseId: null, authorId: "a", authorRole: "admin", targetUserIds: ["fx", "fy"] });
    expect([facX, facY, facZ].map((u) => canAccessForumItem(u, p))).toEqual([true, true, false]);
    const b = { ...p, scope: "BROADCAST_FACULTY" as const, targetUserIds: [] };
    expect([facX, facY, facZ, student].map((u) => canAccessForumItem(u, b))).toEqual([true, true, true, false]);
  });

  it("group posts: members and the course teacher only", () => {
    const g = post({ channel: "GROUP", scope: "GROUP", groupId: "g1" });
    expect(canAccessForumItem(student, g)).toBe(true);
    expect(canAccessForumItem(teacher, g)).toBe(true);
    expect(canAccessForumItem(other, g)).toBe(false);
  });

  it("#9 mark-ups: not in the faculty channel and not on one's own post", () => {
    const facultyPost = post({ channel: "FACULTY", scope: "PRIVATE_ADMIN", courseId: null });
    expect(canMarkup(teacher, facultyPost, { authorId: "fx", authorRole: "teacher" })).toBe(false);
    expect(canMarkup(teacher, post({}), { authorId: "t", authorRole: "teacher" })).toBe(false);
    expect(canMarkup(teacher, post({}), { authorId: "s", authorRole: "student" })).toBe(true);
    expect(canMarkup(student, post({}), { authorId: "s2", authorRole: "student" })).toBe(false);
  });

  it("#10 a net score of 30 shows Iron, Copper and Silver", () => {
    expect(badgeList(30).map((b) => b.badge)).toEqual(["Iron Contributor", "Copper Contributor", "Silver Scholar"]);
  });
});

describe("FD-13 badge engine", () => {
  it("follows the 100-point cycle", () => {
    expect(badgesFor(9)).toEqual({ "Iron Contributor": 0, "Copper Contributor": 0, "Silver Scholar": 0, "Gold Innovator": 0, "Diamond Pioneer": 0 });
    expect(badgesFor(50)["Diamond Pioneer"]).toBe(1);
    expect(badgesFor(90)).toEqual({ "Iron Contributor": 2, "Copper Contributor": 2, "Silver Scholar": 2, "Gold Innovator": 2, "Diamond Pioneer": 1 });
    expect(badgesFor(100)).toEqual({ "Iron Contributor": 0, "Copper Contributor": 0, "Silver Scholar": 0, "Gold Innovator": 0, "Diamond Pioneer": 3 });
    expect(badgesFor(215)).toEqual({ "Iron Contributor": 1, "Copper Contributor": 0, "Silver Scholar": 0, "Gold Innovator": 0, "Diamond Pioneer": 6 });
    expect(badgesFor(-12)["Iron Contributor"]).toBe(0);
  });
});

describe("FD-7 to FD-9 and FD-14", () => {
  it("edit within 15 minutes, by the author only", () => {
    const now = Date.parse("2026-12-08T10:00:00Z");
    expect(canEdit(student, { authorId: "s", createdAt: "2026-12-08T09:46:00Z" }, now)).toBe(true);
    expect(canEdit(student, { authorId: "s", createdAt: "2026-12-08T09:44:00Z" }, now)).toBe(false);
    expect(canEdit(teacher, { authorId: "s", createdAt: "2026-12-08T09:59:00Z" }, now)).toBe(false);
  });

  it("delete: author while unanswered; the teacher always in their course", () => {
    const p = post({});
    expect(canDelete(student, p, { authorId: "s" }, 0)).toBe(true);
    expect(canDelete(student, p, { authorId: "s" }, 1)).toBe(false);
    expect(canDelete(other, p, { authorId: "s" }, 0)).toBe(false);
    expect(canDelete(teacher, p, { authorId: "s" }, 4)).toBe(true);
  });

  it("moderation belongs to the course teacher, or an admin in the faculty channel", () => {
    expect(canModerate(teacher, post({}))).toBe(true);
    expect(canModerate(student, post({}))).toBe(false);
    expect(canModerate(admin, post({ channel: "FACULTY", courseId: null }))).toBe(true);
  });

  it("anonymous questions hide the name from classmates, not from the teacher", () => {
    const item = { authorId: "s", authorName: "Riya", anonymous: true };
    expect(displayAuthor(other, item, "c1")).toBe("Anonymous classmate");
    expect(displayAuthor(teacher, item, "c1")).toBe("Riya");
    expect(displayAuthor(student, item, "c1")).toBe("Riya");
  });

  it("rubric pre-fill scales to the top score", () => {
    expect(rubricFromScores([{ studentId: "a", net: 12 }, { studentId: "b", net: 5 }, { studentId: "c", net: -3 }], 5)).toEqual([
      { studentId: "a", marks: 5 },
      { studentId: "b", marks: 2 },
      { studentId: "c", marks: 0 },
    ]);
  });
});
