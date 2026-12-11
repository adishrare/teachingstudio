"use client";

/**
 * Student view of a course's study materials (SM-18): visible items grouped by module and topic,
 * opened in the in-app viewer, downloaded where allowed, marked "New" until opened.
 */
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, FileText, Link2, Lock, NotebookPen } from "lucide-react";
import { StudentShell } from "@/components/student/StudentShell";
import { LoadErrorScreen, LoadingScreen } from "@/components/LoadStatus";
import { MaterialViewer, type ViewerFile } from "@/components/MaterialViewer";
import { getFile } from "@/lib/material-storage";
import { ClassNoteView, type FigureBox, type SlideSource } from "@/components/notes/ClassNoteView";
import { printReport } from "@/components/reports/print";
import { classNoteBody, isClassNoteText, materialLabel } from "@/lib/class-notes";
import { youtubeId, youtubeThumbnail } from "@/lib/materials";
import { getSupabaseClient } from "@/lib/supabase";
import { percent, studentMastery, type StudentMasterySet, type TopicLock } from "@/lib/mastery";
import { canTeach, getCurrentUser, type CurrentUser } from "@/lib/workspace";

interface PageData {
  course: { code: string; name: string } | null;
  topics: { id: string; module: string; title: string; taughtOn: string | null; lock?: TopicLock | null }[];
  extraTopics: { id: string; title: string }[];
  items: {
    id: string;
    kind: "file" | "link" | "note";
    title: string;
    topicIds: string[];
    url: string | null;
    noteText: string | null;
    allowDownload: boolean;
    file: { storagePath: string; fileName: string; mimeType: string; size: number } | null;
    opened: boolean;
  }[];
}
type Item = PageData["items"][number];

