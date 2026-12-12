/**
 * Forum data access. On the live site every call is a database function (migration 008) that
 * checks access with the shared guard. In local preview (no database) the same rules run in the
 * browser on data kept in localStorage, so the screens can be developed and tested.
 */
import { getSupabaseClient } from "./supabase";
import { getFile, putFile } from "./material-storage";
import { loadWorkspaceState, getDemoSession, createId, type WorkspaceState } from "./store";
import {
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  allowedScopes,
  canAccessForumItem,
  canDelete,
  canEdit,
  canMarkup,
  canModerate,
  displayAuthor,
  type Attachment,
  type Channel,
  type ForumUser,
  type ItemType,
  type PostRecord,
  type ReplyRecord,
  type Scope,
} from "./forum";

export interface ForumCtx {
  channel: Channel;
  courseId?: string | null;
  groupId?: string | null;
}

interface ItemView {
  id: string;
  authorId: string | null;
  authorName: string;
  authorRole: "student" | "teacher" | "admin" | "collaborator";
  content: string;
  attachments: Attachment[];
  createdAt: string;
  editedAt: string | null;
  likes: number;
  dislikes: number;
  myReaction: "like" | "dislike" | null;
  markup: number | null;
  myMarkup: number | null;
  reports: number | null;
}
export interface PostView extends ItemView {
  channel: Channel;
  scope: Scope;
  courseId: string | null;
  groupId: string | null;
  title: string;
  anonymous: boolean;
  pinned: boolean;
  locked: boolean;
  status: "open" | "resolved";
  acceptedReplyId: string | null;
  lastActivityAt: string;
  targetUserIds: string[];
  replyCount: number;
  isNew?: boolean;
}
export interface ReplyView extends ItemView {
  postId: string;
}
export interface ListResult {
  readOnly: boolean;
  isTeacher: boolean;
  isAdmin: boolean;
  /** A guest collaborator of this course (sent by the database; absent in the local preview). */
  isCollaborator?: boolean;
  me: string;
  myStudentId: string | null;
  lastSeenAt: string | null;
  posts: PostView[];
  groups: { id: string; name: string }[];
  roster: { studentId: string; name: string; net: number }[] | null;
}
export interface ReportView {
  itemType: ItemType;
  itemId: string;
  postId: string;
  postTitle: string;
  reason: string;
  excerpt: string;
  createdAt: string;
}
export interface NewPost {
  ctx: ForumCtx;
  scope: Scope;
  title: string;
  content: string;
  anonymous: boolean;
  targets: string[];
}

export interface ForumBackend {
  list(ctx: ForumCtx): Promise<ListResult>;
  thread(postId: string): Promise<{ post: PostView; replies: ReplyView[] }>;
  createPost(p: NewPost): Promise<string[]>;
  reply(postId: string, content: string): Promise<string>;
  edit(type: ItemType, id: string, title: string, content: string): Promise<void>;
  remove(type: ItemType, id: string): Promise<void>;
  react(type: ItemType, id: string, value: "like" | "dislike"): Promise<void>;
  markup(type: ItemType, id: string, value: 1 | -1, reason: string): Promise<void>;
  moderate(postId: string, action: string, replyId?: string): Promise<void>;
  report(type: ItemType, id: string, reason: string): Promise<void>;
  reports(courseId: string): Promise<ReportView[]>;
  stats(courseId: string): Promise<{ unanswered: number; oldest: string | null }>;
  archive(courseId: string): Promise<Record<string, unknown[]>>;
  faculty(): Promise<{ id: string; name: string }[]>;
  /** People a collaborator can write to in a course: the teacher and the students with accounts. */
  recipients(courseId: string): Promise<{ id: string; name: string; note: string }[]>;
  markRead(ctx: ForumCtx): Promise<void>;
  attach(type: ItemType, id: string, postId: string, file: File): Promise<void>;
  download(a: Attachment): Promise<Blob>;
}

export const ctxKey = (c: ForumCtx) => `${c.channel}:${c.groupId ?? c.courseId ?? "all"}`;

