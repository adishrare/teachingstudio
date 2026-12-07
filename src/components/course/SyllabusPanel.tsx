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
import { extractSyllabusFile, parseSyllabusText } from "@/lib/syllabus-parser";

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
    setProgressLabel("Extracting...");
    setExtracting(true);
    try {
      const res = await extractSyllabusFile(file, (msg) => setProgressLabel(msg));
      setScannedWarning(res.isScannedWarning);
      setPasteText(res.text);
      if (res.text.trim().length < 20) {
        setStatusMsg({
          type: "err",
          text: "Could not read readable text from this file even with OCR. Please paste syllabus text or add topics below.",
        });
      } else {
        applyParsedSyllabus(res.text, file.name, res.fileType, res.isScannedWarning);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "string"
          ? err
          : "Could not read file (browser OCR worker failed).";
      setStatusMsg({ type: "err", text: msg });
    } finally {
      setExtracting(false);
      e.target.value = "";
    }
  }

  function applyParsedSyllabus(
    raw: string,
    fileName = "Pasted Syllabus",
    fileType: "pdf" | "docx" | "text" = "text",
    isScanned = false
  ) {
    const parsed = parseSyllabusText(raw);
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

      {scannedWarning && (
        <div className="flex items-start gap-2 rounded-xl bg-butter-tint px-4 py-3 text-xs font-bold text-ink">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-peach" />
          <span>
            Warning: This PDF appears to be a scanned image. Text extraction may not succeed—please paste syllabus text
            or add topics manually below.
          </span>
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
        <div className="flex justify-end">
          <button
            type="button"
            disabled={!pasteText.trim()}
            onClick={() => applyParsedSyllabus(pasteText)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sage px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" /> Extract Topics &amp; COs
          </button>
        </div>
      </div>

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