function MaterialsInner() {
  const router = useRouter();
  const courseId = useSearchParams().get("course") ?? "";
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const [note, setNote] = useState<Item | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checks, setChecks] = useState<StudentMasterySet[]>([]);

  // A class note's slide figures: the page of a visible PDF of this course (SM-27).
  const resolveSlide = useCallback(
    async (pageId: string, box?: FigureBox): Promise<SlideSource> => {
      const m = pageId.match(/^(m[0-9a-f]{5})(?:-p(\d{1,4}))?$/i);
      const it = m && data?.items.find((x) => materialLabel(x.id) === m[1]!.toLowerCase());
      if (!m || !it?.file) return null;
      const page = m[2] ? Number(m[2]) : 1;
      if (/pdf/i.test(it.file.mimeType)) return { kind: "pdf", blob: await getFile(it.file.storagePath), page, title: it.title };
      // A figure on a .pptx slide: the picture itself.
      if (box && (/presentationml/.test(it.file.mimeType) || /\.pptx$/i.test(it.file.fileName))) {
        const { pptxFigureImage } = await import("@/lib/slide-figures");
        const img = await pptxFigureImage(await getFile(it.file.storagePath), page, box);
        return img ? { kind: "image", blob: img, page, title: it.title } : null;
      }
      return null;
    },
    [data]
  );

  useEffect(() => {
    void (async () => {
      const u = await getCurrentUser();
      if (!u) return router.push("/login/");
      if (canTeach(u)) return router.push("/dashboard/");
      setUser(u);
      const supabase = getSupabaseClient();
      if (!supabase) return setError("Study materials need the app to be connected to its database.");
      const { data: d, error: e } = await supabase.rpc("my_course_materials", { p_course: courseId });
      if (e) return setError(e.message);
      setData(d as PageData);
      setChecks(await studentMastery(courseId).catch(() => []));
    })();
  }, [router, courseId]);

  const open = useCallback(async (it: Item) => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    setBusy(it.id);
    try {
      const { error: e } = await supabase.rpc("material_open", { p_material: it.id });
      if (e) throw new Error(e.message);
      setData((d) => (d ? { ...d, items: d.items.map((x) => (x.id === it.id ? { ...x, opened: true } : x)) } : d));
      if (it.kind === "link" && it.url) window.open(it.url, "_blank", "noopener,noreferrer");
      else if (it.kind === "note") setNote(it);
      else if (it.file) {
        const blob = await getFile(it.file.storagePath);
        setViewer({ title: it.title, fileName: it.file.fileName, mimeType: it.file.mimeType, blob, allowDownload: it.allowDownload });
      }
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, []);

  if (error) return <LoadErrorScreen message={error} />;
  if (!data || !user) return <LoadingScreen />;

  const known = new Set([...data.topics.map((t) => t.id), ...data.extraTopics.map((t) => t.id)]);
  const groups: { module: string; topics: { id: string; title: string; taughtOn?: string | null; lock?: TopicLock | null }[] }[] = [];
  for (const t of data.topics) {
    let g = groups.find((x) => x.module === t.module);
    if (!g) groups.push((g = { module: t.module, topics: [] }));
    g.topics.push(t);
  }
  if (data.extraTopics.length) groups.push({ module: "More", topics: data.extraTopics });
  const other = data.items.filter((i) => !i.topicIds.some((id) => known.has(id)));
  const newCount = data.items.filter((i) => !i.opened).length;

  const row = (it: Item) => (
    <li key={it.id}>
      <button
        type="button"
        disabled={busy === it.id}
        onClick={() => void open(it)}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-mist disabled:opacity-60"
      >
        <span className="text-muted">
          {it.kind === "link" && youtubeId(it.url ?? undefined) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={youtubeThumbnail(youtubeId(it.url ?? undefined)!)} alt="" width={80} height={45} referrerPolicy="no-referrer" className="aspect-video w-20 rounded bg-mist object-cover" />
          ) : it.kind === "link" ? (
            <Link2 className="h-4 w-4" />
          ) : it.kind === "note" ? (
            <NotebookPen className="h-4 w-4" />
          ) : (
            <FileText className="h-4 w-4" />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{it.title}</span>
        {!it.opened && <span className="rounded-full bg-slate px-2 py-0.5 text-[11px] font-semibold text-white">New</span>}
        {busy === it.id && <span className="text-xs text-muted">Opening…</span>}
      </button>
    </li>
  );

  return (
    <StudentShell title={data.course ? `${data.course.code}: ${data.course.name}` : "Study materials"} userName={user.fullName || user.email}>
      <div className="mx-auto max-w-3xl space-y-8">
        <Link href="/student/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate hover:underline dark:text-sky">
          <ArrowLeft className="h-3.5 w-3.5" /> Home
        </Link>
        <header>
          <h1 className="text-2xl font-extrabold">Study materials</h1>
          <p className="mt-1 text-sm text-muted">
            {data.items.length === 0 ? "Your teacher has not shared any materials yet." : newCount > 0 ? `${newCount} new since you last looked.` : "You have opened everything shared so far."}
          </p>
        </header>
        {checks.length > 0 && (
          <section aria-label="Mastery checks">
            <h2 className="border-b border-line pb-2 text-base font-bold">Mastery checks</h2>
            <ul className="mt-2 space-y-2">
              {checks.map((c) => (
                <li key={c.id}>
                  <Link href={`/student/mastery/?course=${courseId}&set=${c.id}`} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-mist">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.title}</span>
                    <span className="text-xs text-muted">
                      {c.status === "not_started" ? "Not started" : c.status === "in_progress" ? `${percent(c.correctCount, c.total)}% · round ${c.round}` : c.status === "passed" ? "Passed" : "Ended early"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        {groups.map((g) => {
          const topics = g.topics.map((t) => ({ t, items: data.items.filter((i) => i.topicIds.includes(t.id)) })).filter((x) => x.items.length > 0 || x.t.lock);
          if (topics.length === 0) return null;
          return (
            <section key={g.module} aria-label={g.module}>
              <h2 className="border-b border-line pb-2 text-base font-bold">{g.module}</h2>
              {topics.map(({ t, items }) => (
                <div key={t.id} className="mt-3">
                  <p className="text-sm font-semibold">{t.title}</p>
                  {t.lock ? (
                    <p className="mt-1 flex flex-wrap items-center gap-2 rounded-lg bg-mist px-3 py-2 text-sm text-muted">
                      <Lock className="h-4 w-4 shrink-0" aria-hidden />
                      {t.lock.reason === "mastery" ? (
                        <>
                          Finish the Mastery check <strong>{t.lock.setTitle}</strong> to open this topic.{" "}
                          <Link href={`/student/mastery/?course=${courseId}&set=${t.lock.setId}`} className="font-bold text-slate underline dark:text-sky">
                            Start
                          </Link>
                        </>
                      ) : (
                        "Opens after this topic has been taught in class."
                      )}
                    </p>
                  ) : (
                    <ul className="mt-1">{items.map(row)}</ul>
                  )}
                </div>
              ))}
            </section>
          );
        })}
        {other.length > 0 && (
          <section aria-label="Other materials">
            <h2 className="border-b border-line pb-2 text-base font-bold">Other materials</h2>
            <ul className="mt-2">{other.map(row)}</ul>
          </section>
        )}
      </div>
      {viewer && <MaterialViewer file={viewer} onClose={() => setViewer(null)} />}
      {note && (
        <div role="dialog" aria-modal="true" aria-label={note.title} className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4">
          <div className={`max-h-[90vh] w-full overflow-auto rounded-xl bg-white p-6 shadow-xl dark:bg-dark-card ${isClassNoteText(note.noteText) ? "max-w-4xl" : "max-w-2xl"}`}>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-lg font-bold">{note.title}</h2>
              {isClassNoteText(note.noteText) && (
                <button type="button" onClick={() => printReport("student-note-print", { title: "Class note", subtitle: note.title.replace(/^Class note:\s*/, "") })} className="ml-auto rounded-lg px-2 py-1 text-sm font-semibold text-muted hover:bg-mist">
                  Print / PDF
                </button>
              )}
              <button type="button" onClick={() => setNote(null)} className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-mist">
                Close
              </button>
            </div>
            {isClassNoteText(note.noteText) ? (
              <div id="student-note-print" className="mt-4 print-area">
                <ClassNoteView md={classNoteBody(note.noteText!)} resolveSlide={resolveSlide} />
              </div>
            ) : (
              <p className="mt-3 whitespace-pre-wrap text-sm leading-7">{note.noteText}</p>
            )}
          </div>
        </div>
      )}
    </StudentShell>
  );
}

export default function StudentMaterialsPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <MaterialsInner />
    </Suspense>
  );
}
