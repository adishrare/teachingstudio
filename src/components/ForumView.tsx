"use client";

/**
 * The forum screen (3.22), shared by the course menu, the student Discussion page and the
 * faculty forum. Every action goes through the backend, which re-checks access; the buttons shown
 * here only follow the same rules.
 */
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Check, Download, Flag, Lock, Paperclip, Pin, Plus, ThumbsDown, ThumbsUp, Trash2, Pencil } from "lucide-react";
import {
  BADGE_ORDER,
  MAX_ATTACHMENTS,
  SCOPE_LABEL,
  allowedScopes,
  roleTag,
  badgeList,
  canDelete,
  canEdit,
  canMarkup,
  canModerate,
  rubricFromScores,
  type Attachment,
  type ItemType,
  type Scope,
} from "@/lib/forum";
import { ctxKey, viewerFrom, type ForumBackend, type ForumCtx, type ListResult, type PostView, type ReplyView, type ReportView } from "@/lib/forum-backend";
import { saveBlob } from "@/lib/material-storage";
import { toCsv } from "@/lib/rubrics";
import { dangerQuietBtn, inputCls, primaryBtn, quietBtn, secondaryBtn, sectionTitle } from "@/components/course/ui";

export interface RubricTools {
  rubrics: { id: string; name: string; fullMarks: number }[];
  apply: (rubricId: string, marks: { studentId: string; marks: number }[]) => void;
}

