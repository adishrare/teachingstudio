"use client";

import { AskCourseCard } from "@/components/course/AskCourseCard";
import { CourseAppsCard } from "@/components/course/CourseAppsCard";
import { DriveNote } from "@/components/DriveNote";
import { announceTrashed, moveToTrash } from "@/lib/trash";
import { useEffect, useRef, useState } from "react";
import { MonitorPlay } from "lucide-react";
import { ClassPresenter } from "@/components/present/ClassPresenter";
import { presentable } from "@/lib/class-session";
import {
  AlertTriangle,
  ChevronDown,
  Copy,
  Download,
  Eye,
  FileText,
  FileUp,
  Link2,
  NotebookPen,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  ACCEPT,
  MAX_MATERIAL_BYTES,
  UNSORTED,
  copyMaterials,
  currentVersion,
  detectFamily,
  extractMaterialText,
  fetchYoutubeTitle,
  plainText,
  isVisibleNow,
  itemsForTopic,
  previousOfferings,
  safeUrl,
  searchMaterials,
  storagePathFor,
  topicTree,
  viewsOf,
  visibilityLabel,
  youtubeId,
  youtubeThumbnail,
  type TopicNode,
} from "@/lib/materials";
import { copyFile, getFile, saveBlob, storeFile } from "@/lib/material-storage";
import { driveCourse } from "@/lib/google-drive";
import { cleanText, createId, type Course, type MaterialItem, type MaterialText, type MaterialVersion, type MaterialView, type WorkspaceState } from "@/lib/store";
import { MaterialViewer, type ViewerFile } from "@/components/MaterialViewer";
import { ClassNoteView } from "@/components/notes/ClassNoteView";
import { classNoteBody, isClassNoteText } from "@/lib/class-notes";
import { dangerQuietBtn, inputCls, primaryBtn, quietBtn, secondaryBtn, sectionTitle, smallInputCls } from "./ui";

type Props = {
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
  onApply: (fn: (prev: WorkspaceState) => WorkspaceState) => void;
};

interface UploadJob {
  key: string;
  name: string;
  progress: number;
  stage: string;
  error?: string;
  done?: boolean;
}

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  key: "application/vnd.apple.keynote",
  txt: "text/plain",
};
const mimeOf = (f: File) => f.type || MIME[f.name.split(".").pop()?.toLowerCase() ?? ""] || "application/octet-stream";
const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const fmtDate = (d?: string) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "");

