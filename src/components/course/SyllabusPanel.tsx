"use client";

import { announceTrashed, moveToTrash } from "@/lib/trash";
import { useState } from "react";
import { AlertTriangle, BookOpen, BookMarked, Check, CheckCircle2, FileUp, FlaskConical, Plus, Sparkles, Trash2, X } from "lucide-react";
import { BLOOM_LEVELS, deriveBand, type BloomLevel } from "@/lib/assessment-framework";
import {
  cleanText,
  createId,
  type Course,
  type CourseOutcome,
  type SyllabusKind,
  type SyllabusTopic,
  type WorkspaceState,
  outcomesOfKind,
} from "@/lib/store";
import { splitOutcomes } from "@/lib/co-clear";
import {
  MAX_OCR_PAGES,
  extractSyllabusFile,
  isGarbledText,
  ocrSyllabusPdf,
  parseSyllabusText,
} from "@/lib/syllabus-parser";
import { courseTopicsOf } from "@/lib/lab-syllabus";
import { posForCos } from "@/lib/co-coverage";
import { MAX_PDF_BYTES, mapCosWithAI, structureSyllabusWithAI, syllabusToDrafts, type CoDraft, type StructuredSyllabus, type TopicDraft } from "@/lib/ai-syllabus";

/** The syllabus of a course: Theory and Laboratory, each added and mapped to COs the same way. */
export function SyllabusPanel({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void }) {
  const [kind, setKind] = useState<SyllabusKind>("theory");
  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Syllabus" className="flex w-fit rounded-xl bg-mist p-1 text-xs font-bold dark:bg-dark-bg">
        {([["theory", "Theory syllabus", BookOpen], ["lab", "Laboratory syllabus", FlaskConical]] as const).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={kind === id}
            onClick={() => setKind(id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${kind === id ? "bg-white text-ink shadow-2xs dark:bg-dark-card dark:text-dark-text" : "text-muted"}`}
          >
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
      </div>
      <SyllabusEditor key={kind} kind={kind} course={course} state={state} onUpdateState={onUpdateState} />
    </div>
  );
}

function SyllabusEditor({
  kind,
  course,
  state,
  onUpdateState,
}: {
  kind: SyllabusKind;
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const isLab = kind === "lab";
  const [pasteText, setPasteText] = useState("");
  // The import area is open while the course has no topics; afterwards it opens on request.
  const [importOpen, setImportOpen] = useState(() => !state.topics.some((t) => t.courseId === course.id && (t.kind === "lab") === isLab));
  const [extracting, setExtracting] = useState(false);
  const [progressLabel, setProgressLabel] = useState("Extracting...");
  const [scannedWarning, setScannedWarning] = useState(false);
  const [coNotApplicable, setCoNotApplicable] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  // Source of the text in the review box, recorded with the syllabus when topics are extracted
  const [source, setSource] = useState<{ fileName: string; fileType: "pdf" | "docx" | "text"; scanned: boolean } | null>(null);
  // A PDF without readable text: the teacher chooses which pages to OCR (3.10.1)
  // The uploaded PDF itself: when there is one, the AI reads it directly and the text box (OCR or pasted) is only the fallback.
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [useTextInstead, setUseTextInstead] = useState(false);
  const [ocrFile, setOcrFile] = useState<{ file: File; pageCount: number } | null>(null);
  const [ocrFrom, setOcrFrom] = useState(1);
  const [ocrTo, setOcrTo] = useState(1);
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);
  const [ocrAbort, setOcrAbort] = useState<AbortController | null>(null);
  // AI structuring (3.10): preview before anything is added to the course
  const [aiBusy, setAiBusy] = useState(false);
  const [refsOpen, setRefsOpen] = useState(false);
  const [aiPreview, setAiPreview] = useState<{
    syllabus: StructuredSyllabus;
    topics: TopicDraft[];
    cos: CoDraft[];
    provider: string;
  } | null>(null);

  // AI CO mapping (3.10.3): proposal applied at once, changed by clicking, one-step undo
  const [mapOpen, setMapOpen] = useState(false);
  const [mapInstruction, setMapInstruction] = useState("");
  const [mapBusy, setMapBusy] = useState(false);
  const [mapUndo, setMapUndo] = useState<Map<string, string[]> | null>(null);

  // Manual topic form
  const [newMod, setNewMod] = useState(isLab ? "Experiments" : "Module 1");
  const [newTitle, setNewTitle] = useState("");
  const [newHours, setNewHours] = useState(isLab ? 1 : 2);

  const courseTopics = courseTopicsOf(state, course.id, kind);
  /** Fields every new topic of this syllabus carries: lab experiments are marked "lab". */
  const refs = state.syllabusDocs
    .filter((d) => d.courseId === course.id && (d.kind === "lab") === isLab)
    .flatMap((d) => d.references ?? []);
  const kindField = isLab ? { kind: "lab" as const } : {};
  // The theory syllabus and the laboratory syllabus each have their own Course Outcomes; a lab shows none until its own syllabus gives them.
  const courseCos = outcomesOfKind(state.courseOutcomes, course.id, isLab);
  const coCode = (code: string) => (isLab ? `L${code.replace(/^L/i, "")}` : code);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusMsg(null);
    setScannedWarning(false);
    setOcrFile(null);
    setUseTextInstead(false);
    setPdfFile(/\.pdf$/i.test(file.name) && file.size <= MAX_PDF_BYTES ? file : null);
    setProgressLabel("Reading file…");
    setExtracting(true);
    try {
      const res = await extractSyllabusFile(file, (msg) => setProgressLabel(msg));
      if (res.needsOcr) {
        setScannedWarning(true);
        setOcrFile({ file, pageCount: res.pageCount });
        setOcrFrom(1);
        setOcrTo(Math.min(res.pageCount, 5));
        setSource({ fileName: file.name, fileType: "pdf", scanned: true });
        setStatusMsg({
          type: "err",
          text: `This PDF has no readable text (it is scanned, or its fonts have no text mapping). You can click Structure with AI now: it reads the PDF itself, without OCR. Or choose the pages below and run OCR to get text you can copy.`,
        });
        return;
      }
      setPasteText(res.text);
      setSource({ fileName: file.name, fileType: res.fileType, scanned: res.isScannedWarning });
      setStatusMsg({
        type: "ok",
        text: "Text read from the file. Check it in the box below (remove other courses' text if the file has several), then click Structure with AI (or Extract without AI).",
      });
    } catch (err) {
      setStatusMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setExtracting(false);
      e.target.value = "";
    }
  }

  async function handleRunOcr() {
    if (!ocrFile) return;
    const from = Math.max(1, Math.min(ocrFrom, ocrFile.pageCount));
    const to = Math.max(from, Math.min(ocrTo, ocrFile.pageCount, from + MAX_OCR_PAGES - 1));
    const ctrl = new AbortController();
    setOcrAbort(ctrl);
    setStatusMsg(null);
    setExtracting(true);
    setOcrProgress(0);
    try {
      const text = await ocrSyllabusPdf(
        ocrFile.file,
        from,
        to,
        (msg, fraction) => {
          setProgressLabel(msg);
          setOcrProgress(fraction);
        },
        ctrl.signal
      );
      if (text.trim().length < 20 || isGarbledText(text)) {
        setStatusMsg({
          type: "err",
          text: "OCR could not read clear text from these pages. Try other pages, or open the PDF in Google Drive with Google Docs and paste the text here.",
        });
        return;
      }
      setPasteText(text);
      setSource({ fileName: ocrFile.file.name, fileType: "pdf", scanned: true });
      setOcrFile(null);
      setStatusMsg({
        type: "ok",
        text: `OCR read pages ${from}–${to}. Check and correct the text below, then click Structure with AI (or Extract without AI).`,
      });
    } catch (err) {
      setStatusMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setExtracting(false);
      setOcrProgress(null);
      setOcrAbort(null);
    }
  }

  function handleExtractFromText() {
    setStatusMsg(null);
    if (isGarbledText(pasteText)) {
      setStatusMsg({
        type: "err",
        text: "This text is unreadable (garbled characters), so no topics were created. Run OCR on the PDF or paste the syllabus text.",
      });
      return;
    }
    applyParsedSyllabus(pasteText, source?.fileName, source?.fileType, source?.scanned ?? false);
  }

  const usePdf = Boolean(pdfFile) && !useTextInstead;

  async function handleStructureWithAI() {
    setStatusMsg(null);
    setAiPreview(null);
    // Unreadable text only matters when the text is what the AI will read.
    if (!usePdf && isGarbledText(pasteText)) {
      setStatusMsg({
        type: "err",
        text: "This text is unreadable (garbled characters). Run OCR on the PDF or paste the syllabus text first.",
      });
      return;
    }
    setAiBusy(true);
    try {
      let result = await structureSyllabusWithAI(pasteText, course.code, course.name, usePdf ? pdfFile : null);
      let drafts = syllabusToDrafts(result.syllabus);
      // The PDF gave nothing (for instance several courses and none matched): try the checked text of the same file.
      if (usePdf && drafts.topics.length === 0 && drafts.cos.length === 0 && pasteText.trim().length >= 40 && !isGarbledText(pasteText)) {
        result = await structureSyllabusWithAI(pasteText, course.code, course.name, null);
        drafts = syllabusToDrafts(result.syllabus);
      }
      if (drafts.topics.length === 0 && drafts.cos.length === 0) {
        setStatusMsg({
          type: "err",
          text: `The AI found no modules or Course Outcomes for ${course.code} in ${usePdf ? "this PDF" : "this text"}. Check that it contains this course's syllabus.`,
        });
        return;
      }
      setAiPreview({ syllabus: result.syllabus, provider: result.provider, ...drafts });
    } catch (err) {
      setStatusMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiBusy(false);
    }
  }

  function handleAddAiPreview() {
    if (!aiPreview) return;
    const existingCos = courseCos;
    const addedCos: CourseOutcome[] = coNotApplicable
      ? []
      : aiPreview.cos
          .filter((c) => !existingCos.some((e) => e.code.toUpperCase() === coCode(c.code).toUpperCase()))
          .map((c) => ({
            id: createId(),
            courseId: course.id,
            ...(isLab ? { kind: "lab" as const } : {}),
            code: coCode(c.code),
            statement: cleanText(c.statement),
            bloomLevel: c.bloomLevel,
            targetLevel: 2,
          }));
    const startOrder = courseTopics.length + 1;
    const newTopics: SyllabusTopic[] = aiPreview.topics.map((t, idx) => ({
      id: createId(),
      courseId: course.id,
      ...kindField,
      moduleName: cleanText(t.moduleName),
      title: cleanText(t.title),
      // A lab experiment is one lab class unless the teacher says otherwise.
      lectureHours: isLab ? 1 : Math.max(1, t.lectureHours),
      sortOrder: startOrder + idx,
      coIds: [],
    }));
    onUpdateState({
      ...state,
      courseOutcomes: [...state.courseOutcomes, ...addedCos],
      topics: [...state.topics, ...newTopics],
      syllabusDocs: [
        // A new syllabus with books replaces the books saved by an earlier upload of the same part.
        ...(aiPreview.syllabus.references?.length
          ? state.syllabusDocs.map((d) => (d.courseId === course.id && (d.kind === "lab") === isLab && d.references ? { ...d, references: undefined } : d))
          : state.syllabusDocs),
        {
          id: createId(),
          courseId: course.id,
          ...kindField,
          fileName: source?.fileName ?? "Pasted Syllabus",
          fileType: source?.fileType ?? "text",
          isScannedWarning: source?.scanned ?? false,
          coNotApplicable,
          ...(aiPreview.syllabus.references?.length ? { references: aiPreview.syllabus.references } : {}),
          uploadedAt: new Date().toISOString(),
        },
      ],
    });
    const estimated = aiPreview.topics.filter((t) => t.hoursEstimated).length;
    setAiPreview(null);
    setStatusMsg({
      type: "ok",
      text: `Added ${newTopics.length} topic(s) in syllabus order and ${addedCos.length} Course Outcome(s)${
        isLab
          ? "; each experiment is set to 1 lab class — change the Classes column where an experiment takes more"
          : estimated
            ? `; ${estimated} topic(s) had no hours in the syllabus and were set to 2 — adjust below`
            : ""
      }. Map each ${isLab ? "experiment" : "topic"} to its COs in the table.`,
    });
  }

  /** Clears the topics (when asked) and the Course Outcomes of this syllabus that nothing else uses. Everything goes to the Trash first. */
  function clearSyllabus(withTopics: boolean) {
    const { clear, kept } = splitOutcomes(state, course.id, isLab);
    if ((!withTopics || courseTopics.length === 0) && clear.length === 0) {
      setStatusMsg({ type: "err", text: kept.length ? "These Course Outcomes are used by questions, tests, assignments or rubrics, so they were kept." : "Nothing to clear." });
      return;
    }
    const gone = new Set(clear.map((c) => c.id));
    const what = [withTopics && courseTopics.length ? `${courseTopics.length} ${isLab ? "experiments" : "topics"}` : "", clear.length ? `${clear.length} Course Outcome${clear.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
    const { state: next, item } = moveToTrash(state, {
      kind: withTopics ? "all_topics" : "course_outcomes",
      label: `${isLab ? "Laboratory" : "Theory"} syllabus: ${what}`,
      courseId: course.id,
      take: {
        ...(withTopics ? { topics: (t: SyllabusTopic) => t.courseId === course.id && (t.kind === "lab") === isLab } : {}),
        courseOutcomes: (c: CourseOutcome) => gone.has(c.id),
        coPoMappings: (m: { coId: string }) => gone.has(m.coId),
      },
    });
    onUpdateState(next);
    setStatusMsg({
      type: "ok",
      text: `${what} moved to the Trash.${kept.length ? ` ${kept.length} Course Outcome${kept.length === 1 ? " was" : "s were"} kept because questions, tests, assignments or rubrics use ${kept.length === 1 ? "it" : "them"}.` : ""}`,
    });
    announceTrashed(item);
  }
  const handleClearAllTopics = () => clearSyllabus(true);

  function applyParsedSyllabus(
    raw: string,
    fileName = "Pasted Syllabus",
    fileType: "pdf" | "docx" | "text" = "text",
    isScanned = false
  ) {
    const parsed = parseSyllabusText(raw);
    // Never store unreadable lines as topics
    parsed.topics = parsed.topics.filter((t) => !isGarbledText(`${t.moduleName} ${t.title}`));
    parsed.courseOutcomes = parsed.courseOutcomes.filter((c) => !isGarbledText(c.statement));
    if (parsed.topics.length === 0 && parsed.courseOutcomes.length === 0) {
      setStatusMsg({ type: "err", text: "No modules, topics, or COs were detected in the text." });
      return;
    }

    const existingCos = courseCos;
    const addedCos: CourseOutcome[] = [];
    if (!coNotApplicable) {
      for (const co of parsed.courseOutcomes) {
        if (!existingCos.some((e) => e.code.toUpperCase() === coCode(co.code).toUpperCase())) {
          addedCos.push({
            id: createId(),
            courseId: course.id,
            ...(isLab ? { kind: "lab" as const } : {}),
            code: coCode(co.code),
            statement: co.statement,
            bloomLevel: co.proposedBloomLevel,
            targetLevel: 2,
          });
        }
      }
    }

    const allCourseCos = [...existingCos, ...addedCos];
    const startOrder = courseTopics.length + 1;
    const newTopics: SyllabusTopic[] = parsed.topics.map((t, idx) => ({
      id: createId(),
      courseId: course.id,
      ...kindField,
      moduleName: t.moduleName,
      title: t.title,
      lectureHours: isLab ? 1 : t.lectureHours,
      sortOrder: startOrder + idx,
      coIds: allCourseCos[0] ? [allCourseCos[0].id] : [],
    }));

    onUpdateState({
      ...state,
      courseOutcomes: [...state.courseOutcomes, ...addedCos],
      topics: [...state.topics, ...newTopics],
      syllabusDocs: [
        ...state.syllabusDocs,
        {
          id: createId(),
          courseId: course.id,
          ...kindField,
          fileName,
          fileType,
          isScannedWarning: isScanned,
          coNotApplicable,
          uploadedAt: new Date().toISOString(),
        },
      ],
    });

    setStatusMsg({
      type: "ok",
      text: `Extracted ${newTopics.length} topic(s) and ${addedCos.length} Course Outcome(s)${
        isLab ? "; each experiment is set to 1 lab class — change the Classes column where needed" : parsed.hasMissingHours ? " (defaulted missing lecture hours to 2 — adjust below if needed)" : ""
      }.`,
    });
  }

  function handleAddManualTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const topic: SyllabusTopic = {
      id: createId(),
      courseId: course.id,
      ...kindField,
      moduleName: cleanText(newMod),
      title: cleanText(newTitle),
      lectureHours: Math.max(1, Number(newHours) || 1),
      sortOrder: courseTopics.length + 1,
      coIds: courseCos[0] ? [courseCos[0].id] : [],
    };
    onUpdateState({ ...state, topics: [...state.topics, topic] });
    setNewTitle("");
  }

  function handleUpdateTopicHours(topicId: string, hours: number) {
    onUpdateState({
      ...state,
      topics: state.topics.map((t) => (t.id === topicId ? { ...t, lectureHours: Math.max(1, hours) } : t)),
    });
  }

  function handleToggleTopicCo(topicId: string, coId: string) {
    onUpdateState({
      ...state,
      topics: state.topics.map((t) => {
        if (t.id !== topicId) return t;
        const exists = t.coIds.includes(coId);
        return {
          ...t,
          coIds: exists ? t.coIds.filter((id) => id !== coId) : [...t.coIds, coId],
        };
      }),
    });
  }

  async function handleMapCosWithAI() {
    setMapBusy(true);
    setStatusMsg(null);
    try {
      const proposal = await mapCosWithAI(courseTopics, courseCos, mapInstruction.trim());
      if (!proposal.size) throw new Error("The AI returned no mapping. Try again, or map the COs by clicking them.");
      setMapUndo(new Map(courseTopics.map((t) => [t.id, t.coIds])));
      onUpdateState({ ...state, topics: state.topics.map((t) => (proposal.has(t.id) ? { ...t, coIds: proposal.get(t.id)! } : t)) });
      setMapOpen(false);
      setStatusMsg({ type: "ok", text: `COs mapped by AI for ${proposal.size} of ${courseTopics.length} topics. Check them: click a CO to add or remove it.` });
    } catch (e) {
      setStatusMsg({ type: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setMapBusy(false);
    }
  }

  function handleUndoMap() {
    if (!mapUndo) return;
    onUpdateState({ ...state, topics: state.topics.map((t) => (mapUndo.has(t.id) ? { ...t, coIds: mapUndo.get(t.id)! } : t)) });
    setMapUndo(null);
    setStatusMsg({ type: "ok", text: "The earlier CO mapping is back." });
  }

  function handleDeleteTopic(topicId: string) {
    const topic = state.topics.find((t) => t.id === topicId);
    const { state: next, item } = moveToTrash(state, {
      kind: "topic",
      label: topic?.title ?? "Topic",
      courseId: course.id,
      take: { topics: (t: SyllabusTopic) => t.id === topicId },
    });
    onUpdateState(next);
    announceTrashed(item);
  }

  // Group topics by module, keeping the syllabus order.
  const modules: { name: string; topics: typeof courseTopics; hours: number }[] = [];
  for (const t of courseTopics) {
    let m = modules.find((x) => x.name === t.moduleName);
    if (!m) {
      m = { name: t.moduleName, topics: [], hours: 0 };
      modules.push(m);
    }
    m.topics.push(t);
    m.hours += t.lectureHours;
  }
  const totalHours = modules.reduce((n, m) => n + m.hours, 0);

  const inputCls =
    "rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink placeholder:text-muted/70 focus:border-clay focus:outline-none dark:bg-dark-bg";
  const secondaryBtn =
    "inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-white px-4 py-2 text-sm font-semibold text-ink hover:border-clay disabled:opacity-40 dark:bg-dark-bg";

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">{isLab ? "Laboratory syllabus" : "Syllabus"}</h1>
          <p className="mt-1 text-sm text-muted">
            {courseTopics.length > 0
              ? isLab
                ? `${courseTopics.length} experiments in ${modules.length} group${modules.length === 1 ? "" : "s"}, ${totalHours} lab classes`
                : `${courseTopics.length} topics in ${modules.length} module${modules.length === 1 ? "" : "s"}, ${totalHours} lecture hours`
              : isLab
                ? "Add the laboratory syllabus once. Its experiments feed the lab lesson plan, lab attendance and CO mapping."
                : "Add the syllabus once. Its topics feed the lesson plan and CO mapping."}
          </p>
        </div>
        {!importOpen && (
          <button type="button" onClick={() => setImportOpen(true)} className={secondaryBtn}>
            <FileUp className="h-4 w-4" /> Add from a {isLab ? "lab syllabus" : "syllabus"} file
          </button>
        )}
      </header>

      {statusMsg && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium ${
            statusMsg.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
          }`}
        >
          {statusMsg.type === "ok" ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {importOpen && (
        <section aria-labelledby="syl-import" className="space-y-4 rounded-xl border border-line p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="syl-import" className="text-base font-bold">{isLab ? "Add the laboratory syllabus" : "Add the syllabus"}</h2>
              <p className="mt-0.5 text-sm text-muted">
                Upload the PDF or Word file, or paste the text. Check it, then let AI arrange the {isLab ? "experiments" : "modules, topics"} and COs.
              </p>
            </div>
            {courseTopics.length > 0 && (
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted hover:bg-mist hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className={`${secondaryBtn} cursor-pointer`}>
              <FileUp className="h-4 w-4" />
              {extracting ? progressLabel : "Upload PDF or Word file"}
              <input type="file" accept=".pdf,.docx,.txt" onChange={handleFileUpload} disabled={extracting} className="hidden" />
            </label>
            <span className="text-xs text-muted">The file is read in your browser.</span>
          </div>

          {scannedWarning && !ocrFile && (
            <div className="flex items-start gap-2 rounded-lg bg-butter-tint px-4 py-3 text-sm text-ink">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-clay" />
              <span>This text was read by OCR. Check it carefully before extracting topics.</span>
            </div>
          )}

          {ocrFile && (
            <div className="space-y-3 rounded-lg bg-mist/60 p-4 text-sm">
              <p className="font-semibold">
                Read the PDF with OCR ({ocrFile.pageCount} page{ocrFile.pageCount === 1 ? "" : "s"}). Choose only the pages of
                this course&apos;s syllabus, at most {MAX_OCR_PAGES} at a time.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  From page
                  <input
                    type="number"
                    min={1}
                    max={ocrFile.pageCount}
                    value={ocrFrom}
                    disabled={extracting}
                    onChange={(e) => setOcrFrom(Number(e.target.value) || 1)}
                    className={`${inputCls} w-24`}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold">
                  To page
                  <input
                    type="number"
                    min={1}
                    max={ocrFile.pageCount}
                    value={ocrTo}
                    disabled={extracting}
                    onChange={(e) => setOcrTo(Number(e.target.value) || 1)}
                    className={`${inputCls} w-24`}
                  />
                </label>
                {!extracting ? (
                  <button type="button" onClick={handleRunOcr} className="rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white">
                    Run OCR
                  </button>
                ) : (
                  <button type="button" onClick={() => ocrAbort?.abort()} className={secondaryBtn}>
                    Cancel
                  </button>
                )}
              </div>
              {ocrProgress !== null && (
                <div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white">
                    <div className="h-1.5 bg-clay transition-all" style={{ width: `${Math.round(ocrProgress * 100)}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-muted" aria-live="polite">{progressLabel}</p>
                </div>
              )}
              <p className="text-xs text-muted">
                If OCR is slow or unclear, open the PDF in Google Drive with <b>Open with → Google Docs</b>, copy your
                course&apos;s syllabus and paste it below.
              </p>
            </div>
          )}

          <div>
            <label htmlFor="syl-text" className="text-sm font-semibold">
              {isLab ? "Laboratory syllabus text" : "Syllabus text"}
            </label>
            <textarea
              id="syl-text"
              rows={5}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={
                isLab
                  ? `Experiments\nExperiment 1: Study of the Z-transform using MATLAB\nExperiment 2: Design of an FIR low-pass filter\nCO1: Apply Z-transform methods to analyse discrete systems.`
                  : `Module 1: Signals & Systems (6 hours)\nSampling theorem; Z-transform and ROC\nCO1: Apply Z-transform methods to analyse discrete systems.`
              }
              className={`${inputCls} mt-1.5 w-full font-mono text-[13px] leading-6`}
            />
          </div>

          {pdfFile && (
            <p className="rounded-lg bg-mist px-3 py-2 text-sm text-muted dark:bg-dark-bg">
              <b className="text-ink dark:text-dark-text">{useTextInstead ? "AI will read the text above." : `AI will read the PDF itself (${pdfFile.name}), not the text above.`}</b>{" "}
              The text above is for copying and as a back-up.{" "}
              <label className="ml-1 inline-flex items-center gap-1.5">
                <input type="checkbox" checked={useTextInstead} onChange={(e) => setUseTextInstead(e.target.checked)} className="h-4 w-4 rounded accent-[var(--color-clay)]" />
                Use the text instead
              </label>
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-sm text-muted">
              <input
                type="checkbox"
                checked={coNotApplicable}
                onChange={(e) => setCoNotApplicable(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--color-clay)]"
              />
              This course has no course outcomes
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!pasteText.trim() || aiBusy} onClick={handleExtractFromText} className={secondaryBtn}>
                Extract without AI
              </button>
              <button
                type="button"
                disabled={(!pasteText.trim() && !usePdf) || aiBusy}
                onClick={handleStructureWithAI}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40"
              >
                <Sparkles className="h-4 w-4" /> {aiBusy ? "Reading the syllabus…" : "Structure with AI"}
              </button>
            </div>
          </div>
          <p className="text-xs text-muted">
            AI keeps the module order and hours, lists the topics under each module and picks out the COs. Nothing is
            added until you confirm.
          </p>
        </section>
      )}

      {aiPreview && (
        <section aria-labelledby="syl-ai" className="space-y-4 rounded-xl border border-sand bg-white p-5 text-sm dark:bg-dark-card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="syl-ai" className="text-base font-bold">Check the AI result</h2>
              <p className="mt-0.5 text-muted">
                {aiPreview.syllabus.courseCode || course.code}, {aiPreview.syllabus.courseTitle || course.name}
              </p>
              {aiPreview.syllabus.notes && <p className="mt-1 text-muted">{aiPreview.syllabus.notes}</p>}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setAiPreview(null)} className={secondaryBtn}>
                Discard
              </button>
              <button type="button" onClick={handleAddAiPreview} className="rounded-lg bg-slate px-4 py-2 font-semibold text-white hover:opacity-90">
                Add {aiPreview.topics.length} topics and {aiPreview.cos.length} COs
              </button>
            </div>
          </div>
          <ol className="space-y-3">
            {aiPreview.syllabus.modules.map((m, i) => (
              <li key={i}>
                <p className="font-semibold">
                  {m.label}
                  {m.title ? `: ${m.title}` : ""}
                  <span className="ml-2 font-normal text-muted">{m.hours !== null ? `${m.hours} hours` : "hours not stated"}</span>
                </p>
                <ul className="ml-4 mt-1 list-disc space-y-0.5 marker:text-clay">
                  {m.topics.map((t, j) => (
                    <li key={j}>
                      {t.title}
                      {t.hours !== null && <span className="text-muted"> ({t.hours} h)</span>}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
          {(aiPreview.syllabus.references?.length ?? 0) > 0 && (
            <p className="text-muted">{aiPreview.syllabus.references.length} text and reference book(s) or link(s) found; they are kept under "Text and References" at the bottom.</p>
          )}
          {aiPreview.cos.length > 0 && (
            <div>
              <p className="font-semibold">Course outcomes</p>
              <ul className="mt-1 space-y-0.5">
                {aiPreview.cos.map((c) => (
                  <li key={c.code}>
                    <b>{c.code}</b> {c.statement} <span className="text-muted">(proposed BL{c.bloomLevel})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted">
            Read by {aiPreview.provider === "groq" ? "Groq" : "Gemini"} (free tier). Syllabus text only; no student data is sent.
          </p>
        </section>
      )}

      {/* Topics, grouped by module, with CO mapping */}
      <section aria-labelledby="syl-topics">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="syl-topics" className="text-base font-bold">{isLab ? "Experiments" : "Topics"}</h2>
          {courseTopics.length > 0 && courseCos.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {mapUndo && (
                <button type="button" onClick={handleUndoMap} className="text-xs font-semibold text-muted underline underline-offset-4 hover:text-ink">
                  Undo AI mapping
                </button>
              )}
              <button
                type="button"
                onClick={() => setMapOpen((o) => !o)}
                aria-expanded={mapOpen}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                <Sparkles className="h-3.5 w-3.5" /> Map COs with AI
              </button>
            </div>
          )}
        </div>
        {mapOpen && (
          <div className="mt-3 space-y-2 rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
            <label className="flex flex-col gap-1 text-sm font-medium">
              Instruction for the AI (optional)
              <textarea
                value={mapInstruction}
                onChange={(e) => setMapInstruction(e.target.value)}
                rows={2}
                maxLength={600}
                className={inputCls}
                placeholder="For example: Module 1 serves CO1 and CO2; use CO5 only for the design topics; give each topic one CO."
              />
            </label>
            <p className="text-xs text-muted">The AI sees only the topic titles and the CO statements. You can change any mapping afterwards by clicking a CO.</p>
            <div className="flex gap-2">
              <button type="button" onClick={handleMapCosWithAI} disabled={mapBusy} className="inline-flex items-center gap-1.5 rounded-lg bg-slate px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                <Sparkles className="h-3.5 w-3.5" /> {mapBusy ? "Mapping…" : `Map ${courseTopics.length} topics`}
              </button>
              <button type="button" onClick={() => setMapOpen(false)} className="text-xs font-semibold text-muted">
                Cancel
              </button>
            </div>
          </div>
        )}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                <th className="py-2 pr-3 font-semibold">{isLab ? "Experiment" : "Topic"}</th>
                <th className="w-20 px-3 py-2 font-semibold">{isLab ? "Classes" : "Hours"}</th>
                <th className="px-3 py-2 font-semibold">Course outcomes</th>
                <th className="px-3 py-2 font-semibold">POs reached</th>
                <th className="w-10 py-2 pl-3">
                  <span className="sr-only">Delete</span>
                </th>
              </tr>
            </thead>
            {modules.length === 0 ? (
              <tbody>
                <tr>
                  <td colSpan={5} className="py-8 text-center text-muted">
                    {isLab ? "No experiments yet. Add the laboratory syllabus above, or add experiments one at a time below." : "No topics yet. Add the syllabus above, or add topics one at a time below."}
                  </td>
                </tr>
              </tbody>
            ) : (
              modules.map((m) => (
                <tbody key={m.name} className="border-b border-line last:border-b-0">
                  <tr>
                    <th colSpan={5} scope="rowgroup" className="pb-1.5 pt-5 text-left font-semibold">
                      {m.name}
                      <span className="ml-2 text-xs font-normal text-muted">{m.hours} {isLab ? "lab classes" : "hours"}</span>
                    </th>
                  </tr>
                  {m.topics.map((t) => (
                    <tr key={t.id} className="group">
                      <td className="py-2 pr-3 align-middle">{t.title}</td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          min={1}
                          max={40}
                          value={t.lectureHours}
                          aria-label={`${isLab ? "Lab classes" : "Lecture hours"} for ${t.title}`}
                          onChange={(e) => handleUpdateTopicHours(t.id, Number(e.target.value))}
                          className="w-14 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm hover:border-line focus:border-clay focus:outline-none"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1.5">
                          {courseCos.map((co) => {
                            const active = t.coIds.includes(co.id);
                            return (
                              <button
                                key={co.id}
                                type="button"
                                aria-pressed={active}
                                title={active ? `Remove ${co.code}` : `Map to ${co.code}`}
                                onClick={() => handleToggleTopicCo(t.id, co.id)}
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold transition-colors ${
                                  active
                                    ? "border-slate bg-slate text-white"
                                    : "border-line text-muted hover:border-clay hover:text-ink"
                                }`}
                              >
                                {active && <Check className="h-3 w-3" strokeWidth={3} />}
                                {co.code}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <PoChips links={posForCos(state, course.id, t.coIds)} />
                      </td>
                      <td className="py-2 pl-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteTopic(t.id)}
                          aria-label={`Delete ${t.title}`}
                          className="rounded-md p-1.5 text-muted opacity-60 hover:bg-peach-tint hover:text-rose hover:opacity-100 focus:opacity-100 group-hover:opacity-100"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))
            )}
          </table>
        </div>

        {/* Add a topic by hand */}
        <form onSubmit={handleAddManualTopic} className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <input
            type="text"
            list={`syl-modules-${kind}`}
            value={newMod}
            onChange={(e) => setNewMod(e.target.value)}
            placeholder="Module"
            aria-label="Module"
            className={`${inputCls} w-full sm:w-48`}
          />
          <datalist id={`syl-modules-${kind}`}>
            {modules.map((m) => (
              <option key={m.name} value={m.name} />
            ))}
          </datalist>
          <input
            type="text"
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder={isLab ? "New experiment" : "New topic"}
            aria-label={isLab ? "Experiment" : "Topic"}
            className={`${inputCls} min-w-0 basis-full sm:basis-auto sm:flex-1`}
          />
          <input
            type="number"
            min={1}
            max={40}
            value={newHours}
            onChange={(e) => setNewHours(Number(e.target.value))}
            aria-label={isLab ? "Lab classes" : "Lecture hours"}
            className={`${inputCls} w-20 flex-1 sm:flex-none`}
          />
          <button type="submit" className={secondaryBtn}>
            <Plus className="h-4 w-4" /> {isLab ? "Add experiment" : "Add topic"}
          </button>
        </form>
      </section>

      {/* Course outcomes with Bloom's levels */}
      {!coNotApplicable && courseCos.length > 0 && (
        <section aria-labelledby="syl-cos">
          <div className="flex items-center justify-between gap-3">
            <h2 id="syl-cos" className="text-base font-bold">Course outcomes</h2>
            <button type="button" onClick={() => clearSyllabus(false)} className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-peach-tint hover:text-rose">
              <Trash2 className="h-3.5 w-3.5" /> Clear these Course Outcomes
            </button>
          </div>
          <dl className="mt-2 divide-y divide-line">
            {courseCos.map((co) => (
              <div key={co.id} className="grid gap-1 py-3 sm:grid-cols-[4rem_1fr_auto] sm:gap-4">
                <dt className="font-bold text-ink">{co.code}</dt>
                <dd className="text-sm text-muted">{co.statement}</dd>
                <dd className="text-xs font-medium text-muted sm:text-right">
                  BL{co.bloomLevel} {BLOOM_LEVELS[co.bloomLevel as BloomLevel].name}, {deriveBand(co.bloomLevel)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <section aria-labelledby="syl-refs" className="border-t border-line pt-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="syl-refs" className="sr-only">Text and References</h2>
          <button type="button" onClick={() => setRefsOpen((v) => !v)} aria-expanded={refsOpen} className={secondaryBtn}>
            <BookMarked className="h-4 w-4" /> Text and References{refs.length ? ` (${refs.length})` : ""}
          </button>
        </div>
        {refsOpen &&
          (refs.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              No text books or references are saved for this syllabus. They are picked up when the syllabus is read with "Structure with AI" and its text includes the books and links listed at the end.
            </p>
          ) : (
            <div className="mt-3 space-y-4 text-sm">
              {(["text", "reference", "link"] as const).map((k) => {
                const items = refs.filter((r) => r.kind === k);
                if (!items.length) return null;
                return (
                  <div key={k}>
                    <p className="font-semibold">{k === "text" ? "Text books" : k === "reference" ? "Reference books" : "Links and online resources"}</p>
                    <ol className="ml-5 mt-1 list-decimal space-y-1 text-muted">
                      {items.map((r, i) => (
                        <li key={i} className="break-words">{r.citation}</li>
                      ))}
                    </ol>
                  </div>
                );
              })}
            </div>
          ))}
      </section>

      {courseTopics.length > 0 && (
        <div className="flex justify-end border-t border-line pt-4">
          <button
            type="button"
            onClick={handleClearAllTopics}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-peach-tint hover:text-rose"
          >
            <Trash2 className="h-3.5 w-3.5" /> {isLab ? "Clear all experiments and Course Outcomes" : "Clear all topics and Course Outcomes"}
          </button>
        </div>
      )}
    </div>
  );
}

/** The POs and PSOs a topic or experiment reaches through its COs, from the articulation matrix. */
function PoChips({ links }: { links: ReturnType<typeof posForCos> }) {
  if (!links.length) return <span className="text-xs text-muted" title="Map its COs here, and the COs to POs in Attainments → Course articulation matrix">–</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {links.map((l) => (
        <span key={l.id} title={`${l.code} through ${l.via.join(", ")}`} className="rounded-md bg-lavender-tint px-1.5 py-0.5 text-[11px] font-bold text-ink">
          {l.code}
          <sup className="ml-0.5 text-[9px] font-semibold text-muted">{l.strength}</sup>
        </span>
      ))}
    </div>
  );
}
