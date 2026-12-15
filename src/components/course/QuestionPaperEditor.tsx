"use client";

/** One question paper: edit each question and its CO and Bloom's level, see the rules live, export. */
import { useMemo, useState } from "react";
import { MathText } from "@/components/MathText";
import { printReport } from "@/components/reports/print";
import { DEFAULT_VERB_BANK, deriveBand, type BloomLevel } from "@/lib/assessment-framework";
import { blueprint, checkPaper, exportBlockers, headerFor, numbered, type PaperIssue } from "@/lib/question-paper";
import { draftQuestions } from "@/lib/question-paper-ai";
import { keyDocx, paperDocx, safeName, saveBlob, tagText } from "@/lib/question-paper-export";
import type { Course, QpQuestion, QuestionPaper, WorkspaceState } from "@/lib/store";
import { scopeTopics } from "@/lib/question-paper";
import { inputCls, primaryBtn, quietBtn, secondaryBtn, smallInputCls, tdCls, thCls } from "./ui";

export function QuestionPaperEditor({ paper, course, state, onChange, onMakeTest, onClose }: { paper: QuestionPaper; course: Course; state: WorkspaceState; onChange: (p: QuestionPaper) => void; onMakeTest: (p: QuestionPaper) => void; onClose: () => void }) {
  const cos = useMemo(() => state.courseOutcomes.filter((c) => c.courseId === course.id).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })), [state.courseOutcomes, course.id]);
  const issues = useMemo(() => checkPaper(paper, cos, course.yearOfStudy), [paper, cos, course.yearOfStudy]);
  const bp = useMemo(() => blueprint(paper, cos), [paper, cos]);
  const blockers = exportBlockers(issues);
  const [tags, setTags] = useState(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const code = new Map(cos.map((c) => [c.id, c.code]));
  const nums = numbered(paper);
  const issueOf = (id: string): PaperIssue[] => issues.filter((i) => i.questionId === id);
  const setQ = (id: string, patch: Partial<QpQuestion>) => onChange({ ...paper, questions: paper.questions.map((q) => (q.id === id ? { ...q, ...patch } : q)) });
  const base = safeName(`${course.code} ${paper.name}`);

  async function replace(q: QpQuestion) {
    setBusy(q.id);
    setMsg("");
    try {
      const gi = paper.template.groups.findIndex((g) => g.id === q.groupId);
      const topics = scopeTopics(state, course.id, paper.scope, paper.topicIds);
      const r = await draftQuestions({
        courseId: course.id,
        template: paper.template,
        topics,
        cos,
        counts: paper.template.groups.map((_, i) => (i === gi ? 1 : 0)),
        target: { co: code.get(q.coId), bl: q.bloomLevel },
        avoid: paper.questions.map((x) => x.text.slice(0, 60)),
      });
      const n = r.questions[0];
      if (!n) throw new Error("The AI gave no usable question. Try again, or edit it by hand.");
      setQ(q.id, { text: n.text, coId: n.coId, bloomLevel: n.bloomLevel, verb: n.verb, answer: n.answer, ...(n.topicId ? { topicId: n.topicId } : {}) });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not replace it.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5" data-testid="qp-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs text-muted">
          Name of this paper
          <input className={`${inputCls} mt-1 block w-72`} value={paper.name} onChange={(e) => onChange({ ...paper, name: e.target.value })} />
        </label>
        <button type="button" className={secondaryBtn} onClick={onClose}>Back to papers</button>
      </div>

      <section aria-label="Checks" className="rounded-xl border border-line p-3 text-sm">
        <p className="font-semibold">{blockers.length ? "This paper cannot be exported yet" : issues.length ? "Ready to export; some things to look at" : "All checks pass"}</p>
        <ul className="mt-1 space-y-0.5 text-xs">
          {issues.filter((i) => !i.questionId).map((i, k) => <li key={k} className={i.level === "block" ? "text-red-700" : "text-amber-800"}>{i.rule}: {i.text}</li>)}
          {issues.filter((i) => i.questionId).map((i, k) => <li key={`q${k}`} className={i.level === "block" ? "text-red-700" : "text-amber-800"}>{i.rule}: {i.text}</li>)}
        </ul>
      </section>

      <section aria-label="Blueprint" className="overflow-x-auto">
        <h3 className="mb-1 text-sm font-bold">Blueprint: marks to attempt, by CO and band</h3>
        <table className="min-w-[28rem] text-sm" data-testid="qp-blueprint">
          <thead><tr><th className={thCls}>CO</th><th className={thCls}>LOCQ</th><th className={thCls}>IOCQ</th><th className={thCls}>HOCQ</th><th className={thCls}>Total</th><th className={thCls}>Share</th></tr></thead>
          <tbody>
            {bp.rows.map((r) => (
              <tr key={r.co.id} className="border-t border-line"><td className={tdCls}>{r.co.code}</td><td className={tdCls}>{r.LOCQ}</td><td className={tdCls}>{r.IOCQ}</td><td className={tdCls}>{r.HOCQ}</td><td className={tdCls}>{r.total}</td><td className={tdCls}>{r.pct}%</td></tr>
            ))}
            <tr className="border-t border-line font-semibold"><td className={tdCls}>All</td><td className={tdCls}>{bp.bands.LOCQ}</td><td className={tdCls}>{bp.bands.IOCQ}</td><td className={tdCls}>{bp.bands.HOCQ}</td><td className={tdCls}>{bp.total}</td><td className={tdCls} /></tr>
            <tr className="text-xs text-muted"><td className={tdCls}>Share</td><td className={tdCls}>{bp.share.LOCQ}%</td><td className={tdCls}>{bp.share.IOCQ}%</td><td className={tdCls}>{bp.share.HOCQ}%</td><td className={tdCls} /><td className={tdCls} /></tr>
          </tbody>
        </table>
      </section>

      <section aria-label="Export" className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3">
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={tags} onChange={(e) => setTags(e.target.checked)} />
          Print CO and Bloom&apos;s level beside each question
        </label>
        <button type="button" className={primaryBtn} disabled={blockers.length > 0} onClick={async () => saveBlob(`${base}.docx`, await paperDocx(paper, course, cos, { tags }))}>Word file</button>
        <button type="button" className={primaryBtn} disabled={blockers.length > 0} onClick={() => printReport("qp-print", { header: false, watermark: false, title: paper.name })}>PDF (print)</button>
        <button type="button" className={secondaryBtn} disabled={blockers.length > 0} onClick={async () => saveBlob(`${base} answer key.docx`, await keyDocx(paper, course, cos))}>Answer key and blueprint (Word)</button>
      </section>

      <section aria-label="Use as a test" className="rounded-xl border border-line p-3 text-sm" data-testid="qp-as-test">
        {paper.testId && state.tests.some((t) => t.id === paper.testId) ? (
          <p>This paper is a tagged test under <b>Tests</b>. Enter the marks there; attainment follows.</p>
        ) : (
          <>
            <p className="text-xs text-muted">Make this paper a tagged test, so marks entry and attainment follow. Where students choose which questions to answer, the test has one place for each answer they give.</p>
            <button type="button" className={`${secondaryBtn} mt-2`} disabled={blockers.length > 0 || paper.questions.length === 0} onClick={() => onMakeTest(paper)}>Use as a tagged test</button>
          </>
        )}
      </section>

      <section aria-label="Questions" className="space-y-4">
        {paper.template.groups.map((g) => {
          const qs = nums.filter((x) => x.group.id === g.id);
          return (
            <div key={g.id} className="space-y-2">
              <h3 className="text-sm font-bold">
                {g.title}{g.basis === "module" && g.moduleName ? `: ${g.moduleName}` : ""} <span className="font-normal text-muted">{g.instruction}</span>
              </h3>
              {qs.map(({ q, no }) => {
                const open = editing === q.id;
                const co = cos.find((c) => c.id === q.coId);
                return (
                  <article key={q.id} className="rounded-xl border border-line p-3 text-sm" data-testid="qp-question">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p><b>{no}.</b> <MathText text={q.text} className="whitespace-pre-line" /></p>
                      <p className="shrink-0 text-xs text-muted">{tagText(code.get(q.coId), q.bloomLevel)} {deriveBand(q.bloomLevel)} [{q.marks}]</p>
                    </div>
                    {issueOf(q.id).map((i, k) => <p key={k} className={`text-xs ${i.level === "block" ? "text-red-700" : "text-amber-800"}`}>{i.rule}: {i.text}</p>)}
                    <div className="mt-2 flex flex-wrap gap-1">
                      <button type="button" className={quietBtn} onClick={() => setEditing(open ? null : q.id)}>{open ? "Done" : "Edit"}</button>
                      <button type="button" className={quietBtn} disabled={busy === q.id} onClick={() => void replace(q)}>{busy === q.id ? "Replacing…" : "Replace with AI"}</button>
                      <button type="button" className={quietBtn} onClick={() => onChange({ ...paper, questions: paper.questions.filter((x) => x.id !== q.id) })}>Remove</button>
                    </div>
                    {open && (
                      <div className="mt-2 space-y-2 border-t border-line pt-2">
                        <label className="block text-xs text-muted">Question<textarea className={`${inputCls} mt-1 w-full`} rows={3} value={q.text} onChange={(e) => setQ(q.id, { text: e.target.value })} /></label>
                        <div className="flex flex-wrap gap-3">
                          <label className="text-xs text-muted">CO
                            <select className={`${smallInputCls} mt-1 block`} value={q.coId} onChange={(e) => setQ(q.id, { coId: e.target.value })}>
                              <option value="">Choose</option>
                              {cos.map((c) => <option key={c.id} value={c.id}>{c.code} (up to BL{c.bloomLevel})</option>)}
                            </select>
                          </label>
                          <label className="text-xs text-muted">Bloom&apos;s level
                            <select className={`${smallInputCls} mt-1 block`} value={q.bloomLevel} onChange={(e) => setQ(q.id, { bloomLevel: Number(e.target.value) as BloomLevel })}>
                              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>BL{n}{co && n > co.bloomLevel ? " (above the CO)" : ""}</option>)}
                            </select>
                          </label>
                          <label className="text-xs text-muted">Verb
                            <select className={`${smallInputCls} mt-1 block`} value={q.verb} onChange={(e) => setQ(q.id, { verb: e.target.value })}>
                              {[...new Set([q.verb, ...DEFAULT_VERB_BANK[q.bloomLevel]])].map((v) => <option key={v}>{v}</option>)}
                            </select>
                          </label>
                          <label className="text-xs text-muted">Marks
                            <input className={`${smallInputCls} mt-1 block w-16`} inputMode="decimal" value={q.marks} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 0) setQ(q.id, { marks: n }); }} />
                          </label>
                        </div>
                        <label className="block text-xs text-muted">Answer key and marking scheme<textarea className={`${inputCls} mt-1 w-full`} rows={4} value={q.answer} onChange={(e) => setQ(q.id, { answer: e.target.value })} /></label>
                      </div>
                    )}
                  </article>
                );
              })}
              <button type="button" className={secondaryBtn} onClick={() => onChange({ ...paper, questions: [...paper.questions, { id: `qq-${Math.random().toString(36).slice(2, 10)}`, groupId: g.id, text: "", marks: g.marksEach, coId: cos[0]?.id ?? "", bloomLevel: 2, verb: "explain", answer: "" }] })}>Add a question to {g.title}</button>
            </div>
          );
        })}
      </section>
      {msg && <p role="alert" className="text-sm text-red-700">{msg}</p>}

      {/* What the PDF prints: the paper in the institution's format. */}
      <div id="qp-print" data-report-title={paper.name} className="sr-only" aria-hidden="true">
        <div style={{ textAlign: "center" }}>
          {headerFor(paper.template, course).map((l, i) => <p key={i} style={{ fontWeight: 700, fontSize: i === 0 ? "1.25rem" : "1.05rem" }}>{l}</p>)}
        </div>
        <p style={{ display: "flex", justifyContent: "space-between", marginTop: 8 }}><span>Time: {paper.template.durationText}</span><span>Full marks: {paper.template.fullMarks}</span></p>
        {paper.template.instructions.length > 0 && <div><p style={{ fontWeight: 700 }}>Instructions</p><ol>{paper.template.instructions.map((x, i) => <li key={i}><em>{x}</em></li>)}</ol></div>}
        {paper.template.groups.map((g) => (
          <div key={g.id} style={{ marginTop: 12 }}>
            <p style={{ textAlign: "center", fontWeight: 700 }}>{g.basis === "module" && g.moduleName ? `${g.title}: ${g.moduleName}` : g.title}</p>
            {g.instruction && <p style={{ textAlign: "center", fontStyle: "italic" }}>{g.instruction}</p>}
            {nums.filter((x) => x.group.id === g.id).map(({ q, no }) => (
              <p key={q.id} style={{ display: "flex", justifyContent: "space-between", gap: 12, margin: "6px 0" }}>
                <span style={{ whiteSpace: "pre-line" }}>{no}. <MathText text={q.text} />{tags ? <small style={{ fontStyle: "italic" }}>  {tagText(code.get(q.coId), q.bloomLevel)}</small> : null}</span>
                <span>[{q.marks}]</span>
              </p>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
