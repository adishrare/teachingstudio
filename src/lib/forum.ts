/**
 * Forum Discussion (3.22): shared types, the single access guard (FD-1, FD-2), posting rules and
 * the badge engine (FD-13). The database applies the same rules in SQL (migration 008); this copy
 * runs the local preview and decides which buttons to show. Both are tested against Appendix C.4.
 */

export type Channel = "COURSE" | "GROUP" | "FACULTY";
export type Scope =
  | "COURSE_ALL"
  | "PRIVATE_TEACHER"
  | "ALL_MY_COURSES"
  | "GROUP"
  | "PRIVATE_ADMIN"
  | "SELECTED_FACULTY"
  | "BROADCAST_FACULTY"
  | "COLLAB_ALL"
  | "COLLAB_DIRECT";
export type ItemType = "post" | "reply";
export type ForumRole = "student" | "teacher" | "admin" | "collaborator";

export const EDIT_WINDOW_MS = 15 * 60 * 1000; // FD-7
export const MAX_ATTACHMENTS = 5; // FD-4
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export interface ForumUser {
  id: string;
  name: string;
  role: ForumRole;
  /** Course ids the user teaches (teachers). */
  teaches: string[];
  /** Course id → the user's student record id (students). */
  enrolled: Record<string, string>;
  /** Group ids the user's student records belong to. */
  groups: string[];
  /** Course ids the user takes part in as a guest collaborator. */
  collab?: string[];
}

export interface Attachment {
  name: string;
  size: number;
  type: string;
  path: string;
  hostedOn: "APP_STORAGE" | "GOOGLE_DRIVE";
}

export interface PostRecord {
  id: string;
  channel: Channel;
  scope: Scope;
  courseId: string | null;
  groupId: string | null;
  authorId: string;
  authorStudentId: string | null;
  authorName: string;
  authorRole: ForumRole;
  title: string;
  content: string;
  anonymous: boolean;
  pinned: boolean;
  locked: boolean;
  status: "open" | "resolved";
  acceptedReplyId: string | null;
  targetUserIds: string[];
  attachments: Attachment[];
  createdAt: string;
  editedAt: string | null;
}

export interface ReplyRecord {
  id: string;
  postId: string;
  authorId: string;
  authorStudentId: string | null;
  authorName: string;
  authorRole: ForumRole;
  content: string;
  attachments: Attachment[];
  createdAt: string;
  editedAt: string | null;
}

/** FD-1/FD-2: the one guard every forum action calls. */
export function canAccessForumItem(user: ForumUser | null, post: Pick<PostRecord, "channel" | "scope" | "courseId" | "groupId" | "authorId" | "targetUserIds">): boolean {
  if (!user) return false;
  if (post.channel === "COURSE") {
    if (!post.courseId) return false;
    if (user.teaches.includes(post.courseId)) return true;
    const direct = post.authorId === user.id || post.targetUserIds.includes(user.id);
    if (user.collab?.includes(post.courseId)) return post.scope === "COLLAB_DIRECT" ? direct : post.scope === "COURSE_ALL" || post.scope === "ALL_MY_COURSES" || post.scope === "COLLAB_ALL";
    if (!(post.courseId in user.enrolled)) return false;
    if (post.scope === "COLLAB_DIRECT") return direct;
    return post.scope !== "PRIVATE_TEACHER" || post.authorId === user.id;
  }
  if (post.channel === "GROUP") {
    if (!post.courseId || !post.groupId) return false;
    return user.teaches.includes(post.courseId) || user.groups.includes(post.groupId);
  }
  // FACULTY: students never; admins see all; faculty see their own, broadcasts and posts targeting them.
  if (user.role === "student") return false;
  if (user.role === "admin") return true;
  return post.authorId === user.id || post.scope === "BROADCAST_FACULTY" || (post.scope === "SELECTED_FACULTY" && post.targetUserIds.includes(user.id));
}

/** Scopes a user may choose in a channel (3.22.2). Faculty posts are forced to PRIVATE_ADMIN. */
export function allowedScopes(user: ForumUser, channel: Channel, courseId?: string | null): Scope[] {
  if (channel === "COURSE") {
    if (courseId && user.teaches.includes(courseId)) return ["COURSE_ALL", "ALL_MY_COURSES"];
    if (courseId && user.collab?.includes(courseId)) return ["COLLAB_ALL", "COLLAB_DIRECT"];
    if (courseId && courseId in user.enrolled) return ["COURSE_ALL", "PRIVATE_TEACHER"];
    return [];
  }
  if (channel === "GROUP") return ["GROUP"];
  if (user.role === "admin") return ["BROADCAST_FACULTY", "SELECTED_FACULTY"];
  if (user.role === "teacher") return ["PRIVATE_ADMIN"];
  return [];
}