function checkFile(file: File) {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${file.name} is larger than 5 MB.`);
}
const safeName = (n: string) => n.normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(-80) || "file";

// ---------------------------------------------------------------------------
// Live: database functions
// ---------------------------------------------------------------------------
export function supabaseForum(): ForumBackend {
  const client = getSupabaseClient()!;
  const rpc = async <T>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw new Error(error.message);
    return data as T;
  };
  return {
    list: (c) => rpc("forum_list", { p_channel: c.channel, p_course: c.courseId ?? null, p_group: c.groupId ?? null }),
    thread: (id) => rpc("forum_thread", { p_post: id }),
    createPost: async (p) =>
      (
        await rpc<{ ids: string[] }>("forum_create_post", {
          p_channel: p.ctx.channel,
          p_scope: p.scope,
          p_course: p.ctx.courseId ?? null,
          p_group: p.ctx.groupId ?? null,
          p_title: p.title,
          p_content: p.content,
          p_anonymous: p.anonymous,
          p_targets: p.targets,
        })
      ).ids,
    reply: (postId, content) => rpc("forum_reply", { p_post: postId, p_content: content }),
    edit: (t, id, title, content) => rpc("forum_edit", { p_type: t, p_id: id, p_title: title, p_content: content }),
    remove: (t, id) => rpc("forum_delete", { p_type: t, p_id: id }),
    react: (t, id, v) => rpc("forum_react", { p_type: t, p_id: id, p_value: v }),
    markup: (t, id, v, reason) => rpc("forum_markup", { p_type: t, p_id: id, p_value: v, p_reason: reason }),
    moderate: (id, action, replyId) => rpc("forum_moderate", { p_post: id, p_action: action, p_reply: replyId ?? null }),
    report: (t, id, reason) => rpc("forum_report", { p_type: t, p_id: id, p_reason: reason }),
    reports: (courseId) => rpc("forum_reports_for", { p_course: courseId }),
    stats: async (courseId) => {
      const r = await rpc<{ unanswered: number; oldest: string | null }>("forum_course_stats", { p_course: courseId });
      return { unanswered: Number(r.unanswered), oldest: r.oldest };
    },
    archive: (courseId) => rpc("forum_archive", { p_course: courseId }),
    faculty: () => rpc("forum_faculty"),
    recipients: (courseId) => rpc("collab_recipients", { p_course: courseId }),
    markRead: (c) => rpc("forum_mark_read", { p_key: ctxKey(c) }),
    attach: async (t, id, postId, file) => {
      checkFile(file);
      const path = `${postId}/${createId()}-${safeName(file.name)}`;
      await putFile(path, file, undefined, "forum");
      await rpc("forum_attach", { p_type: t, p_id: id, p_file: { name: file.name, size: file.size, type: file.type, path } });
    },
    download: (a) => getFile(a.path, "forum"),
  };
}

// ---------------------------------------------------------------------------
// Local preview: the same rules in the browser
// ---------------------------------------------------------------------------
interface LocalDb {
  posts: (PostRecord & { lastActivityAt: string })[];
  replies: ReplyRecord[];
  reactions: { userId: string; type: ItemType; itemId: string; value: "like" | "dislike" }[];
  markups: { teacherId: string; type: ItemType; itemId: string; value: 1 | -1; reason: string }[];
  reports: { type: ItemType; itemId: string; postId: string; reporterId: string; reason: string; createdAt: string }[];
  deletions: { type: ItemType; itemId: string; by: string; excerpt: string; at: string }[];
  reads: Record<string, string>;
}
const KEY = "ts_forum_v1";
const loadDb = (): LocalDb =>
  JSON.parse(localStorage.getItem(KEY) ?? "null") ?? { posts: [], replies: [], reactions: [], markups: [], reports: [], deletions: [], reads: {} };
const saveDb = (d: LocalDb) => localStorage.setItem(KEY, JSON.stringify(d));

/** The local preview's user, from the preview session and the workspace. */
export function localForumUser(ws: WorkspaceState = loadWorkspaceState()): ForumUser {
  const s = getDemoSession();
  const email = (s?.email ?? "").toLowerCase();
  if (s?.role === "dept_admin" || s?.role === "institute_admin") return { id: `local:${email}`, name: s.fullName, role: "admin", teaches: [], enrolled: {}, groups: [] };
  if (s?.role === "teacher") return { id: `local:${email}`, name: s.fullName, role: "teacher", teaches: ws.courses.map((c) => c.id), enrolled: {}, groups: [] };
  const recs = ws.students.filter((x) => x.email.toLowerCase() === email);
  return {
    id: `local:${email}`,
    name: recs[0]?.name ?? s?.fullName ?? "Student",
    role: "student",
    teaches: [],
    enrolled: Object.fromEntries(recs.map((r) => [r.courseId, r.id])),
    groups: ws.studentGroups.filter((g) => !g.archived && recs.some((r) => r.courseId === g.courseId && g.studentIds.includes(r.id))).map((g) => g.id),
  };
}

export function localForum(): ForumBackend {
  const ws = () => loadWorkspaceState();
  const me = () => localForumUser(ws());
  const writable = (courseId: string | null) => {
    if (!courseId) return true;
    const w = ws();
    const c = w.courses.find((x) => x.id === courseId);
    return w.semesters.find((s) => s.id === c?.semesterId)?.status === "active";
  };
  const fail = (m: string): never => {
    throw new Error(m);
  };
  const postOf = (d: LocalDb, type: ItemType, id: string) => {
    const p = type === "post" ? d.posts.find((x) => x.id === id) : d.posts.find((x) => x.id === d.replies.find((r) => r.id === id)?.postId);
    if (!p || !canAccessForumItem(me(), p)) fail("You do not have access to this post.");
    return p!;
  };
  const itemView = (d: LocalDb, u: ForumUser, post: PostRecord, type: ItemType, it: PostRecord | ReplyRecord): ItemView => {
    const masked = type === "post" && post.anonymous && displayAuthor(u, { ...it, anonymous: true }, post.courseId) !== it.authorName;
    const teacher = Boolean(post.courseId && u.teaches.includes(post.courseId));
    const rx = d.reactions.filter((x) => x.type === type && x.itemId === it.id);
    const mk = d.markups.filter((x) => x.type === type && x.itemId === it.id);
    return {
      id: it.id,
      authorId: masked ? null : it.authorId,
      authorName: masked ? "Anonymous classmate" : it.authorName,
      authorRole: it.authorRole,
      content: it.content,
      attachments: it.attachments,
      createdAt: it.createdAt,
      editedAt: it.editedAt,
      likes: rx.filter((x) => x.value === "like").length,
      dislikes: rx.filter((x) => x.value === "dislike").length,
      myReaction: rx.find((x) => x.userId === u.id)?.value ?? null,
      markup: teacher || it.authorId === u.id ? mk.reduce((n, x) => n + x.value, 0) : null,
      myMarkup: mk.find((x) => x.teacherId === u.id)?.value ?? null,
      reports: teacher ? d.reports.filter((x) => x.type === type && x.itemId === it.id).length : null,
    };
  };
  const postView = (d: LocalDb, u: ForumUser, p: PostRecord & { lastActivityAt: string }): PostView => ({
    ...itemView(d, u, p, "post", p),
    channel: p.channel,
    scope: p.scope,
    courseId: p.courseId,
    groupId: p.groupId,
    title: p.title,
    anonymous: p.anonymous,
    pinned: p.pinned,
    locked: p.locked,
    status: p.status,
    acceptedReplyId: p.acceptedReplyId,
    lastActivityAt: p.lastActivityAt,
    targetUserIds: u.role === "admin" ? p.targetUserIds : [],
    replyCount: d.replies.filter((r) => r.postId === p.id).length,
  });
  const authorFor = (u: ForumUser, courseId: string | null, channel: Channel) => {
    if (channel === "FACULTY") return { name: u.name, role: u.role === "admin" ? ("admin" as const) : ("teacher" as const), studentId: null };
    if (courseId && u.teaches.includes(courseId)) return { name: u.name, role: "teacher" as const, studentId: null };
    const sid = courseId ? u.enrolled[courseId] : undefined;
    const rec = ws().students.find((s) => s.id === sid);
    return { name: rec?.name ?? u.name, role: "student" as const, studentId: sid ?? null };
  };

  return {
    async list(c) {
      const u = me();
      const d = loadDb();
      const w = ws();
      const cid = c.courseId ?? null;
      const teacher = Boolean(cid && u.teaches.includes(cid));
      if (c.channel === "COURSE" && !(teacher || (cid && cid in u.enrolled))) fail("You do not have access to this course forum.");
      if (c.channel === "GROUP" && !(teacher || (c.groupId && u.groups.includes(c.groupId)))) fail("You do not have access to this group.");
      if (c.channel === "FACULTY" && u.role === "student") fail("The faculty forum is for faculty and admins.");
      const seen = d.reads[`${u.id}|${ctxKey(c)}`] ?? null;
      const posts = d.posts
        .filter((p) => p.channel === c.channel && (c.channel === "FACULTY" || p.courseId === cid) && (c.channel !== "GROUP" || p.groupId === c.groupId) && canAccessForumItem(u, p))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastActivityAt.localeCompare(a.lastActivityAt))
        .map((p) => ({ ...postView(d, u, p), isNew: !seen || (p.lastActivityAt > seen && p.authorId !== u.id) }));
      const net = (studentId: string) =>
        d.markups
          .filter((m) => {
            if (m.type === "post") return d.posts.some((p) => p.id === m.itemId && p.authorStudentId === studentId && p.courseId === cid);
            const r = d.replies.find((x) => x.id === m.itemId);
            return Boolean(r && r.authorStudentId === studentId && d.posts.some((p) => p.id === r.postId && p.courseId === cid));
          })
          .reduce((n, m) => n + m.value, 0);
      return {
        readOnly: !writable(cid),
        isTeacher: teacher,
        isAdmin: u.role === "admin",
        me: u.id,
        myStudentId: cid ? (u.enrolled[cid] ?? null) : null,
        lastSeenAt: seen,
        posts,
        groups:
          c.channel === "FACULTY"
            ? []
            : w.studentGroups.filter((g) => g.courseId === cid && !g.archived && (teacher || u.groups.includes(g.id))).map((g) => ({ id: g.id, name: g.name })),
        roster:
          c.channel === "COURSE"
            ? w.students.filter((s) => s.courseId === cid).map((s) => ({ studentId: s.id, name: s.name, net: net(s.id) })).sort((a, b) => a.name.localeCompare(b.name))
            : null,
      };
    },
    async thread(id) {
      const d = loadDb();
      const u = me();
      const p = postOf(d, "post", id);
      return {
        post: postView(d, u, p),
        replies: d.replies.filter((r) => r.postId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((r) => ({ ...itemView(d, u, p, "reply", r), postId: id })),
      };
    },
    async createPost(np) {
      const u = me();
      const d = loadDb();
      const title = np.title.trim();
      if (!title) fail("A post needs a title.");
      const cid = np.ctx.courseId ?? null;
      if (np.ctx.channel !== "FACULTY" && !writable(cid)) fail("This course forum is read-only: the semester has ended.");
      let scope = np.scope;
      const allowed = allowedScopes(u, np.ctx.channel, cid);
      if (np.ctx.channel === "FACULTY") {
        if (u.role === "student") fail("The faculty forum is for faculty and admins.");
        if (u.role === "teacher") scope = "PRIVATE_ADMIN";
        else if (!allowed.includes(scope)) scope = "BROADCAST_FACULTY";
        if (scope === "SELECTED_FACULTY" && np.targets.length === 0) fail("Choose at least one faculty member.");
      } else if (!allowed.includes(scope)) fail("You cannot post here.");
      const now = new Date().toISOString();
      const courses = scope === "ALL_MY_COURSES" ? ws().courses.filter((c) => u.teaches.includes(c.id) && writable(c.id)).map((c) => c.id) : [cid];
      const ids: string[] = [];
      for (const course of courses) {
        const a = authorFor(u, course, np.ctx.channel);
        const id = createId();
        ids.push(id);
        d.posts.push({
          id,
          channel: np.ctx.channel,
          scope,
          courseId: np.ctx.channel === "FACULTY" ? null : course,
          groupId: np.ctx.channel === "GROUP" ? (np.ctx.groupId ?? null) : null,
          authorId: u.id,
          authorStudentId: a.studentId,
          authorName: a.name,
          authorRole: a.role,
          title,
          content: np.content,
          anonymous: np.anonymous && a.role === "student" && np.ctx.channel === "COURSE",
          pinned: false,
          locked: false,
          status: "open",
          acceptedReplyId: null,
          targetUserIds: scope === "SELECTED_FACULTY" ? np.targets : [],
          attachments: [],
          createdAt: now,
          editedAt: null,
          lastActivityAt: now,
        });
      }
      saveDb(d);
      return ids;
    },
    async reply(postId, content) {
      const d = loadDb();
      const u = me();
      const p = postOf(d, "post", postId);
      if (p.locked) fail("This thread is locked.");
      if (!writable(p.courseId)) fail("This course forum is read-only: the semester has ended.");
      if (!content.trim()) fail("Write a reply first.");
      const a = authorFor(u, p.courseId, p.channel);
      const id = createId();
      const now = new Date().toISOString();
      d.replies.push({ id, postId, authorId: u.id, authorStudentId: a.studentId, authorName: a.name, authorRole: a.role, content, attachments: [], createdAt: now, editedAt: null });
      p.lastActivityAt = now;
      saveDb(d);
      return id;
    },
    async edit(type, id, title, content) {
      const d = loadDb();
      const u = me();
      postOf(d, type, id);
      const it = type === "post" ? d.posts.find((x) => x.id === id)! : d.replies.find((x) => x.id === id)!;
      if (it.authorId !== u.id) fail("Only the author can edit this.");
      if (!canEdit(u, it)) fail("Posts can be edited for 15 minutes after posting.");
      if (type === "post") (it as PostRecord).title = title.trim() || (it as PostRecord).title;
      it.content = content;
      it.editedAt = new Date().toISOString();
      saveDb(d);
    },
    async remove(type, id) {
      const d = loadDb();
      const u = me();
      const p = postOf(d, type, id);
      const it = type === "post" ? p : d.replies.find((x) => x.id === id)!;
      const replies = type === "post" ? d.replies.filter((r) => r.postId === p.id).length : 0;
      if (!canDelete(u, p, it, replies)) fail("You cannot delete this.");
      d.deletions.push({ type, itemId: id, by: u.id, excerpt: type === "post" ? p.title : it.content.slice(0, 200), at: new Date().toISOString() });
      if (type === "post") {
        d.posts = d.posts.filter((x) => x.id !== id);
        d.replies = d.replies.filter((r) => r.postId !== id);
      } else {
        d.replies = d.replies.filter((r) => r.id !== id);
        if (p.acceptedReplyId === id) p.acceptedReplyId = null;
      }
      saveDb(d);
    },
    async react(type, id, value) {
      const d = loadDb();
      const u = me();
      postOf(d, type, id);
      const old = d.reactions.find((x) => x.userId === u.id && x.type === type && x.itemId === id);
      d.reactions = d.reactions.filter((x) => x !== old);
      if (old?.value !== value) d.reactions.push({ userId: u.id, type, itemId: id, value });
      saveDb(d);
    },
    async markup(type, id, value, reason) {
      const d = loadDb();
      const u = me();
      const p = postOf(d, type, id);
      const it = type === "post" ? p : d.replies.find((x) => x.id === id)!;
      if (p.channel === "FACULTY") fail("Mark-ups are not used in the faculty forum.");
      if (it.authorId === u.id) fail("You cannot mark up your own post.");
      if (!canMarkup(u, p, it)) fail("Only the course teacher can mark up students' contributions.");
      const old = d.markups.find((x) => x.teacherId === u.id && x.type === type && x.itemId === id);
      d.markups = d.markups.filter((x) => x !== old);
      if (old?.value !== value) d.markups.push({ teacherId: u.id, type, itemId: id, value, reason });
      saveDb(d);
    },
    async moderate(postId, action, replyId) {
      const d = loadDb();
      const u = me();
      const p = postOf(d, "post", postId);
      if (!canModerate(u, p)) fail("Only the course teacher can moderate.");
      if (action === "pin") p.pinned = true;
      else if (action === "unpin") p.pinned = false;
      else if (action === "lock") p.locked = true;
      else if (action === "unlock") p.locked = false;
      else if (action === "resolve") p.status = "resolved";
      else if (action === "reopen") p.status = "open";
      else if (action === "accept") {
        if (!d.replies.some((r) => r.id === replyId && r.postId === p.id)) fail("That reply is not in this thread.");
        p.acceptedReplyId = replyId!;
        p.status = "resolved";
      } else if (action === "unaccept") p.acceptedReplyId = null;
      saveDb(d);
    },
    async report(type, id, reason) {
      const d = loadDb();
      const u = me();
      const p = postOf(d, type, id);
      if (p.channel === "FACULTY") fail("Reports are for course and group posts.");
      d.reports = d.reports.filter((r) => !(r.type === type && r.itemId === id && r.reporterId === u.id));
      d.reports.push({ type, itemId: id, postId: p.id, reporterId: u.id, reason, createdAt: new Date().toISOString() });
      saveDb(d);
    },
    async reports(courseId) {
      const d = loadDb();
      if (!me().teaches.includes(courseId)) fail("Only the course teacher sees reports.");
      return d.reports
        .map((r) => {
          const p = d.posts.find((x) => x.id === r.postId);
          if (!p || p.courseId !== courseId) return null;
          const excerpt = r.type === "post" ? p.content : (d.replies.find((x) => x.id === r.itemId)?.content ?? "");
          return { itemType: r.type, itemId: r.itemId, postId: p.id, postTitle: p.title, reason: r.reason, excerpt: excerpt.slice(0, 160), createdAt: r.createdAt };
        })
        .filter((x): x is ReportView => x !== null);
    },
    async stats(courseId) {
      const d = loadDb();
      const open = d.posts.filter(
        (p) => p.courseId === courseId && p.authorRole === "student" && p.status === "open" && !d.replies.some((r) => r.postId === p.id && r.authorRole === "teacher"),
      );
      return { unanswered: open.length, oldest: open.map((p) => p.createdAt).sort()[0] ?? null };
    },
    async archive(courseId) {
      const d = loadDb();
      if (!me().teaches.includes(courseId)) fail("Only the course teacher can download the archive.");
      const posts = d.posts.filter((p) => p.courseId === courseId);
      const ids = new Set(posts.map((p) => p.id));
      const replies = d.replies.filter((r) => ids.has(r.postId));
      const all = new Set([...ids, ...replies.map((r) => r.id)]);
      return { posts, replies, reactions: d.reactions.filter((x) => all.has(x.itemId)), markups: d.markups.filter((x) => all.has(x.itemId)) };
    },
    async faculty() {
      return [];
    },
    async recipients() {
      return [];
    },
    async markRead(c) {
      const d = loadDb();
      d.reads[`${me().id}|${ctxKey(c)}`] = new Date().toISOString();
      saveDb(d);
    },
    async attach(type, id, postId, file) {
      checkFile(file);
      const d = loadDb();
      const u = me();
      postOf(d, type, id);
      const it = type === "post" ? d.posts.find((x) => x.id === id)! : d.replies.find((x) => x.id === id)!;
      if (it.authorId !== u.id) fail("Only the author can add attachments.");
      if (it.attachments.length >= MAX_ATTACHMENTS) fail("At most 5 attachments.");
      const path = `${postId}/${createId()}-${safeName(file.name)}`;
      await putFile(path, file, undefined, "forum");
      it.attachments.push({ name: file.name, size: file.size, type: file.type, path, hostedOn: "APP_STORAGE" });
      saveDb(d);
    },
    download: (a) => getFile(a.path, "forum"),
  };
}

export function forumBackend(): ForumBackend {
  return getSupabaseClient() ? supabaseForum() : localForum();
}

/** The viewer as the guard sees them, from what the list returned (for showing the right buttons). */
export function viewerFrom(list: ListResult, ctx: ForumCtx): ForumUser {
  const cid = ctx.courseId ?? null;
  return {
    id: list.me,
    name: "",
    role: list.isCollaborator ? "collaborator" : list.isAdmin && ctx.channel === "FACULTY" ? "admin" : list.isTeacher || ctx.channel === "FACULTY" ? "teacher" : "student",
    collab: list.isCollaborator && cid ? [cid] : [],
    teaches: list.isTeacher && cid ? [cid] : [],
    enrolled: list.myStudentId && cid ? { [cid]: list.myStudentId } : {},
    groups: list.isTeacher ? [] : list.groups.map((g) => g.id),
  };
}
