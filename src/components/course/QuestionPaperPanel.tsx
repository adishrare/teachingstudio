"use client";

/**
 * Question paper generator (DPR 3.24.1). 1. The institution's format, read from a sample paper by AI and checked by
 * the teacher. 2. Whole or partial syllabus. 3. Questions drafted by AI, each with one CO and a Bloom's level.
 * 4. Edit, check the rules, export.
 */
import { useMemo, useState } from "react";
import { assignModules, avoidFromPapers, defaultTemplate, dropRepeats, paperToTest, modulesOf, scopeTopics, templateTotal } from "@/lib/question-paper";
import { draftQuestions } from "@/lib/question-paper-ai";
import { createId, type Course, type QpTemplate, type QuestionPaper, type WorkspaceState } from "@/lib/store";
import { theoryTopics } from "@/lib/lab-syllabus";
import { FormatEditor, FormatUpload } from "./QuestionPaperFormat";
import { QuestionPaperEditor } from "./QuestionPaperEditor";
import { inputCls, primaryBtn, quietBtn, secondaryBtn, sectionTitle } from "./ui";

export function QuestionPaperPanel({ course, state, onUpdateState }: { course: Course; state: WorkspaceState; onUpdateState: (next: WorkspaceState) => void }) {
  const templates = state.qpTemplates.filter((t) => t.courseId === course.id);
  const papers = state.questionPapers.filter((p) => p.courseId === course.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const topics = useMemo(() => theoryTopics(state, course.id), [state, course.id]);
  const modules = useMemo(() => modulesOf(topics), [topics]);

  const [draft, setDraft] = useState<QpTemplate | null>(null);
  const [formatId, setFormatId] = useState<string>("");
  const [scope, setScope] = useState<"whole" | "partial">("whole");
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [avoidN, setAvoidN] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const format = templates.find((t) => t.id === formatId) ?? templates[0];
  const cos = state.courseOutcomes.filter((c) => c.courseId === course.id);
  const open = papers.find((p) => p.id === openId);
  const put = (p: QuestionPaper) => onUpdateState({ ...state, questionPapers: state.questionPapers.map((x) => (x.id === p.id ? p : x)) });

  function saveFormat(t: QpTemplate) {
    const exists = state.qpTemplates.some((x) => x.id === t.id);
    onUpdateState({ ...state, qpTemplates: exists ? state.qpTemplates.map((x) => (x.id === t.id ? t : x)) : [...state.qpTemplates, t] });
    setFormatId(t.id);
    setDraft(null);
    setMsg({ type: "ok", text: `Format "${t.name}" saved.` });
  }

  function scopedTopics() {
    return scopeTopics(state, course.id, scope, picked);
  }

  function newPaper(questions: QuestionPaper["questions"], template: QpTemplate): QuestionPaper {
    return {
      id: createId(),
      courseId: course.id,
      name: name.trim() || `${template.name} ${new Date().toLocaleDateString("en-IN")}`,
      template,
      scope,
      topicIds: scope === "partial" ? picked : [],
      questions,
      createdAt: new Date().toISOString(),
    };
  }

  async function make(withAi: boolean) {
    if (!format) return;
    setMsg(null);
    const used = scopedTopics();
    if (!used.length) {
      setMsg({ type: "err", text: scope === "partial" ? "Choose at least one topic." : "This course has no theory topics yet. Add them under Syllabus." });
      return;
    }
    // A module-wise group takes the next module of the chosen part of the syllabus.
    const template: QpTemplate = { ...format, groups: assignModules(format.groups, modulesOf(used)) };
    setBusy(true);
    try {
      if (!withAi) {
        const p = newPaper([], template);
        onUpdateState({ ...state, questionPapers: [...state.questionPapers, p] });
        setOpenId(p.id);
        return;
      }
      if (!cos.length) throw new Error("Add the course's COs under COs and assessment framework first.");
      const r0 = await draftQuestions({ courseId: course.id, template, topics: used, cos, avoid: avoidFromPapers(papers, avoidN) });
      const nr = dropRepeats(r0.questions, papers, avoidN);
      const r = { ...r0, questions: nr.questions, shortBy: r0.shortBy + nr.dropped };
      if (!r.questions.length) throw new Error("The AI gave no usable questions. Try again, or start an empty paper and write them yourself.");
      const p = newPaper(r.questions, template);
      onUpdateState({ ...state, questionPapers: [...state.questionPapers, p] });
      setOpenId(p.id);
      if (r.shortBy > 0) setMsg({ type: "err", text: `${r.shortBy} question${r.shortBy === 1 ? " is" : "s are"} missing; add them by hand or use "Replace with AI".` });
    } catch (e) {
      setMsg({ type: "err", text: e instanceof Error ? e.message : "Could not make the paper." });
    } finally {
      setBusy(false);
    }
  }

  /** QP-6: the paper becomes a tagged test in Tests; the paper remembers it, so it is made only once. */
  function makeTest(p: QuestionPaper) {
    if (p.testId && state.tests.some((t) => t.id === p.testId)) return;
    const id = createId();
    const test = paperToTest(p, id, new Date().toISOString().slice(0, 10));
    onUpdateState({ ...state, tests: [...state.tests, test], questionPapers: state.questionPapers.map((x) => (x.id === p.id ? { ...x, testId: id } : x)) });
  }

  if (open) return <QuestionPaperEditor paper={open} course={course} state={state} onChange={put} onMakeTest={makeTest} onClose={() => setOpenId(null)} />;

  const toggleTopic = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const toggleModule = (m: string) => {
    const ids = topics.filter((t) => (t.moduleName.trim() || "Topics") === m).map((t) => t.id);
    setPicked(ids.every((i) => picked.includes(i)) ? picked.filter((i) => !ids.includes(i)) : [...new Set([...picked, ...ids])]);
  };

  return (
    <div className="space-y-8" data-testid="qp-panel">
      <header>
        <h1 className={sectionTitle}>Question paper</h1>
        <p className="mt-1 text-sm text-muted">Make a paper in your institution&apos;s format. Every question carries one CO and a Bloom&apos;s level, and the rules of the assessment framework are checked as you edit.</p>
      </header>

      <section aria-labelledby="qp-fmt" className="space-y-3">
        <h2 id="qp-fmt" className="text-sm font-bold">1. Format</h2>
        {draft ? (
          <FormatEditor template={draft} modules={modules} onSave={saveFormat} onCancel={() => setDraft(null)} />
        ) : (
          <>
            <FormatUpload courseId={course.id} onRead={(t) => { setDraft(t); setMsg({ type: "ok", text: "Read the format. Check it and correct anything that is wrong before saving." }); }} />
            {templates.length > 0 && (
              <fieldset className="space-y-1">
                <legend className="text-xs font-semibold text-muted">Saved formats</legend>
                {templates.map((t) => (
                  <div key={t.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <label className="inline-flex items-center gap-2">
                      <input type="radio" name="qp-format" checked={format?.id === t.id} onChange={() => setFormatId(t.id)} />
                      {t.name}
                    </label>
                    <span className="text-xs text-muted">{t.fullMarks} marks, {t.durationText || "no time set"}, {t.groups.length} group{t.groups.length === 1 ? "" : "s"} ({templateTotal(t)} to attempt)</span>
                    <button type="button" className={quietBtn} onClick={() => setDraft(t)}>Edit</button>
                    <button type="button" className={quietBtn} onClick={() => onUpdateState({ ...state, qpTemplates: state.qpTemplates.filter((x) => x.id !== t.id) })}>Delete</button>
                  </div>
                ))}
              </fieldset>
            )}
            <button type="button" className={secondaryBtn} onClick={() => setDraft(defaultTemplate(course.id))}>Start from a standard format</button>
          </>
        )}
      </section>

      {format && !draft && (
        <>
          <section aria-labelledby="qp-scope" className="space-y-2">
            <h2 id="qp-scope" className="text-sm font-bold">2. Syllabus covered</h2>
            <div className="flex gap-4 text-sm">
              <label className="inline-flex items-center gap-2"><input type="radio" name="qp-scope" checked={scope === "whole"} onChange={() => setScope("whole")} />Whole syllabus</label>
              <label className="inline-flex items-center gap-2"><input type="radio" name="qp-scope" checked={scope === "partial"} onChange={() => setScope("partial")} />Partial syllabus</label>
            </div>
            {scope === "partial" && (
              <div className="space-y-2 rounded-xl border border-line p-3 text-sm" data-testid="qp-topics">
                {topics.length === 0 && <p className="text-muted">No theory topics yet. Add them under Syllabus.</p>}
                {modules.map((m) => {
                  const mine = topics.filter((t) => (t.moduleName.trim() || "Topics") === m);
                  return (
                    <div key={m}>
                      <label className="inline-flex items-center gap-2 font-semibold">
                        <input type="checkbox" checked={mine.every((t) => picked.includes(t.id))} onChange={() => toggleModule(m)} />
                        {m}
                      </label>
                      <ul className="ml-6 mt-1 grid gap-0.5 sm:grid-cols-2">
                        {mine.map((t) => (
                          <li key={t.id}><label className="inline-flex items-center gap-2"><input type="checkbox" checked={picked.includes(t.id)} onChange={() => toggleTopic(t.id)} />{t.title}</label></li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section aria-labelledby="qp-make" className="space-y-2">
            <h2 id="qp-make" className="text-sm font-bold">3. Make the paper</h2>
            <label className="block text-xs text-muted">
              Name of the paper
              <input className={`${inputCls} mt-1 block w-72`} value={name} onChange={(e) => setName(e.target.value)} placeholder="End semester 2026" />
            </label>
            {format.groups.some((g) => g.basis === "module") && <p className="text-xs text-muted">Module-wise groups take the modules of the syllabus above, in order, unless the format names one.</p>}
            <label className="block text-xs text-muted">
              Avoid questions used in the last
              <select className={`${inputCls} mx-1 inline-block w-20`} value={avoidN} onChange={(e) => setAvoidN(Number(e.target.value))} data-testid="qp-avoid">
                {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 0 ? "none" : n}</option>)}
              </select>
              paper{avoidN === 1 ? "" : "s"} of this course
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primaryBtn} disabled={busy} onClick={() => void make(true)}>{busy ? "Drafting…" : "Draft the paper with AI"}</button>
              <button type="button" className={secondaryBtn} disabled={busy} onClick={() => void make(false)}>Start an empty paper</button>
            </div>
          </section>
        </>
      )}

      {msg && <p role="status" className={`text-sm ${msg.type === "err" ? "text-red-700" : "text-emerald-700"}`}>{msg.text}</p>}

      <section aria-labelledby="qp-list" className="space-y-2">
        <h2 id="qp-list" className="text-sm font-bold">Papers</h2>
        {papers.length === 0 && <p className="rounded-xl border border-dashed border-line px-4 py-5 text-center text-sm text-muted">No papers yet.</p>}
        <ul className="space-y-2">
          {papers.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3 text-sm">
              <span><b>{p.name}</b> <span className="text-muted">{p.questions.length} question{p.questions.length === 1 ? "" : "s"}, {p.template.fullMarks} marks, {p.scope === "whole" ? "whole syllabus" : "partial syllabus"}</span></span>
              <span className="flex gap-2">
                <button type="button" className={secondaryBtn} onClick={() => setOpenId(p.id)}>Open</button>
                <button type="button" className={quietBtn} onClick={() => onUpdateState({ ...state, questionPapers: state.questionPapers.filter((x) => x.id !== p.id) })}>Delete</button>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