export function isTeacherOf(user: ForumUser, courseId: string | null): boolean {
  return Boolean(courseId && user.teaches.includes(courseId));
}

/** FD-7: authors edit within 15 minutes. */
export function canEdit(user: ForumUser, item: { authorId: string; createdAt: string }, now = Date.now()): boolean {
  return item.authorId === user.id && now - new Date(item.createdAt).getTime() <= EDIT_WINDOW_MS;
}

/** FD-7: authors delete while there are no replies; the course teacher deletes anything in the course; admins in the faculty channel. */
export function canDelete(user: ForumUser, post: Pick<PostRecord, "channel" | "courseId">, item: { authorId: string }, replyCount: number): boolean {
  if (post.channel === "FACULTY") return user.role === "admin" || (item.authorId === user.id && replyCount === 0);
  if (isTeacherOf(user, post.courseId)) return true;
  return item.authorId === user.id && replyCount === 0;
}

/** FD-9: moderation by the course teacher (or an admin in the faculty channel). */
export function canModerate(user: ForumUser, post: Pick<PostRecord, "channel" | "courseId">): boolean {
  return post.channel === "FACULTY" ? user.role === "admin" : isTeacherOf(user, post.courseId);
}

/** FD-12: only the course teacher, only on a student's item, never in the faculty channel. */
export function canMarkup(user: ForumUser, post: Pick<PostRecord, "channel" | "courseId">, item: { authorId: string; authorRole: ForumRole }): boolean {
  return post.channel !== "FACULTY" && isTeacherOf(user, post.courseId) && item.authorId !== user.id && item.authorRole === "student";
}

/** FD-8: what a viewer sees as the author's name. */
export function displayAuthor(viewer: ForumUser, item: { authorId: string; authorName: string; anonymous?: boolean }, courseId: string | null): string {
  if (!item.anonymous || item.authorId === viewer.id || isTeacherOf(viewer, courseId)) return item.authorName;
  return "Anonymous classmate";
}

// ---------------------------------------------------------------------------
// Badge engine (FD-13)
// ---------------------------------------------------------------------------
export type Badge = "Iron Contributor" | "Copper Contributor" | "Silver Scholar" | "Gold Innovator" | "Diamond Pioneer";
export const BADGE_ORDER: Badge[] = ["Iron Contributor", "Copper Contributor", "Silver Scholar", "Gold Innovator", "Diamond Pioneer"];

/**
 * Badges for a net mark-up score. Within each 100-point cycle: 10 Iron, 20 Copper, 30 Silver,
 * 40 Gold, 50 Diamond, then 60–90 a second Iron, Copper, Silver and Gold. Each completed cycle
 * clears the lower badges and leaves 3 Diamonds. Negative scores count as 0.
 */
export function badgesFor(netScore: number): Record<Badge, number> {
  const n = Math.max(0, Math.floor(netScore));
  const cycles = Math.floor(n / 100);
  const r = n % 100;
  const step = (a: number, b?: number) => (r >= a ? 1 : 0) + (b !== undefined && r >= b ? 1 : 0);
  return {
    "Iron Contributor": step(10, 60),
    "Copper Contributor": step(20, 70),
    "Silver Scholar": step(30, 80),
    "Gold Innovator": step(40, 90),
    "Diamond Pioneer": cycles * 3 + step(50),
  };
}

export function badgeList(netScore: number): { badge: Badge; count: number }[] {
  const b = badgesFor(netScore);
  return BADGE_ORDER.filter((k) => b[k] > 0).map((k) => ({ badge: k, count: b[k] }));
}

/** FD-14: rubric marks from net scores, scaled so the top score gets full marks, rounded to 0.5. */
export function rubricFromScores(scores: { studentId: string; net: number }[], fullMarks: number): { studentId: string; marks: number }[] {
  const top = Math.max(0, ...scores.map((s) => Math.max(0, s.net)));
  return scores.map((s) => ({
    studentId: s.studentId,
    marks: top > 0 ? Math.round((Math.max(0, s.net) / top) * fullMarks * 2) / 2 : 0,
  }));
}

export const SCOPE_LABEL: Record<Scope, string> = {
  COURSE_ALL: "Whole class",
  PRIVATE_TEACHER: "Only my teacher",
  ALL_MY_COURSES: "All my courses",
  GROUP: "This group",
  PRIVATE_ADMIN: "Private to the admins",
  SELECTED_FACULTY: "Selected faculty",
  BROADCAST_FACULTY: "All faculty",
  COLLAB_ALL: "Whole class",
  COLLAB_DIRECT: "Chosen people",
};

/** The tag after an author's name: " (teacher)", " (guest)" for a collaborator, nothing for a student. */
export function roleTag(role: ForumRole): string {
  return role === "teacher" ? " (teacher)" : role === "collaborator" ? " (guest)" : "";
}
