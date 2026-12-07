"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, FileUp, Plus, Sparkles, Trash2 } from "lucide-react";
import { BLOOM_LEVELS, deriveBand, type BloomLevel } from "@/lib/assessment-framework";
import {
  cleanText,
  createId,
  type Course,
  type CourseOutcome,
  type SyllabusTopic,
  type WorkspaceState,
} from "@/lib/store";
import {
  MAX_OCR_PAGES,
  extractSyllabusFile,
  isGarbledText,
  ocrSyllabusPdf,
  parseSyllabusText,
} from "@/lib/syllabus-parser";
import { structureSyllabusWithAI, syllabusToDrafts, type CoDraft, type StructuredSyllabus, type TopicDraft } from "@/lib/ai-syllabus";

export function SyllabusPanel({
  course,
  state,
  onUpdateState,
}: {
  course: Course;
  state: WorkspaceState;
  onUpdateState: (next: WorkspaceState) => void;
}) {
  const [pasteText, setPasteText] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [progressLabel, setProgressLabel] = useState("Extracting...");
  const [scannedWarning, setScannedWarning] = useState(false);
  const [coNotApplicable, setCoNotApplicable] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  // Source of the text in the review box, recorded with the syllabus when topics are extracted
  const [source, setSource] = useState<{ fileName: string; fileType: "pdf" | "docx" | "text"; scanned: boolean } | null>(null);
  // A PDF without readable text: the teacher chooses which pages to OCR (3.10.1)
  const [ocrFile, setOcrFile] = useState<{ file: File; pageCount: number } | null>(null);
  const [ocrFrom, setOcrFrom] = useState(1);
  const [ocrTo, setOcrTo] = useState(1);
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);
  const [ocrAbort, setOcrAbort] = useState<AbortController | null>(null);
  // AI structuring (3.10): preview before anything is added to the course
  const [aiBusy, setAiBusy] = useState(false);
  const [aiPreview, setAiPreview] = useState<{
    syllabus: StructuredSyllabus;
    topics: TopicDraft[];
    cos: CoDraft[];
    provider: string;
  } | null>(null);

  // Manual topic form
  const [newMod, setNewMod] = useState("Module 1");
  const [newTitle, setNewTitle] = useState("");
  const [newHours, setNewHours] = useState(2);

  const courseTopics = state.topics
    .filter((t) => t.courseId === course.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const courseCos = state.courseOutcomes.filter((c) => c.courseId === course.id);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusMsg(null);
    setScannedWarning(false);
    setOcrFile(null);
    setProgressLabel("Reading file…");
    setExtracting(true);
    try {
      const res = await extractSyllabusFile(file, (msg) => setProgressLabel(msg));
      if (res.needsOcr) {
        setScannedWarning(true);
        setOcrFile({ file, pageCount: res.pageCount });
        setOcrFrom(1);
        setOcrTo(Math.min(res.pageCount, 5));
        setStatusMsg({
          type: "err",
          text: `This PDF has no readable text (it is scanned, or its fonts have no text mapping). Choose the pages of your course's syllabus below and run OCR.`,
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

  async function handleStructureWithAI() {
    setStatusMsg(null);
    setAiPreview(null);
    if (isGarbledText(pasteText)) {
      setStatusMsg({
        type: "err",
        text: "This text is unreadable (garbled characters). Run OCR on the PDF or paste the syllabus text first.",
      });
      return;
    }
    setAiBusy(true);
    try {
      const { syllabus, provider } = await structureSyllabusWithAI(pasteText, course.code, course.name);
      const drafts = syllabusToDrafts(syllabus);
      if (drafts.topics.length === 0 && drafts.cos.length === 0) {
        setStatusMsg({
          type: "err",
          text: `The AI found no modules or Course Outcomes for ${course.code} in this text. Check that the text contains this course's syllabus.`,
        });
        return;
      }
      setAiPreview({ syllabus, provider, ...drafts });
    } catch (err) {
      setStatusMsg({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setAiBusy(false);
    }
  }

  function handleAddAiPreview() {
    if (!aiPreview) return;
    const existingCos = state.courseOutcomes.filter((c) => c.courseId === course.id);
    const addedCos: CourseOutcome[] = coNotApplicable
      ? []
      : aiPreview.cos
          .filter((c) => !existingCos.some((e) => e.code.toUpperCase() === c.code.toUpperCase()))
          .map((c) => ({
            id: createId(),
            courseId: course.id,
            code: c.code,
            statement: cleanText(c.statement),
            bloomLevel: c.bloomLevel,
            targetLevel: 2,
          }));
    const startOrder = courseTopics.length + 1;
    const newTopics: SyllabusTopic[] = aiPreview.topics.map((t, idx) => ({
      id: createId(),
      courseId: course.id,
      moduleName: cleanText(t.moduleName),
      title: cleanText(t.title),
      lectureHours: Math.max(1, t.lectureHours),
      sortOrder: startOrder + idx,
      coIds: [],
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
          fileName: source?.fileName ?? "Pasted Syllabus",
          fileType: source?.fileType ?? "text",
          isScannedWarning: source?.scanned ?? false,
          coNotApplicable,
          uploadedAt: new Date().toISOString(),
        },
      ],
    });
    const estimated = aiPreview.topics.filter((t) => t.hoursEstimated).length;
    setAiPreview(null);
    setStatusMsg({
      type: "ok",
      text: `Added ${newTopics.length} topic(s) in syllabus order and ${addedCos.length} Course Outcome(s)${
        estimated ? `; ${estimated} topic(s) had no hours in the syllabus and were set to 2 — adjust below` : ""
      }. Map each topic to its COs in the table.`,
    });
  }

  function handleClearAllTopics() {
    if (courseTopics.length === 0) return;
    if (!window.confirm(`Delete all ${courseTopics.length} topics of ${course.code}? Course Outcomes are kept.`)) return;
    onUpdateState({ ...state, topics: state.topics.filter((t) => t.courseId !== course.id) });
    setStatusMsg({ type: "ok", text: "All topics of this course were deleted." });
  }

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

    const existingCos = state.courseOutcomes.filter((c) => c.courseId === course.id);
    const addedCos: CourseOutcome[] = [];
    if (!coNotApplicable) {
      for (const co of parsed.courseOutcomes) {
        if (!existingCos.some((e) => e.code.toUpperCase() === co.code.toUpperCase())) {
          addedCos.push({
            id: createId(),
            courseId: course.id,
            code: co.code,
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
      moduleName: t.moduleName,
      title: t.title,
      lectureHours: t.lectureHours,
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
        parsed.hasMissingHours ? " (defaulted missing lecture hours to 2 — adjust below if needed)" : ""
      }.`,
    });
  }

  function handleAddManualTopic(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const topic: SyllabusTopic = {
      id: createId(),
      courseId: course.id,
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

  function handleDeleteTopic(topicId: string) {
    onUpdateState({
      ...state,
      topics: state.topics.filter((t) => t.id !== topicId),
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black">Syllabus</h1>
          <p className="text-xs text-muted">
            Upload Word (.docx), PDF, or paste syllabus text. Extraction runs in your browser at zero cost.
          </p>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-slate px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95">
          <FileUp className="h-4 w-4" />
          {extracting ? progressLabel : "Upload PDF / Word"}
          <input
            type="file"
            accept=".pdf,.docx,.txt"
            onChange={handleFileUpload}
            disabled={extracting}
            className="hidden"
          />
        </label>
      </div>

      {scannedWarning && !ocrFile && (
        <div className="flex items-start gap-2 rounded-xl bg-butter-tint px-4 py-3 text-xs font-bold text-ink">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-peach" />
          <span>This text was read by OCR. Check it carefully before extracting topics.</span>
        </div>
      )}

      {ocrFile && (
        <div className="space-y-3 rounded-xl border border-butter bg-butter-tint p-4 text-xs dark:bg-dark-bg">
          <p className="font-bold">
            Read the PDF with OCR ({ocrFile.pageCount} page{ocrFile.pageCount === 1 ? "" : "s"}). Choose only the pages of
            this course&apos;s syllabus — at most {MAX_OCR_PAGES} at a time.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 font-bold">
              From page
              <input
                type="number"
                min={1}
                max={ocrFile.pageCount}
                value={ocrFrom}
                disabled={extracting}
                onChange={(e) => setOcrFrom(Number(e.target.value) || 1)}
                className="w-24 rounded-lg border border-mist px-2 py-1.5"
              />
            </label>
            <label className="flex flex-col gap-1 font-bold">
              To page
              <input
                type="number"
                min={1}
                max={ocrFile.pageCount}
                value={ocrTo}
                disabled={extracting}
                onChange={(e) => setOcrTo(Number(e.target.value) || 1)}
                className="w-24 rounded-lg border border-mist px-2 py-1.5"
              />
            </label>
            {!extracting ? (
              <button type="button" onClick={handleRunOcr} className="rounded-xl bg-slate px-4 py-2 font-bold text-white">
                Run OCR
              </button>
            ) : (
              <button
                type="button"
                onClick={() => ocrAbort?.abort()}
                className="rounded-xl border border-rose px-4 py-2 font-bold text-rose"
              >
                Cancel
              </button>
            )}
          </div>
          {ocrProgress !== null && (
            <div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white">
                <div className="h-2 bg-slate transition-all" style={{ width: `${Math.round(ocrProgress * 100)}%` }} />
              </div>
              <p className="mt-1 text-muted" aria-live="polite">{progressLabel}</p>
            </div>
          )}
          <p className="text-muted">
            Tip: if OCR is slow or unclear, open the PDF in Google Drive with <b>Open with → Google Docs</b>, copy your
            course&apos;s syllabus and paste it in the box below.
          </p>
        </div>
      )}

      {statusMsg && (
        <div
          className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold ${
            statusMsg.type === "ok" ? "bg-sage-tint text-deep-sage" : "bg-peach-tint text-rose"
          }`}
        >
          {statusMsg.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Paste & Parse area */}
      <div className="rounded-xl border border-mist bg-mist/40 p-4 dark:border-dark-bg dark:bg-dark-bg space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold">Paste or Review Extracted Syllabus Text</label>
          <label className="inline-flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={coNotApplicable}
              onChange={(e) => setCoNotApplicable(e.target.checked)}
              className="rounded"
            />
            Course Outcomes: Not Applicable
          </label>
        </div>
        <textarea
          rows={4}
          value={pasteText}
          onChange={(e) => setPasteText(e.target.value)}
          placeholder={`Example:\nModule 1: Signals & Systems (6 hours)\nSampling theorem; Z-transform and ROC\nCO1: Apply Z-transform methods to analyse discrete systems.`}
          className="w-full rounded-xl border border-mist bg-white p-3 text-xs dark:border-dark-card dark:bg-dark-card"
        />
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={!pasteText.trim() || aiBusy}
            onClick={handleExtractFromText}
            className="inline-flex items-center gap-1.5 rounded-xl border border-mist bg-white px-4 py-2 text-xs font-bold text-muted disabled:opacity-40 dark:bg-dark-card"
          >
            Extract without AI
          </button>
          <button
            type="button"
            disabled={!pasteText.trim() || aiBusy}
            onClick={handleStructureWithAI}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sage px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" /> {aiBusy ? "Reading the syllabus…" : "Structure with AI"}
          </button>
        </div>
        <p className="text-[11px] text-muted">
          AI picks out {course.code}&apos;s syllabus from the text, keeps its module order and hours, lists the topics
          under each module and the Course Outcomes. You review the result before anything is added.
        </p>
      </div>

      {aiPreview && (
        <div className="space-y-4 rounded-xl border-2 border-sage/40 bg-white p-4 text-xs dark:bg-dark-card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase text-muted">AI result — check before adding</p>
              <p className="text-sm font-black">
                {aiPreview.syllabus.courseCode || course.code} · {aiPreview.syllabus.courseTitle || course.name}
              </p>
              {aiPreview.syllabus.notes && <p className="mt-1 text-muted">{aiPreview.syllabus.notes}</p>}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAiPreview(null)}
                className="rounded-xl border border-mist px-4 py-2 font-bold text-muted"
              >
                Discard
              </button>
              <button type="button" onClick={handleAddAiPreview} className="rounded-xl bg-slate px-4 py-2 font-bold text-white">
                Add {aiPreview.topics.length} topics &amp; {aiPreview.cos.length} COs
              </button>
            </div>
          </div>
          <ol className="space-y-3">
            {aiPreview.syllabus.modules.map((m, i) => (
              <li key={i}>
                <p className="font-black">
                  {m.label}
                  {m.title ? `: ${m.title}` : ""}
                  <span className="ml-2 font-normal text-muted">{m.hours !== null ? `${m.hours} hours` : "hours not stated"}</span>
                </p>
                <ul className="ml-4 mt-1 list-disc space-y-0.5">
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
          {aiPreview.cos.length > 0 && (
            <div>
              <p className="font-black">Course Outcomes</p>
              <ul className="mt-1 space-y-0.5">
                {aiPreview.cos.map((c) => (
                  <li key={c.code}>
                    <b>{c.code}</b> {c.statement} <span className="text-muted">(proposed BL{c.bloomLevel})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[11px] text-muted">Read by {aiPreview.provider === "groq" ? "Groq" : "Gemini"} (free tier). Syllabus text only; no student data is sent.</p>
        </div>
      )}

      {/* Add Topic manually */}
      <form onSubmit={handleAddManualTopic} className="grid gap-2 rounded-xl bg-mist/50 p-3 dark:bg-dark-bg sm:grid-cols-6">
        <input
          type="text"
          value={newMod}
          onChange={(e) => setNewMod(e.target.value)}
          placeholder="Module name"
          className="sm:col-span-2 rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
        />
        <input
          type="text"
          required
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="Topic title..."
          className="sm:col-span-2 rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
        />
        <input
          type="number"
          min={1}
          max={40}
          value={newHours}
          onChange={(e) => setNewHours(Number(e.target.value))}
          title="Lecture hours"
          className="rounded-lg bg-white px-3 py-1.5 text-xs dark:bg-dark-card"
        />
        <button type="submit" className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate px-3 py-1.5 text-xs font-bold text-white">
          <Plus className="h-3.5 w-3.5" /> Add Topic
        </button>
      </form>

      {/* Topic List & Module-CO Mapping */}
      {courseTopics.length > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleClearAllTopics}
            className="inline-flex items-center gap-1.5 rounded-lg border border-mist px-3 py-1.5 text-xs font-bold text-rose hover:bg-peach-tint"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear all topics
          </button>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border border-mist dark:border-dark-bg">
        <table className="w-full text-left text-xs">
          <thead className="bg-mist text-[11px] uppercase text-muted dark:bg-dark-bg">
            <tr>
              <th className="px-3 py-2.5">Module</th>
              <th className="px-3 py-2.5">Topic</th>
              <th className="px-3 py-2.5">Hours</th>
              <th className="px-3 py-2.5">CO Mapping</th>
              <th className="px-3 py-2.5">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-mist dark:divide-dark-bg">
            {courseTopics.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted">
                  No syllabus topics yet. Upload a PDF/Word file or add topics above.
                </td>
              </tr>
            ) : (
              courseTopics.map((t) => (
                <tr key={t.id}>
                  <td className="px-3 py-2.5 font-semibold text-slate dark:text-sky">{t.moduleName}</td>
                  <td className="px-3 py-2.5">{t.title}</td>
                  <td className="px-3 py-2.5">
                    <input
                      type="number"
                      min={1}
                      max={40}
                      value={t.lectureHours}
                      onChange={(e) => handleUpdateTopicHours(t.id, Number(e.target.value))}
                      className="w-14 rounded-lg border border-mist bg-mist/30 px-2 py-1 text-xs dark:border-dark-bg dark:bg-dark-bg"
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {courseCos.map((co) => {
                        const active = t.coIds.includes(co.id);
                        return (
                          <button
                            key={co.id}
                            type="button"
                            onClick={() => handleToggleTopicCo(t.id, co.id)}
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                              active ? "bg-sage text-white" : "bg-mist text-muted dark:bg-dark-bg"
                            }`}
                          >
                            {co.code}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => handleDeleteTopic(t.id)}
                      aria-label="Delete topic"
                      className="rounded-lg p-1 text-rose hover:bg-peach-tint"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Extracted COs summary with Bloom's level */}
      {!coNotApplicable && courseCos.length > 0 && (
        <div className="rounded-xl bg-sky-tint/50 p-4 dark:bg-dark-bg">
          <h2 className="text-xs font-black uppercase text-muted">Course Outcomes &amp; Bloom’s Levels</h2>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {courseCos.map((co) => (
              <div key={co.id} className="rounded-lg bg-white p-2.5 text-xs dark:bg-dark-card">
                <span className="font-black text-slate dark:text-sky">{co.code}</span>{" "}
                <span className="rounded-full bg-sage-tint px-2 py-0.5 text-[10px] font-bold text-deep-sage">
                  BL{co.bloomLevel} {BLOOM_LEVELS[co.bloomLevel as BloomLevel].name} · {deriveBand(co.bloomLevel)}
                </span>
                <p className="mt-1 text-muted">{co.statement}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
