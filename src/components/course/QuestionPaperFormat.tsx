"use client";

/** The institution's paper format: read from an uploaded sample paper by AI, then checked and edited by the teacher. */
import { useState } from "react";
import { AssignmentAiError } from "@/lib/assignment-ai";
import { newGroup, QP_KINDS, templateIssues, templateTotal } from "@/lib/question-paper";
import { readTemplate } from "@/lib/question-paper-ai";
import type { QpGroup, QpKind, QpTemplate } from "@/lib/store";
import { extractSyllabusFile } from "@/lib/syllabus-parser";
import { inputCls, primaryBtn, quietBtn, secondaryBtn, smallInputCls } from "./ui";

const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);

/** Upload a sample paper (PDF or Word): AI reads the header, time, full marks, instructions and groups. */
export function FormatUpload({ courseId, onRead }: { courseId: string; onRead: (t: QpTemplate) => void }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  async function pick(file: File | undefined) {
    if (!file) return;
    setErr("");
    try {
      setBusy("Reading the file…");
      const r = await extractSyllabusFile(file, setBusy);
      if (r.needsOcr || r.text.trim().length < 80) throw new AssignmentAiError("text_too_short");
      setBusy("Reading the format with AI…");
      onRead(await readTemplate(courseId, r.text, file.name));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read that file.");
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="space-y-2">
      <label className="block text-sm font-semibold" htmlFor="qp-upload">
        Upload a sample question paper of your institution (PDF or Word)
      </label>
      <input id="qp-upload" type="file" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" disabled={!!busy} onChange={(e) => void pick(e.target.files?.[0])} className="block text-sm" />
      <p className="text-xs text-muted">The AI reads the header, time, full marks, instructions and how the groups are divided, not the questions. You check and correct what it read before saving. The text of the file is sent to the AI; do not upload a paper that is still confidential.</p>
      {busy && <p role="status" className="text-sm text-muted">{busy}</p>}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
    </div>
  );
}

export function FormatEditor({ template, modules, onSave, onCancel }: { template: QpTemplate; modules: string[]; onSave: (t: QpTemplate) => void; onCancel: () => void }) {
  const [t, setT] = useState(template);
  const issues = templateIssues(t);
  const setGroup = (id: string, patch: Partial<QpGroup>) =>
    setT({
      ...t,
      groups: t.groups.map((g) => {
        if (g.id !== id) return g;
        const n = { ...g, ...patch };
        n.attempt = Math.max(1, Math.min(n.attempt, n.count));
        return n;
      }),
    });
  const num = (v: string, d: number) => (Number.isFinite(Number(v)) && v.trim() !== "" ? Number(v) : d);
  return (
    <section aria-label="Paper format" className="space-y-3 rounded-xl border border-line p-4" data-testid="qp-format-editor">
      <h3 className="text-sm font-bold">Check the format</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted">
          Name of this format
          <input className={`${inputCls} mt-1 w-full`} value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-muted">
            Time allowed
            <input className={`${inputCls} mt-1 w-full`} value={t.durationText} onChange={(e) => setT({ ...t, durationText: e.target.value })} />
          </label>
          <label className="text-xs text-muted">
            Full marks
            <input className={`${inputCls} mt-1 w-full`} inputMode="decimal" value={t.fullMarks} onChange={(e) => setT({ ...t, fullMarks: num(e.target.value, 0) })} />
          </label>
        </div>
        <label className="text-xs text-muted">
          Header lines, one per line ({"{course}"}, {"{code}"} and {"{semester}"} are filled in)
          <textarea className={`${inputCls} mt-1 w-full`} rows={4} value={t.headerLines.join("\n")} onChange={(e) => setT({ ...t, headerLines: e.target.value.split("\n") })} onBlur={() => setT({ ...t, headerLines: lines(t.headerLines.join("\n")) })} />
        </label>
        <label className="text-xs text-muted">
          Instructions, one per line
          <textarea className={`${inputCls} mt-1 w-full`} rows={4} value={t.instructions.join("\n")} onChange={(e) => setT({ ...t, instructions: e.target.value.split("\n") })} onBlur={() => setT({ ...t, instructions: lines(t.instructions.join("\n")) })} />
        </label>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-left text-sm">
          <caption className="sr-only">Groups of the paper</caption>
          <thead>
            <tr className="text-xs text-muted">
              <th className="py-1 pr-2">Group</th>
              <th className="py-1 pr-2">Divided by</th>
              <th className="py-1 pr-2">Module</th>
              <th className="py-1 pr-2">Kind</th>
              <th className="py-1 pr-2">Set</th>
              <th className="py-1 pr-2">Attempt</th>
              <th className="py-1 pr-2">Marks each</th>
              <th className="py-1 pr-2">Printed instruction</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {t.groups.map((g) => (
              <tr key={g.id} className="border-t border-line align-top">
                <td className="py-1 pr-2"><input aria-label={`Title of ${g.title}`} className={`${smallInputCls} w-24`} value={g.title} onChange={(e) => setGroup(g.id, { title: e.target.value })} /></td>
                <td className="py-1 pr-2">
                  <select aria-label={`${g.title} divided by`} className={smallInputCls} value={g.basis} onChange={(e) => setGroup(g.id, { basis: e.target.value as QpGroup["basis"] })}>
                    <option value="type">Kind of question</option>
                    <option value="module">Syllabus module</option>
                    <option value="other">Something else</option>
                  </select>
                </td>
                <td className="py-1 pr-2">
                  {g.basis === "module" ? (
                    <select aria-label={`${g.title} module`} className={`${smallInputCls} max-w-40`} value={g.moduleName ?? ""} onChange={(e) => setGroup(g.id, { moduleName: e.target.value })}>
                      <option value="">In order</option>
                      {modules.map((m) => <option key={m}>{m}</option>)}
                    </select>
                  ) : <span className="text-muted">-</span>}
                </td>
                <td className="py-1 pr-2">
                  <select aria-label={`${g.title} kind`} className={smallInputCls} value={g.kind} onChange={(e) => setGroup(g.id, { kind: e.target.value as QpKind })}>
                    {(Object.keys(QP_KINDS) as QpKind[]).map((k) => <option key={k} value={k}>{QP_KINDS[k]}</option>)}
                  </select>
                </td>
                <td className="py-1 pr-2"><input aria-label={`${g.title} questions set`} className={`${smallInputCls} w-14`} inputMode="numeric" value={g.count} onChange={(e) => setGroup(g.id, { count: Math.max(1, Math.min(40, Math.round(num(e.target.value, 1)))) })} /></td>
                <td className="py-1 pr-2"><input aria-label={`${g.title} questions to attempt`} className={`${smallInputCls} w-14`} inputMode="numeric" value={g.attempt} onChange={(e) => setGroup(g.id, { attempt: Math.round(num(e.target.value, 1)) })} /></td>
                <td className="py-1 pr-2"><input aria-label={`${g.title} marks each`} className={`${smallInputCls} w-16`} inputMode="decimal" value={g.marksEach} onChange={(e) => setGroup(g.id, { marksEach: Math.max(0.5, Math.round(num(e.target.value, 1) * 2) / 2) })} /></td>
                <td className="py-1 pr-2"><input aria-label={`${g.title} instruction`} className={`${smallInputCls} w-56`} value={g.instruction} onChange={(e) => setGroup(g.id, { instruction: e.target.value })} /></td>
                <td className="py-1"><button type="button" className={quietBtn} onClick={() => setT({ ...t, groups: t.groups.filter((x) => x.id !== g.id) })}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className={secondaryBtn} onClick={() => setT({ ...t, groups: [...t.groups, newGroup({ title: `Group ${String.fromCharCode(65 + t.groups.length)}` })] })}>
        Add a group
      </button>
      <p className="text-xs text-muted">The groups add up to {templateTotal(t)} marks.</p>
      {issues.map((i) => <p key={i} className="text-xs text-amber-800">{i}</p>)}
      <div className="flex gap-2">
        <button type="button" className={primaryBtn} disabled={!t.name.trim() || t.groups.length === 0} onClick={() => onSave({ ...t, name: t.name.trim(), headerLines: lines(t.headerLines.join("\n")), instructions: lines(t.instructions.join("\n")) })}>
          Save this format
        </button>
        <button type="button" className={secondaryBtn} onClick={onCancel}>Cancel</button>
      </div>
    </section>
  );
}