export function MaterialsPanel({ course, state, onUpdateState, onApply }: Props) {
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<null | { kind: "link" | "note"; topicId: string }>(null);
  const [copyOpen, setCopyOpen] = useState(false);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const [presenting, setPresenting] = useState<MaterialItem | null>(null);
  const [drag, setDrag] = useState(false);
  const [newTopic, setNewTopic] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadTopic = useRef<string>(UNSORTED);

  // Finished uploads leave the list after a few seconds; failures stay until dismissed.
  const doneCount = jobs.filter((j) => j.done).length;
  useEffect(() => {
    if (doneCount === 0) return;
    const t = setTimeout(() => setJobs((js) => js.filter((j) => !j.done)), 4000);
    return () => clearTimeout(t);
  }, [doneCount]);

  const items = state.materials.filter((m) => m.courseId === course.id);
  const visibleCount = items.filter((m) => isVisibleNow(m)).length;
  const tree = topicTree(state, course.id);
  const unsorted = itemsForTopic(state, course.id, UNSORTED);
  const hits = query.trim() ? searchMaterials(state, course.id, query) : null;
  const previous = previousOfferings(state, course.id);

  function pickFiles(topicId: string) {
    uploadTopic.current = topicId;
    fileInput.current?.click();
  }

  async function uploadAll(files: FileList | File[], topicId: string) {
    const list = Array.from(files);
    const base = Math.max(0, ...state.materials.filter((m) => m.courseId === course.id).map((m) => m.sortOrder));
    await Promise.all(list.map((f, i) => uploadOne(f, topicId, base + i + 1)));
  }

  function setJob(key: string, patch: Partial<UploadJob>) {
    setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...patch } : j)));
  }

  async function uploadOne(file: File, topicId: string, sortOrder: number, replace?: MaterialItem) {
    const key = createId();
    setJobs((js) => [...js, { key, name: file.name, progress: 0, stage: "Checking" }]);
    try {
      if (file.size > MAX_MATERIAL_BYTES) throw new Error("It is larger than 50 MB.");
      const family = await detectFamily(file);
      if (!family) throw new Error("This file type is not accepted. Use PDF, PowerPoint, Keynote, Word, an image or text.");
      const id = replace?.id ?? createId();
      const version = replace ? Math.max(0, ...replace.versions.map((v) => v.version)) + 1 : 1;
      const path = storagePathFor(course.id, id, version, file.name);
      setJob(key, { stage: "Uploading" });
      const stored = await storeFile(path, file, { onProgress: (p) => setJob(key, { progress: p * 0.8 }), drive: { course: driveCourse(course), kind: "materials", share: true } });
      setJob(key, { stage: "Reading text", progress: 0.85 });
      const ex = await extractMaterialText(file, family);
      const v: MaterialVersion = {
        version,
        storagePath: stored,
        fileName: file.name,
        mimeType: mimeOf(file),
        size: file.size,
        uploadedAt: new Date().toISOString(),
        scanned: ex.scanned,
        pageCount: ex.pages.length,
      };
      onApply((prev) => {
        const texts = ex.pages.length ? [...prev.materialTexts, { materialId: id, version, pages: ex.pages }] : prev.materialTexts;
        if (replace) {
          return {
            ...prev,
            materialTexts: texts,
            materials: prev.materials.map((m) => (m.id === id ? { ...m, versions: [...m.versions, v], currentVersion: version } : m)),
          };
        }
        const item: MaterialItem = {
          id,
          courseId: course.id,
          kind: "file",
          title: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 300) || "Untitled",
          topicIds: topicId === UNSORTED ? [] : [topicId],
          versions: [v],
          currentVersion: version,
          visibility: "hidden",
          allowDownload: true,
          sortOrder,
          createdAt: new Date().toISOString(),
        };
        return { ...prev, materialTexts: texts, materials: [...prev.materials, item] };
      });
      setJob(key, { stage: ex.note ? `Uploaded. ${ex.note}` : "Uploaded", progress: 1, done: true });
    } catch (e) {
      setJob(key, { error: e instanceof Error ? e.message : String(e), stage: "Not uploaded" });
    }
  }

  async function openItem(m: MaterialItem) {
    if (m.kind === "link" && m.url) {
      window.open(m.url, "_blank", "noopener,noreferrer");
      return;
    }
    const v = currentVersion(m);
    if (!v) return;
    try {
      const blob = await getFile(v.storagePath);
      setViewer({ title: m.title, fileName: v.fileName, mimeType: v.mimeType, blob, allowDownload: true });
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    }
  }

  function patch(id: string, p: Partial<MaterialItem>) {
    onUpdateState({ ...state, materials: state.materials.map((m) => (m.id === id ? { ...m, ...p } : m)) });
  }

  async function remove(m: MaterialItem) {
    // Students stop seeing it at once; the file stays in storage until the Trash item is removed for good.
    const opts = {
      id: createId(),
      kind: "material" as const,
      label: m.title,
      courseId: course.id,
      take: {
        materials: (x: MaterialItem) => x.id === m.id,
        materialTexts: (t: MaterialText) => t.materialId === m.id,
        materialViews: (v: MaterialView) => v.materialId === m.id,
      },
      files: m.versions.map((v) => v.storagePath).filter(Boolean),
    };
    const { item } = moveToTrash(state, opts);
    onApply((prev) => moveToTrash(prev, opts).state);
    announceTrashed(item);
  }

  function addTopic(e: React.FormEvent) {
    e.preventDefault();
    const title = cleanText(newTopic).slice(0, 200);
    if (!title) return;
    const order = Math.max(0, ...state.materialTopics.filter((t) => t.courseId === course.id).map((t) => t.sortOrder)) + 1;
    onUpdateState({ ...state, materialTopics: [...state.materialTopics, { id: createId(), courseId: course.id, title, sortOrder: order }] });
    setNewTopic("");
  }

  function removeTopic(t: TopicNode) {
    // Its items move to Unsorted (unless filed under another topic); Restore files them back here.
    const filed = state.materials.filter((m) => m.topicIds.includes(t.id)).map((m) => m.id);
    const r = moveToTrash(state, {
      kind: "material_topic",
      label: `Material topic: ${t.title}`,
      courseId: course.id,
      take: { materialTopics: (x: { id: string }) => x.id === t.id },
      links: { materialTopicId: t.id, materialIds: filed },
    });
    onUpdateState({ ...r.state, materials: r.state.materials.map((m) => ({ ...m, topicIds: m.topicIds.filter((id) => id !== t.id) })) });
    announceTrashed(r.item);
  }

  const rowProps = {
    state,
    openId,
    setOpenId,
    onOpen: openItem,
    onPatch: patch,
    onRemove: remove,
    onReplace: (m: MaterialItem, f: File) => uploadOne(f, UNSORTED, m.sortOrder, m),
    onPresent: (m: MaterialItem) => setPresenting(m),
  };

  return (
    <div
      className="relative space-y-8"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDrag(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDrag(false);
        void uploadAll(e.dataTransfer.files, UNSORTED);
      }}
    >
      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        aria-label="Choose files to upload"
        onChange={(e) => {
          if (e.target.files?.length) void uploadAll(e.target.files, uploadTopic.current);
          e.target.value = "";
        }}
      />

      <AskCourseCard courseId={course.id} />
      <CourseAppsCard courseId={course.id} />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">Study materials</h1>
          <p className="mt-1 text-sm text-muted">
            {items.length === 0
              ? "Files, links and notes for students, organised by syllabus topic."
              : `${items.length} item${items.length === 1 ? "" : "s"}, ${visibleCount} visible to students. New uploads stay hidden until you show them.`}
          </p>
          <div className="mt-1">
            <DriveNote what="files" />
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {previous.length > 0 && (
            <button type="button" className={secondaryBtn} onClick={() => setCopyOpen(true)}>
              <Copy className="h-4 w-4" /> Copy from an earlier year
            </button>
          )}
          <button type="button" className={primaryBtn} onClick={() => pickFiles(UNSORTED)}>
            <FileUp className="h-4 w-4" /> Upload files
          </button>
        </div>
      </header>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search titles and the text inside files"
          aria-label="Search materials"
          className={`${inputCls} w-full pl-9`}
        />
      </div>

      {jobs.length > 0 && (
        <ul aria-live="polite" className="space-y-2">
          {jobs.map((j) => (
            <li key={j.key} className="rounded-lg border border-line px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate font-medium">{j.name}</span>
                {j.error ? (
                  <button type="button" className={quietBtn} onClick={() => setJobs((js) => js.filter((x) => x.key !== j.key))} aria-label="Dismiss">
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <span className="shrink-0 text-xs text-muted">{Math.round(j.progress * 100)}%</span>
                )}
              </div>
              {j.error ? (
                <p className="mt-1 flex items-center gap-1.5 text-xs text-rose">
                  <AlertTriangle className="h-3.5 w-3.5" /> {j.error}
                </p>
              ) : (
                <>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-mist">
                    <div className="h-1 bg-clay transition-all" style={{ width: `${Math.round(j.progress * 100)}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-muted">{j.stage}</p>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {hits ? (
        <section aria-label="Search results" className="space-y-2">
          <p className="text-sm text-muted">{hits.length === 0 ? "Nothing matches." : `${hits.length} match${hits.length === 1 ? "" : "es"}`}</p>
          <ul className="divide-y divide-line">
            {hits.map((h) => (
              <li key={h.item.id} className="py-2">
                <button type="button" onClick={() => void openItem(h.item)} className="text-left font-semibold hover:underline">
                  {h.item.title}
                </button>
                <p className="text-xs text-muted">
                  <span className="font-medium">{h.where}:</span> {h.snippet}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <>
          {items.length === 0 && tree.length === 0 && (
            <div className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-muted">
              Add the syllabus first to organise materials by topic, or drop files here to start.
            </div>
          )}

          {tree.map((g) => (
            <section key={g.module} aria-label={g.module} className="space-y-1">
              <h2 className={`${sectionTitle} border-b border-line pb-2`}>{g.module}</h2>
              <ul>
                {g.topics.map((t) => (
                  <TopicRow
                    key={t.id}
                    topic={t}
                    items={itemsForTopic(state, course.id, t.id)}
                    onUpload={() => pickFiles(t.id)}
                    onAdd={(kind) => setAdding({ kind, topicId: t.id })}
                    onRemoveTopic={t.extra ? () => removeTopic(t) : undefined}
                    adding={adding?.topicId === t.id ? adding.kind : null}
                    addForm={
                      adding?.topicId === t.id ? (
                        <AddItem
                          kind={adding.kind}
                          onCancel={() => setAdding(null)}
                          onSave={(p, again) => {
                            const order = Math.max(0, ...items.map((m) => m.sortOrder)) + 1;
                            onUpdateState({
                              ...state,
                              materials: [
                                ...state.materials,
                                {
                                  id: createId(),
                                  courseId: course.id,
                                  kind: adding.kind,
                                  topicIds: [t.id],
                                  versions: [],
                                  currentVersion: 0,
                                  visibility: "hidden",
                                  allowDownload: true,
                                  sortOrder: order,
                                  createdAt: new Date().toISOString(),
                                  ...p,
                                },
                              ],
                            });
                            if (!again) setAdding(null);
                          }}
                        />
                      ) : null
                    }
                    {...rowProps}
                  />
                ))}
              </ul>
              {g.module === "More" && null}
            </section>
          ))}

          <form onSubmit={addTopic} className="flex flex-wrap items-center gap-2">
            <input
              value={newTopic}
              onChange={(e) => setNewTopic(e.target.value)}
              placeholder="Add a topic, for example Tutorials or Previous question papers"
              aria-label="New topic"
              className={`${inputCls} min-w-0 flex-1`}
            />
            <button type="submit" className={secondaryBtn} disabled={!newTopic.trim()}>
              <Plus className="h-4 w-4" /> Add topic
            </button>
          </form>

          {unsorted.length > 0 && (
            <section aria-label="Unsorted" className="space-y-1">
              <h2 className={`${sectionTitle} border-b border-line pb-2`}>Unsorted</h2>
              <p className="text-xs text-muted">Not used for AI questions until you give them a topic.</p>
              <ul className="divide-y divide-line">
                {unsorted.map((m) => (
                  <ItemRow key={m.id} item={m} {...rowProps} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {drag && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-clay bg-white/80 text-sm font-semibold dark:bg-dark-card/80">
          Drop to upload. Files go to Unsorted, hidden from students.
        </div>
      )}

      {copyOpen && (
        <CopyDialog
          state={state}
          course={course}
          onClose={() => setCopyOpen(false)}
          onCopy={async (fromId, ids) => {
            const { state: next, files } = copyMaterials(state, fromId, course.id, ids, createId);
            const failed: string[] = [];
            const moved = new Map<string, string>();
            for (const f of files) {
              await copyFile(f.from, f.to, { course: driveCourse(course), kind: "materials", share: true })
                .then((to) => to !== f.to && moved.set(f.to, to))
                .catch(() => failed.push(f.from));
            }
            // A Drive file is copied within Drive and gets a new id.
            const fixed = moved.size
              ? { ...next, materials: next.materials.map((m) => ({ ...m, versions: m.versions.map((v) => (moved.has(v.storagePath) ? { ...v, storagePath: moved.get(v.storagePath)! } : v)) })) }
              : next;
            onUpdateState(fixed);
            setCopyOpen(false);
            if (failed.length) window.alert(`${failed.length} file(s) could not be copied. Upload them again.`);
          }}
        />
      )}

      {viewer && <MaterialViewer file={viewer} onClose={() => setViewer(null)} />}
      {presenting && <ClassPresenter course={course} state={state} material={presenting} onApply={onApply} onClose={() => setPresenting(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
type RowProps = {
  state: WorkspaceState;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  onOpen: (m: MaterialItem) => void;
  onPatch: (id: string, p: Partial<MaterialItem>) => void;
  onRemove: (m: MaterialItem) => void;
  onReplace: (m: MaterialItem, f: File) => void;
  /** CA-16: start the class by presenting this file. */
  onPresent: (m: MaterialItem) => void;
};

function TopicRow({
  topic,
  items,
  onUpload,
  onAdd,
  onRemoveTopic,
  addForm,
  adding,
  ...rowProps
}: RowProps & {
  topic: TopicNode;
  items: MaterialItem[];
  onUpload: () => void;
  onAdd: (kind: "link" | "note") => void;
  onRemoveTopic?: () => void;
  addForm: React.ReactNode;
  adding: "link" | "note" | null;
}) {
  return (
    <li className="border-b border-line py-2 last:border-b-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-sm">
          <span className="font-semibold">{topic.title}</span>
          {items.length > 0 && (
            <span className="ml-2 text-xs text-muted">
              {items.length} item{items.length === 1 ? "" : "s"}
            </span>
          )}
          {topic.taughtOn && <span className="ml-2 text-xs text-muted">taught {fmtDate(topic.taughtOn)}</span>}
        </p>
        {/* Each button adds one more item; a topic can hold any number of files, links and notes. */}
        <span className="flex items-center gap-0.5" role="group" aria-label={`Add to ${topic.title}`}>
          <button type="button" className={quietBtn} onClick={onUpload} aria-label={`Upload files to ${topic.title}`} title="Add files (you can pick several at once)">
            <Plus className="h-3.5 w-3.5" /> File
          </button>
          <button type="button" className={quietBtn} onClick={() => onAdd("link")} aria-label={`Add a link to ${topic.title}`} title="Add a link" disabled={adding !== null}>
            <Plus className="h-3.5 w-3.5" /> Link
          </button>
          <button type="button" className={quietBtn} onClick={() => onAdd("note")} aria-label={`Write a note for ${topic.title}`} title="Add a note" disabled={adding !== null}>
            <Plus className="h-3.5 w-3.5" /> Note
          </button>
          {onRemoveTopic && (
            <button type="button" className={dangerQuietBtn} onClick={onRemoveTopic} aria-label={`Remove topic ${topic.title}`}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </span>
      </div>
      {items.length > 0 && (
        <ul className="mt-1 divide-y divide-line pl-3">
          {items.map((m) => (
            <ItemRow key={m.id} item={m} {...rowProps} />
          ))}
        </ul>
      )}
      {addForm}
    </li>
  );
}

function ItemRow({ item: m, state, openId, setOpenId, onOpen, onPatch, onRemove, onReplace, onPresent }: RowProps & { item: MaterialItem }) {
  const open = openId === m.id;
  const v = currentVersion(m);
  const views = viewsOf(state, m);
  const total = views.opened.length + views.notOpened.length;
  const visible = isVisibleNow(m);
  const replaceInput = useRef<HTMLInputElement>(null);
  const yt = m.kind === "link" ? youtubeId(m.url) : null;
  const icon = yt ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={youtubeThumbnail(yt)} alt="" width={64} height={36} referrerPolicy="no-referrer" className="aspect-video w-16 rounded bg-mist object-cover" />
  ) : m.kind === "link" ? (
    <Link2 className="h-4 w-4" />
  ) : m.kind === "note" ? (
    <NotebookPen className="h-4 w-4" />
  ) : (
    <FileText className="h-4 w-4" />
  );
  const meta =
    m.kind === "link"
      ? yt
        ? "YouTube video"
        : safeHost(m.url)
      : m.kind === "note"
        ? "Note"
        : v
          ? `${v.fileName.split(".").pop()?.toUpperCase()}, ${size(v.size)}${v.pageCount > 1 ? `, ${v.pageCount} pages` : ""}${m.versions.length > 1 ? `, version ${v.version}` : ""}`
          : "No file";
  const knownTopics = topicTree(state, m.courseId).flatMap((g) => g.topics);

  return (
    <li className="py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-muted">{icon}</span>
        <button type="button" onClick={() => setOpenId(open ? null : m.id)} aria-expanded={open} className="group flex min-w-0 flex-1 items-center gap-1.5 text-left">
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium group-hover:underline">{m.title}</span>
            <span className="block text-xs text-muted">
              {meta}
              {v?.scanned && <span className="text-rose"> · no readable text</span>}
            </span>
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        {m.kind === "file" && presentable(v) && (
          <button type="button" onClick={() => onPresent(m)} className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-xs font-semibold text-cocoa hover:bg-mist" aria-label={`Start presentation: ${m.title}`}>
            <MonitorPlay className="h-3.5 w-3.5" /> Start presentation
          </button>
        )}
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${visible ? "bg-slate text-white" : "border border-line text-muted"}`}>
          {visibilityLabel(m)}
        </span>
        {visible && total > 0 && (
          <span className="text-xs text-muted" title="Students who opened it">
            <Eye className="mr-1 inline h-3.5 w-3.5" />
            {views.opened.length} of {total}
          </span>
        )}
      </div>

      {open && (
        <div className="mt-3 space-y-4 rounded-xl border border-line p-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 font-medium">
              Title
              <input
                defaultValue={m.title}
                onBlur={(e) => {
                  const t = cleanText(e.target.value).slice(0, 300);
                  if (t && t !== m.title) onPatch(m.id, { title: t });
                }}
                className={inputCls}
              />
            </label>
            <fieldset className="flex flex-col gap-1">
              <legend className="font-medium">Students</legend>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={m.visibility}
                  aria-label="Visibility"
                  onChange={(e) => {
                    const vis = e.target.value as MaterialItem["visibility"];
                    const tomorrow = new Date(Date.now() + 86400000);
                    tomorrow.setHours(9, 0, 0, 0);
                    const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
                    onPatch(m.id, { visibility: vis, visibleFrom: vis === "scheduled" ? (m.visibleFrom ?? local) : undefined });
                  }}
                  className={inputCls}
                >
                  <option value="hidden">Hidden</option>
                  <option value="visible">Visible</option>
                  <option value="scheduled">Visible from a date</option>
                </select>
                {m.visibility === "scheduled" && (
                  <input
                    type="datetime-local"
                    value={m.visibleFrom ?? ""}
                    aria-label="Visible from"
                    onChange={(e) => e.target.value && onPatch(m.id, { visibleFrom: e.target.value })}
                    className={inputCls}
                  />
                )}
              </div>
              {m.kind === "file" && (
                <label className="mt-1 inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={m.allowDownload} onChange={(e) => onPatch(m.id, { allowDownload: e.target.checked })} className="h-4 w-4 accent-[var(--color-clay)]" />
                  Students can download it
                </label>
              )}
            </fieldset>
          </div>

          <fieldset>
            <legend className="font-medium">Topics</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {knownTopics.map((t) => {
                const on = m.topicIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onPatch(m.id, { topicIds: on ? m.topicIds.filter((x) => x !== t.id) : [...m.topicIds, t.id] })}
                    className={`rounded-md border px-2 py-0.5 text-xs ${on ? "border-slate bg-slate font-semibold text-white" : "border-line text-muted hover:border-clay hover:text-ink"}`}
                  >
                    {t.title}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {m.kind === "link" && (
            <label className="flex flex-col gap-1 font-medium">
              Address
              <input
                defaultValue={m.url}
                onBlur={(e) => {
                  const u = safeUrl(e.target.value);
                  if (!u) e.target.value = m.url ?? "";
                  else if (u !== m.url) onPatch(m.id, { url: u });
                }}
                className={inputCls}
              />
            </label>
          )}
          {m.kind === "note" && isClassNoteText(m.noteText) && (
            <div className="space-y-2">
              <p className="text-xs text-muted">This is a class note written from a lecture. Edit it in “Lectures and class notes”, then publish the changes.</p>
              <div className="max-h-[28rem] overflow-auto rounded-lg border border-line p-4">
                <ClassNoteView md={classNoteBody(m.noteText!)} />
              </div>
            </div>
          )}
          {m.kind === "note" && !isClassNoteText(m.noteText) && (
            <label className="flex flex-col gap-1 font-medium">
              Note
              <textarea
                defaultValue={m.noteText}
                rows={8}
                onBlur={(e) => e.target.value !== m.noteText && onPatch(m.id, { noteText: e.target.value.slice(0, 100000) })}
                className={`${inputCls} font-mono text-[13px] leading-6`}
              />
              <span className="text-xs font-normal text-muted">Write equations in LaTeX between $ signs; they are kept as written.</span>
            </label>
          )}

          {v?.scanned && (
            <p className="flex items-start gap-2 rounded-lg bg-butter-tint p-3 text-xs">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-clay" />
              No readable text in this file, so it cannot be searched or used for AI questions. Upload a text-based PDF or the original slides.
            </p>
          )}

          {m.kind === "file" && m.versions.length > 1 && (
            <div>
              <p className="font-medium">Versions</p>
              <ul className="mt-1 text-xs text-muted">
                {[...m.versions].reverse().map((x) => (
                  <li key={x.version}>
                    Version {x.version}, {x.fileName}, {new Date(x.uploadedAt).toLocaleDateString()}
                    {x.version === m.currentVersion ? " (current)" : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {visible && total > 0 && (
            <details>
              <summary className="cursor-pointer font-medium">
                Opened by {views.opened.length} of {total} students
              </summary>
              <div className="mt-2 grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <p className="font-semibold">Opened</p>
                  <p className="text-muted">{views.opened.map((s) => s.name).join(", ") || "No one yet"}</p>
                </div>
                <div>
                  <p className="font-semibold">Not yet</p>
                  <p className="text-muted">{views.notOpened.map((s) => s.name).join(", ") || "Everyone has opened it"}</p>
                </div>
              </div>
            </details>
          )}

          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            {(m.kind === "link" || v) && (
              <button type="button" className={secondaryBtn} onClick={() => onOpen(m)}>
                <Eye className="h-4 w-4" /> {m.kind === "link" ? "Open link" : "Preview"}
              </button>
            )}
            {v && (
              <>
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={async () => {
                    try {
                      saveBlob(await getFile(v.storagePath), v.fileName);
                    } catch (e) {
                      window.alert(e instanceof Error ? e.message : String(e));
                    }
                  }}
                >
                  <Download className="h-4 w-4" /> Download
                </button>
                <button type="button" className={secondaryBtn} onClick={() => replaceInput.current?.click()}>
                  <RefreshCw className="h-4 w-4" /> Replace with a new version
                </button>
                <input
                  ref={replaceInput}
                  type="file"
                  accept={ACCEPT}
                  className="hidden"
                  aria-label="Choose the new version"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onReplace(m, f);
                    e.target.value = "";
                  }}
                />
              </>
            )}
            <button type="button" className={`${dangerQuietBtn} ml-auto`} onClick={() => onRemove(m)}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function safeHost(u?: string) {
  try {
    return u ? new URL(u).host : "";
  } catch {
    return "";
  }
}

function AddItem({
  kind,
  onSave,
  onCancel,
}: {
  kind: "link" | "note";
  /** `again`: keep the form open for the next item of the same topic. */
  onSave: (p: { title: string; url?: string; noteText?: string }, again: boolean) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState("");
  const [saved, setSaved] = useState(0);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  // YouTube: show the thumbnail and fill the title with the video's own title, unless the
  // teacher has typed a title themselves.
  const ytId = kind === "link" ? youtubeId(value) : null;
  const [ytTitle, setYtTitle] = useState<{ id: string; title: string | null } | null>(null);
  const typedTitle = useRef(false);
  useEffect(() => {
    if (!ytId) return;
    let live = true;
    const t = setTimeout(async () => {
      const found = await fetchYoutubeTitle(ytId);
      if (!live) return;
      setYtTitle({ id: ytId, title: found });
      if (found && !typedTitle.current) setTitle(found);
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ytId]);
  const ytState = !ytId ? null : ytTitle?.id !== ytId ? "loading" : ytTitle.title ? "ok" : "failed";
  return (
    <form
      className="mt-2 space-y-3 rounded-xl border border-line p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        const again = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "again";
        const done = () => {
          if (!again) return;
          setTitle("");
          setValue("");
          setError("");
          setYtTitle(null);
          typedTitle.current = false;
          setSaved((n) => n + 1);
        };
        const t = cleanText(title).slice(0, 300);
        if (kind === "link") {
          const u = safeUrl(value);
          if (!u) return setError("Enter a web address starting with https://");
          // Keep a video's exact title (e.g. "x < y"): titles are only ever shown as escaped text.
          const exact = plainText(title).trim().slice(0, 300);
          onSave({ title: exact || safeHost(u), url: u }, again);
          done();
        } else {
          if (!t) return setError("Give the note a title.");
          onSave({ title: t, noteText: value.slice(0, 100000) }, again);
          done();
        }
      }}
    >
      <p className="font-semibold">{kind === "link" ? "Add a link" : "Write a note"}</p>
      {kind === "link" && (
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="https://nptel.ac.in/… or a YouTube address"
          aria-label="Web address"
          className={`${inputCls} w-full`}
        />
      )}
      {ytId && (
        <figure className="flex items-start gap-3 rounded-lg border border-line p-2" aria-label="YouTube video preview">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={youtubeThumbnail(ytId)}
            alt=""
            width={160}
            height={90}
            referrerPolicy="no-referrer"
            className="aspect-video w-40 shrink-0 rounded-md bg-mist object-cover"
          />
          <figcaption className="min-w-0 pt-0.5 text-xs" aria-live="polite">
            <span className="block font-semibold text-muted">YouTube video</span>
            {ytState === "loading" && <span className="block text-muted">Reading the video title…</span>}
            {ytState === "ok" && <span className="mt-0.5 block text-sm font-medium text-ink">{ytTitle?.title}</span>}
            {ytState === "failed" && <span className="block text-muted">YouTube did not give the title (the video may be private). Type a title below.</span>}
          </figcaption>
        </figure>
      )}
      <input
        autoFocus={kind === "note"}
        value={title}
        onChange={(e) => {
          typedTitle.current = e.target.value.trim() !== "";
          setTitle(e.target.value);
        }}
        placeholder={kind === "link" ? "Title (optional)" : "Title"}
        aria-label="Title"
        className={`${inputCls} w-full`}
      />
      {kind === "note" && (
        <textarea
          value={value}
          onChange={(e) => setValue(e.target.value)}
          rows={6}
          placeholder="Write the note. Equations in LaTeX, e.g. $X(z) = \sum x[n] z^{-n}$"
          aria-label="Note"
          className={`${inputCls} w-full font-mono text-[13px] leading-6`}
        />
      )}
      {error && <p className="text-xs text-rose">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {saved > 0 && (
          <span className="mr-auto text-xs text-muted" role="status">
            {saved} added. Add the next one.
          </span>
        )}
        <button type="button" className={secondaryBtn} onClick={onCancel}>
          {saved > 0 ? "Done" : "Cancel"}
        </button>
        <button type="submit" name="again" className={secondaryBtn}>
          <Plus className="h-3.5 w-3.5" /> Add and add another
        </button>
        <button type="submit" className={primaryBtn}>
          Add
        </button>
      </div>
    </form>
  );
}

function CopyDialog({
  state,
  course,
  onClose,
  onCopy,
}: {
  state: WorkspaceState;
  course: Course;
  onClose: () => void;
  onCopy: (fromCourseId: string, itemIds: string[]) => Promise<void>;
}) {
  const offerings = previousOfferings(state, course.id);
  const [from, setFrom] = useState(offerings[0]?.id ?? "");
  const list = state.materials.filter((m) => m.courseId === from);
  const [picked, setPicked] = useState<string[]>(list.map((m) => m.id));
  const [busy, setBusy] = useState(false);
  const yearOf = (cid: string) => {
    const c = state.courses.find((x) => x.id === cid);
    const sem = state.semesters.find((s) => s.id === c?.semesterId);
    return state.academicYears.find((y) => y.id === sem?.academicYearId)?.label ?? "Earlier offering";
  };
  return (
    <div role="dialog" aria-modal="true" aria-label="Copy from an earlier year" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4 dark:bg-black/60">
      <div className="max-h-[85vh] w-full max-w-lg overflow-auto rounded-xl bg-white p-5 shadow-xl dark:bg-dark-card">
        <div className="flex items-center justify-between">
          <h2 className={sectionTitle}>Copy from an earlier year</h2>
          <button type="button" onClick={onClose} className={quietBtn} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-sm text-muted">Copies arrive hidden and keep their topics where this year&apos;s syllabus has the same topic.</p>
        {offerings.length > 1 && (
          <select
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPicked(state.materials.filter((m) => m.courseId === e.target.value).map((m) => m.id));
            }}
            aria-label="Offering"
            className={`${smallInputCls} mt-3`}
          >
            {offerings.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} {yearOf(o.id)}
              </option>
            ))}
          </select>
        )}
        <ul className="mt-3 max-h-80 divide-y divide-line overflow-auto">
          {list.map((m) => (
            <li key={m.id} className="py-1.5">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={picked.includes(m.id)}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, m.id] : p.filter((x) => x !== m.id)))}
                  className="h-4 w-4 accent-[var(--color-clay)]"
                />
                {m.title}
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={secondaryBtn} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={primaryBtn}
            disabled={picked.length === 0 || busy}
            onClick={async () => {
              setBusy(true);
              await onCopy(from, picked);
              setBusy(false);
            }}
          >
            {busy ? "Copying…" : `Copy ${picked.length} item${picked.length === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
