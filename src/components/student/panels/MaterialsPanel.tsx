"use client";

/**
 * Student view of a course's study materials (SM-18): visible items grouped by module and topic,
 * opened in the in-app viewer, downloaded where allowed, marked "New" until opened.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FileText, Link2, Lock, Maximize2, Minimize2, NotebookPen } from "lucide-react";
import { StudentViewer, useBlockPrinting, type ReaderFile } from "@/components/student/PdfReader";
import { Watermark } from "@/components/student/Watermark";
import { useFullscreen } from "@/components/student/useFullscreen";
import { getFile } from "@/lib/material-storage";
import { ClassNoteView, type FigureBox, type SlideSource } from "@/components/notes/ClassNoteView";
import { classNoteBody, isClassNoteText, materialLabel } from "@/lib/class-notes";
import { youtubeId, youtubeThumbnail } from "@/lib/materials";
import { getSupabaseClient } from "@/lib/supabase";
import { percent, studentMastery, type StudentMasterySet, type TopicLock } from "@/lib/mastery";
import { PanelHeader } from "@/components/student/PanelHeader";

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
    /** Set when a guest collaborator added it: "Name, Organisation". */
    addedBy?: string | null;
  }[];
}
type Item = PageData["items"][number];
/** A slide file cited by a released note, which the student may read even though it is not listed. */
interface FigureSource {
  id: string;
  title: string;
  file: Item["file"];
}

export function MaterialsPanel({ courseId }: { courseId: string }) {
  const [data, setData] = useState<PageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewer, setViewer] = useState<(ReaderFile & { id: string }) | null>(null);
  const [note, setNote] = useState<Item | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sources, setSources] = useState<FigureSource[]>([]);
  const [credits, setCredits] = useState<{ teacher: string | null; dates: Record<string, string> }>({ teacher: null, dates: {} });
  // The line printed faintly over a material: the teacher's name and the day it was uploaded or published.
  const creditLine = (id: string) => {
    const d = credits.dates[id];
    const when = d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB") : "";
    return [credits.teacher, when].filter(Boolean).join(" · ") || "Wingfold Edu";
  };
  useBlockPrinting(Boolean(note));
  const [checks, setChecks] = useState<StudentMasterySet[]>([]);

  // A class note's slide figures: the page of a visible PDF of this course (SM-27).
  const resolveSlide = useCallback(
    async (pageId: string, box?: FigureBox): Promise<SlideSource> => {
      const m = pageId.match(/^(m[0-9a-f]{5})(?:-p(\d{1,4}))?$/i);
      const label = m?.[1]!.toLowerCase();
      const it = m && (data?.items.find((x) => materialLabel(x.id) === label) ?? sources.find((x) => materialLabel(x.id) === label));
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
    [data, sources]
  );

  useEffect(() => {
    void (async () => {
      const supabase = getSupabaseClient();
      if (!supabase) return setError("Study materials need the app to be connected to its database.");
      const { data: d, error: e } = await supabase.rpc("my_course_materials", { p_course: courseId });
      if (e) return setError(e.message);
      setData(d as PageData);
      setChecks(await studentMastery(courseId).catch(() => []));
      const f = await supabase.rpc("my_note_figure_sources", { p_course: courseId });
      if (!f.error && Array.isArray(f.data)) setSources(f.data as FigureSource[]);
      const cr = await supabase.rpc("my_material_credits", { p_course: courseId });
      if (!cr.error && cr.data) setCredits(cr.data as typeof credits);
    })();
  }, [courseId]);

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
        setViewer({ title: it.title, fileName: it.file.fileName, mimeType: it.file.mimeType, blob, id: it.id });
      }
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }, []);

  if (error) return <p role="alert" className="rounded-xl bg-peach-tint px-4 py-3 text-sm text-rose">{error}</p>;
  if (!data) return <p role="status" className="text-sm text-muted">Loading…</p>;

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
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {it.title}
          {it.addedBy && <span className="ml-2 text-xs font-normal text-muted">Added by {it.addedBy}</span>}
        </span>
        {!it.opened && <span className="rounded-full bg-slate px-2 py-0.5 text-[11px] font-semibold text-white">New</span>}
        {busy === it.id && <span className="text-xs text-muted">Opening…</span>}
      </button>
    </li>
  );

  return (
    <>
      <div className="space-y-8">
        <PanelHeader
          title="Study materials"
          note={data.items.length === 0 ? "Your teacher has not shared any materials yet." : newCount > 0 ? `${newCount} new since you last looked.` : "You have opened everything shared so far."}
        />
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
      {viewer && <StudentViewer file={viewer} label={creditLine(viewer.id)} onClose={() => setViewer(null)} />}
      {note && <NoteDialog note={note} label={creditLine(note.id)} resolveSlide={resolveSlide} onClose={() => setNote(null)} />}
    </>
  );
}

/** A released class note. The watermark lives inside the scrolling content, so it covers every page of the note, not only the part on screen. */
function NoteDialog({ note, label, resolveSlide, onClose }: { note: { id: string; title: string; noteText?: string | null }; label: string; resolveSlide: Parameters<typeof ClassNoteView>[0]["resolveSlide"]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const { full, toggle } = useFullscreen(box);
  const classNote = isClassNoteText(note.noteText);
  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label={note.title} className={`student-protected fixed inset-0 z-50 flex items-center justify-center bg-ink/60 ${full ? "p-0" : "p-4"}`}>
      <div className={`max-h-full w-full overflow-auto bg-white shadow-xl dark:bg-dark-card ${full ? "h-full rounded-none" : `max-h-[90vh] rounded-xl ${classNote ? "max-w-4xl" : "max-w-2xl"}`}`}>
        <div className="relative p-6">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-lg font-bold">{note.title}</h2>
            <span className="ml-auto" />
            <button type="button" onClick={toggle} aria-pressed={full} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-muted hover:bg-mist">
              {full ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />} {full ? "Leave full screen" : "Full screen"}
            </button>
            <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-sm text-muted hover:bg-mist">
              Close
            </button>
          </div>
          {classNote ? (
            <div id="student-note-print" className={`mt-4 print-area ${full ? "mx-auto max-w-5xl" : ""}`}>
              <ClassNoteView md={classNoteBody(note.noteText!)} resolveSlide={resolveSlide} />
            </div>
          ) : (
            <p className="mt-3 whitespace-pre-wrap text-sm leading-7">{note.noteText}</p>
          )}
          <Watermark label={label} />
        </div>
      </div>
    </div>
  );
}