const when = (iso: string) => {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

export function ForumView({
  ctx: start,
  title,
  backend,
  rubricTools,
  archiveName = "forum",
}: {
  ctx: ForumCtx;
  title: string;
  backend: ForumBackend;
  rubricTools?: RubricTools;
  archiveName?: string;
}) {
  const [ctx, setCtx] = useState<ForumCtx>(start);
  const [list, setList] = useState<ListResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [reports, setReports] = useState<ReportView[] | null>(null);
  const [filter, setFilter] = useState<"all" | "open" | "mine">("all");

  const load = useCallback(async () => {
    try {
      const l = await backend.list(ctx);
      setList(l);
      setError(null);
      void backend.markRead(ctx).catch(() => undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [backend, ctx]);

  useEffect(() => {
    void load();
  }, [load, ctxKey(ctx)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p role="alert" className="text-sm text-rose">{error}</p>;
  if (!list) return <p className="text-sm text-muted">Loading the forum…</p>;
  const viewer = viewerFrom(list, ctx);
  const scopes = allowedScopes(viewer, ctx.channel, ctx.courseId);
  const posts = list.posts.filter((p) => (filter === "open" ? p.status === "open" : filter === "mine" ? p.authorId === list.me : true));

  if (openId) {
    return (
      <Thread
        postId={openId}
        backend={backend}
        list={list}
        ctx={ctx}
        onBack={() => {
          setOpenId(null);
          void load();
        }}
      />
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">{title}</h1>
          <p className="mt-1 text-sm text-muted">
            {ctx.channel === "FACULTY"
              ? list.isAdmin
                ? "Messages to all faculty or to selected faculty, and faculty questions to the admins."
                : "Your messages here are private to the admins. You also see what admins send to you."
              : `${list.posts.length} thread${list.posts.length === 1 ? "" : "s"}${list.posts.some((p) => p.isNew) ? `, ${list.posts.filter((p) => p.isNew).length} with new activity` : ""}.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {list.isTeacher && ctx.courseId && (
            <>
              <button type="button" className={secondaryBtn} onClick={async () => setReports(reports ? null : await backend.reports(ctx.courseId!))}>
                <Flag className="h-4 w-4" /> Reports
              </button>
              <button type="button" className={secondaryBtn} onClick={() => void downloadArchive(backend, ctx.courseId!, archiveName)}>
                <Download className="h-4 w-4" /> Archive
              </button>
            </>
          )}
          {!list.readOnly && scopes.length > 0 && (
            <button type="button" className={primaryBtn} onClick={() => setComposing(true)}>
              <Plus className="h-4 w-4" /> New post
            </button>
          )}
        </div>
      </header>

      {list.groups.length > 0 && ctx.channel !== "FACULTY" && (
        <div role="tablist" aria-label="Forum" className="inline-flex flex-wrap rounded-lg border border-line p-0.5">
          {[{ id: null, name: "Whole class" }, ...list.groups].map((g) => {
            const on = g.id === null ? ctx.channel === "COURSE" : ctx.groupId === g.id;
            return (
              <button
                key={g.id ?? "class"}
                role="tab"
                type="button"
                aria-selected={on}
                onClick={() => setCtx(g.id === null ? { channel: "COURSE", courseId: ctx.courseId } : { channel: "GROUP", courseId: ctx.courseId, groupId: g.id })}
                className={`rounded-md px-3 py-1.5 text-sm font-semibold ${on ? "bg-slate text-white" : "text-muted hover:text-ink"}`}
              >
                {g.name}
              </button>
            );
          })}
        </div>
      )}

      {list.readOnly && <p className="rounded-lg bg-mist/70 px-4 py-2.5 text-sm">The semester has ended, so this forum is read-only.</p>}

      {reports && (
        <section aria-label="Reports" className="rounded-xl border border-line p-4">
          <h2 className={sectionTitle}>Reported by students</h2>
          {reports.length === 0 ? (
            <p className="mt-1 text-sm text-muted">No reports.</p>
          ) : (
            <ul className="mt-2 divide-y divide-line text-sm">
              {reports.map((r) => (
                <li key={`${r.itemType}${r.itemId}${r.createdAt}`} className="py-2">
                  <button type="button" className="font-semibold hover:underline" onClick={() => setOpenId(r.postId)}>
                    {r.postTitle}
                  </button>
                  <span className="text-muted"> ({r.itemType === "post" ? "post" : "reply"}): {r.reason || "no reason given"}</span>
                  <p className="text-xs text-muted">{r.excerpt}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {composing && (
        <Composer
          ctx={ctx}
          scopes={scopes}
          isStudent={viewer.role === "student"}
          isAdmin={list.isAdmin && ctx.channel === "FACULTY"}
          isCollaborator={viewer.role === "collaborator"}
          backend={backend}
          onDone={(id) => {
            setComposing(false);
            void load();
            if (id) setOpenId(id);
          }}
        />
      )}

      {list.roster && list.roster.length > 0 && <Roster roster={list.roster} isTeacher={list.isTeacher} rubricTools={list.isTeacher ? rubricTools : undefined} />}

      <div className="flex flex-wrap items-center gap-1 text-sm">
        {(
          [
            ["all", "All"],
            ["open", "Open questions"],
            ["mine", "Mine"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`rounded-md px-2.5 py-1 ${filter === k ? "bg-mist font-semibold text-ink" : "text-muted hover:text-ink"}`}>
            {l}
          </button>
        ))}
      </div>

      {posts.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">{list.posts.length === 0 ? "No posts yet. Start the conversation." : "Nothing here."}</p>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {posts.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => setOpenId(p.id)} className="flex w-full items-start gap-3 px-1 py-3 text-left hover:bg-mist/50">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: p.isNew ? "var(--color-clay)" : "transparent" }} aria-label={p.isNew ? "New activity" : undefined} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {p.pinned && <Pin className="h-3.5 w-3.5 text-clay" aria-label="Pinned" />}
                    <span className="font-semibold">{p.title}</span>
                    {p.scope !== "COURSE_ALL" && p.scope !== "GROUP" && <Tag>{SCOPE_LABEL[p.scope]}</Tag>}
                    {p.anonymous && <Tag>Anonymous</Tag>}
                    {p.status === "resolved" && <Tag>Resolved</Tag>}
                    {p.locked && <Lock className="h-3.5 w-3.5 text-muted" aria-label="Locked" />}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted">
                    {p.authorName}
                    {roleTag(p.authorRole)}, {when(p.lastActivityAt)}
                  </span>
                </span>
                <span className="shrink-0 text-right text-xs text-muted">
                  <span className="block">{p.replyCount} repl{p.replyCount === 1 ? "y" : "ies"}</span>
                  {p.likes > 0 && <span className="block">{p.likes} like{p.likes === 1 ? "" : "s"}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full border border-line px-2 py-0.5 text-[11px] font-medium text-muted">{children}</span>;
}

// ---------------------------------------------------------------------------
function Roster({ roster, isTeacher, rubricTools }: { roster: NonNullable<ListResult["roster"]>; isTeacher: boolean; rubricTools?: RubricTools }) {
  const [rubricId, setRubricId] = useState("");
  const rubric = rubricTools?.rubrics.find((r) => r.id === rubricId);
  const preview = rubric ? rubricFromScores(roster, rubric.fullMarks) : null;
  return (
    <details className="rounded-xl border border-line px-4 py-3">
      <summary className="cursor-pointer text-sm font-semibold">Badges and mark-ups</summary>
      <p className="mt-2 max-w-[75ch] text-xs text-muted">
        The teacher can mark up (+1) a helpful or rigorous post or reply, or mark it down (−1). A student&apos;s net score (never below 0) earns
        badges: 10 Iron, 20 Copper, 30 Silver, 40 Gold, 50 Diamond, then a second Iron to Gold at 60 to 90; every 100 points become 3 Diamonds.
        Forum activity does not count toward marks unless the teacher chooses to.
      </p>
      <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {roster.map((r) => (
          <li key={r.studentId} className="flex items-center justify-between gap-3 border-b border-line py-1">
            <span>{r.name}</span>
            <span className="flex items-center gap-2 text-xs text-muted">
              {badgeList(r.net).map((b) => (
                <span key={b.badge} title={b.badge} className="rounded-full border border-line px-1.5 py-0.5">
                  {b.badge.split(" ")[0]}
                  {b.count > 1 ? ` ×${b.count}` : ""}
                </span>
              ))}
              <span className="w-8 text-right tabular-nums text-ink">{Math.max(0, r.net)}</span>
            </span>
          </li>
        ))}
      </ul>
      {isTeacher && rubricTools && rubricTools.rubrics.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
          <label className="flex flex-wrap items-center gap-2">
            Fill a rubric from these scores
            <select value={rubricId} onChange={(e) => setRubricId(e.target.value)} className={inputCls} aria-label="Rubric">
              <option value="">Choose a direct-entry rubric</option>
              {rubricTools.rubrics.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} (out of {r.fullMarks})
                </option>
              ))}
            </select>
          </label>
          {preview && rubric && (
            <>
              <p className="text-xs text-muted">The top score gets full marks; others in proportion, rounded to 0.5. Check, then save.</p>
              <p className="text-xs">{preview.map((p) => `${roster.find((r) => r.studentId === p.studentId)?.name}: ${p.marks}`).join(", ")}</p>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => {
                  rubricTools.apply(rubric.id, preview);
                  setRubricId("");
                }}
              >
                <Check className="h-4 w-4" /> Save these marks to {rubric.name}
              </button>
            </>
          )}
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted">Badges in order: {BADGE_ORDER.join(", ")}.</p>
    </details>
  );
}

// ---------------------------------------------------------------------------
function Composer({
  ctx,
  scopes,
  isStudent,
  isAdmin,
  isCollaborator,
  backend,
  onDone,
}: {
  ctx: ForumCtx;
  scopes: Scope[];
  isStudent: boolean;
  isAdmin: boolean;
  isCollaborator: boolean;
  backend: ForumBackend;
  onDone: (openId?: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [scope, setScope] = useState<Scope>(scopes[0]!);
  const [anonymous, setAnonymous] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [faculty, setFaculty] = useState<{ id: string; name: string }[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [people, setPeople] = useState<{ id: string; name: string; note: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (isAdmin) void backend.faculty().then(setFaculty).catch(() => undefined);
  }, [isAdmin, backend]);

  useEffect(() => {
    if (isCollaborator && ctx.courseId) void backend.recipients(ctx.courseId).then(setPeople).catch(() => undefined);
  }, [isCollaborator, ctx.courseId, backend]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!title.trim()) return setError("Give the post a title.");
    if (scope === "COLLAB_DIRECT" && targets.length === 0) return setError("Choose who this message is for.");
    if (files.length > MAX_ATTACHMENTS) return setError("At most 5 attachments.");
    const big = files.find((f) => f.size > 5 * 1024 * 1024);
    if (big) return setError(`${big.name} is larger than 5 MB.`);
    setBusy(true);
    try {
      const ids = await backend.createPost({ ctx, scope, title, content, anonymous, targets });
      for (const id of ids) for (const f of files) await backend.attach("post", id, id, f);
      onDone(ids.length === 1 ? ids[0] : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-line p-4">
      <h2 className={sectionTitle}>New post</h2>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" aria-label="Title" maxLength={200} className={`${inputCls} w-full`} autoFocus />
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        rows={5}
        placeholder="Write your post. Equations in LaTeX between $ signs."
        aria-label="Post"
        className={`${inputCls} w-full leading-6`}
      />
      <div className="flex flex-wrap items-center gap-4 text-sm">
        {scopes.length > 1 && (
          <label className="flex items-center gap-2">
            Who can see it
            <select value={scope} onChange={(e) => setScope(e.target.value as Scope)} className={inputCls} aria-label="Who can see it">
              {scopes.map((s) => (
                <option key={s} value={s}>
                  {SCOPE_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
        )}
        {scopes.length === 1 && <span className="text-muted">Visible to: {SCOPE_LABEL[scopes[0]!]}</span>}
        {isStudent && ctx.channel === "COURSE" && scope === "COURSE_ALL" && (
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} className="h-4 w-4 accent-[var(--color-clay)]" />
            Hide my name from classmates (the teacher still sees it)
          </label>
        )}
        {!isCollaborator && <label className={`${quietBtn} cursor-pointer`}>
          <Paperclip className="h-3.5 w-3.5" /> Attach files
          <input
            type="file"
            multiple
            className="hidden"
            aria-label="Attach files"
            onChange={(e) => {
              // Read the files before clearing the input: the state update runs later.
              const picked = Array.from(e.target.files ?? []);
              setFiles((f) => [...f, ...picked].slice(0, MAX_ATTACHMENTS));
              e.target.value = "";
            }}
          />
        </label>}
      </div>
      {isCollaborator && scope === "COLLAB_DIRECT" && (
        <fieldset className="text-sm">
          <legend className="font-medium">Send to (up to 10)</legend>
          <div className="mt-1 max-h-48 overflow-y-auto">
            {people.length === 0 ? (
              <p className="text-muted">No one to write to yet. Students appear here once they have an account.</p>
            ) : (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {people.map((f) => (
                  <label key={f.id} className="inline-flex items-center gap-2">
                    <input type="checkbox" checked={targets.includes(f.id)} disabled={!targets.includes(f.id) && targets.length >= 10} onChange={(e) => setTargets((t) => (e.target.checked ? [...t, f.id] : t.filter((x) => x !== f.id)))} />
                    {f.name}
                    {f.note ? <span className="text-xs text-muted">({f.note})</span> : null}
                  </label>
                ))}
              </div>
            )}
          </div>
        </fieldset>
      )}
      {isAdmin && scope === "SELECTED_FACULTY" && (
        <fieldset className="text-sm">
          <legend className="font-medium">Send to</legend>
          {faculty.length === 0 ? (
            <p className="text-muted">No other faculty accounts yet.</p>
          ) : (
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {faculty.map((f) => (
                <label key={f.id} className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={targets.includes(f.id)} onChange={(e) => setTargets((t) => (e.target.checked ? [...t, f.id] : t.filter((x) => x !== f.id)))} />
                  {f.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      )}
      {files.length > 0 && (
        <ul className="text-xs text-muted">
          {files.map((f, i) => (
            <li key={i}>
              {f.name}{" "}
              <button type="button" className="underline" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>
                remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {scope === "ALL_MY_COURSES" && <p className="text-xs text-muted">One copy goes to each of your current courses.</p>}
      {error && <p role="alert" className="text-sm text-rose">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={secondaryBtn} onClick={() => onDone()}>
          Cancel
        </button>
        <button type="submit" className={primaryBtn} disabled={busy}>
          {busy ? "Posting…" : "Post"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
function Thread({ postId, backend, list, ctx, onBack }: { postId: string; backend: ForumBackend; list: ListResult; ctx: ForumCtx; onBack: () => void }) {
  const [data, setData] = useState<{ post: PostView; replies: ReplyView[] } | null>(null);
  const [error, setError] = useState("");
  const [reply, setReply] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const viewer = viewerFrom(list, ctx);

  const load = useCallback(async () => {
    try {
      setData(await backend.thread(postId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [backend, postId]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!data) return <p className="text-sm text-muted">{error || "Loading…"}</p>;
  const { post, replies } = data;
  const mod = canModerate(viewer, post);
  const ordered = post.acceptedReplyId ? [...replies].sort((a, b) => (a.id === post.acceptedReplyId ? -1 : b.id === post.acceptedReplyId ? 1 : 0)) : replies;

  return (
    <div className="space-y-6">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate hover:underline">
        <ArrowLeft className="h-4 w-4" /> All posts
      </button>

      <article className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{post.title}</h1>
            <p className="text-xs text-muted">
              {post.authorName}
              {roleTag(post.authorRole)}, {when(post.createdAt)}
              {post.editedAt ? ", edited" : ""}. Visible to: {SCOPE_LABEL[post.scope].toLowerCase()}
              {post.anonymous && list.isTeacher ? ". Posted anonymously to classmates" : ""}
            </p>
          </div>
          {mod && (
            <div className="flex flex-wrap gap-1">
              <button type="button" className={quietBtn} onClick={() => act(() => backend.moderate(post.id, post.pinned ? "unpin" : "pin"))}>
                <Pin className="h-3.5 w-3.5" /> {post.pinned ? "Unpin" : "Pin"}
              </button>
              <button type="button" className={quietBtn} onClick={() => act(() => backend.moderate(post.id, post.locked ? "unlock" : "lock"))}>
                <Lock className="h-3.5 w-3.5" /> {post.locked ? "Unlock" : "Lock"}
              </button>
              <button type="button" className={quietBtn} onClick={() => act(() => backend.moderate(post.id, post.status === "resolved" ? "reopen" : "resolve"))}>
                <Check className="h-3.5 w-3.5" /> {post.status === "resolved" ? "Reopen" : "Mark resolved"}
              </button>
            </div>
          )}
        </div>
        <Item item={post} type="post" post={post} viewer={viewer} replyCount={replies.length} backend={backend} act={act} onDeleted={onBack} />
      </article>

      {error && <p role="alert" className="text-sm text-rose">{error}</p>}

      <section aria-label="Replies" className="space-y-4">
        <h2 className={sectionTitle}>
          {replies.length} repl{replies.length === 1 ? "y" : "ies"}
        </h2>
        {ordered.map((r) => (
          <div key={r.id} className={`rounded-xl border p-4 ${r.id === post.acceptedReplyId ? "border-clay" : "border-line"}`}>
            {r.id === post.acceptedReplyId && (
              <p className="mb-2 inline-flex items-center gap-1 text-xs font-semibold">
                <Check className="h-3.5 w-3.5 text-clay" /> Accepted answer
              </p>
            )}
            <p className="mb-1 text-xs text-muted">
              {r.authorName}
              {roleTag(r.authorRole)}, {when(r.createdAt)}
              {r.editedAt ? ", edited" : ""}
            </p>
            <Item item={r} type="reply" post={post} viewer={viewer} replyCount={0} backend={backend} act={act} />
            {mod && post.channel !== "FACULTY" && (
              <button
                type="button"
                className={`${quietBtn} mt-1`}
                onClick={() => act(() => backend.moderate(post.id, r.id === post.acceptedReplyId ? "unaccept" : "accept", r.id))}
              >
                <Check className="h-3.5 w-3.5" /> {r.id === post.acceptedReplyId ? "Remove accepted answer" : "Accept as answer"}
              </button>
            )}
          </div>
        ))}
      </section>

      {post.locked ? (
        <p className="text-sm text-muted">This thread is locked; no new replies.</p>
      ) : list.readOnly ? null : (
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!reply.trim()) return;
            setBusy(true);
            await act(async () => {
              const id = await backend.reply(post.id, reply);
              for (const f of files) await backend.attach("reply", id, post.id, f);
              setReply("");
              setFiles([]);
            });
            setBusy(false);
          }}
        >
          <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} placeholder="Write a reply" aria-label="Reply" className={`${inputCls} w-full leading-6`} />
          <div className="flex items-center justify-between gap-2">
            <label className={`${quietBtn} cursor-pointer`}>
              <Paperclip className="h-3.5 w-3.5" /> {files.length ? `${files.length} file(s)` : "Attach files"}
              <input type="file" multiple className="hidden" aria-label="Attach files to reply" onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, MAX_ATTACHMENTS))} />
            </label>
            <button type="submit" className={primaryBtn} disabled={busy || !reply.trim()}>
              Reply
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function Item({
  item,
  type,
  post,
  viewer,
  replyCount,
  backend,
  act,
  onDeleted,
}: {
  item: PostView | ReplyView;
  type: ItemType;
  post: PostView;
  viewer: ReturnType<typeof viewerFrom>;
  replyCount: number;
  backend: ForumBackend;
  act: (fn: () => Promise<unknown>) => Promise<void>;
  onDeleted?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.content);
  const mine = item.authorId === viewer.id;
  const author = { authorId: item.authorId ?? "", authorRole: item.authorRole };
  return (
    <div className="space-y-2">
      {editing ? (
        <div className="space-y-2">
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={4} aria-label="Edit" className={`${inputCls} w-full`} />
          <div className="flex gap-2">
            <button type="button" className={primaryBtn} onClick={() => act(() => backend.edit(type, item.id, type === "post" ? (item as PostView).title : "", draft)).then(() => setEditing(false))}>
              Save
            </button>
            <button type="button" className={secondaryBtn} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        item.content && <p className="whitespace-pre-wrap text-sm leading-7">{item.content}</p>
      )}
      {item.attachments.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {item.attachments.map((a: Attachment) => (
            <li key={a.path}>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs hover:border-clay"
                onClick={async () => {
                  try {
                    saveBlob(await backend.download(a), a.name);
                  } catch (e) {
                    window.alert(e instanceof Error ? e.message : String(e));
                  }
                }}
              >
                <Paperclip className="h-3 w-3" /> {a.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <button type="button" aria-pressed={item.myReaction === "like"} className={`${quietBtn} ${item.myReaction === "like" ? "bg-mist text-ink" : ""}`} onClick={() => act(() => backend.react(type, item.id, "like"))}>
          <ThumbsUp className="h-3.5 w-3.5" /> {item.likes}
          <span className="sr-only">Like</span>
        </button>
        <button type="button" aria-pressed={item.myReaction === "dislike"} className={`${quietBtn} ${item.myReaction === "dislike" ? "bg-mist text-ink" : ""}`} onClick={() => act(() => backend.react(type, item.id, "dislike"))}>
          <ThumbsDown className="h-3.5 w-3.5" /> {item.dislikes}
          <span className="sr-only">Dislike</span>
        </button>
        {item.authorId !== null && canMarkup(viewer, post, author) && (
          <>
            <button type="button" aria-pressed={item.myMarkup === 1} className={`${quietBtn} ${item.myMarkup === 1 ? "bg-slate text-white hover:bg-slate hover:text-white" : ""}`} onClick={() => act(() => backend.markup(type, item.id, 1, ""))}>
              Mark up +1
            </button>
            <button type="button" aria-pressed={item.myMarkup === -1} className={`${quietBtn} ${item.myMarkup === -1 ? "bg-slate text-white hover:bg-slate hover:text-white" : ""}`} onClick={() => act(() => backend.markup(type, item.id, -1, ""))}>
              Mark down −1
            </button>
          </>
        )}
        {item.markup !== null && item.markup !== 0 && <span className="px-2 text-muted">Teacher score {item.markup > 0 ? `+${item.markup}` : item.markup}</span>}
        {item.reports ? <span className="px-2 text-rose">Reported {item.reports}×</span> : null}
        <span className="ml-auto flex items-center gap-1">
          {mine && canEdit(viewer, { authorId: viewer.id, createdAt: item.createdAt }) && !editing && (
            <button type="button" className={quietBtn} onClick={() => setEditing(true)}>
              <Pencil className="h-3.5 w-3.5" /> Edit
            </button>
          )}
          {!mine && post.channel !== "FACULTY" && viewer.role === "student" && (
            <button
              type="button"
              className={quietBtn}
              onClick={() => {
                const reason = window.prompt("Why are you reporting this? Your teacher will see it.");
                if (reason !== null) void act(() => backend.report(type, item.id, reason));
              }}
            >
              <Flag className="h-3.5 w-3.5" /> Report
            </button>
          )}
          {canDelete(viewer, post, { authorId: item.authorId ?? "" }, replyCount) && (
            <button
              type="button"
              className={dangerQuietBtn}
              onClick={() => {
                if (window.confirm(type === "post" ? "Delete this post and its replies?" : "Delete this reply?")) void act(() => backend.remove(type, item.id)).then(() => type === "post" && onDeleted?.());
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

async function downloadArchive(backend: ForumBackend, courseId: string, name: string) {
  try {
    const data = await backend.archive(courseId);
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    const table = (rows: unknown[]) => {
      const objs = rows as Record<string, unknown>[];
      const keys = [...new Set(objs.flatMap((o) => Object.keys(o)))];
      return toCsv([keys, ...objs.map((o) => keys.map((k) => (typeof o[k] === "object" && o[k] !== null ? JSON.stringify(o[k]) : (o[k] as string | number | null))))]);
    };
    for (const [k, rows] of Object.entries(data)) zip.file(`${k}.csv`, table(rows));
    zip.file("forum.json", JSON.stringify(data, null, 2));
    saveBlob(await zip.generateAsync({ type: "blob" }), `${name}-forum-archive.zip`);
  } catch (e) {
    window.alert(e instanceof Error ? e.message : String(e));
  }
}
