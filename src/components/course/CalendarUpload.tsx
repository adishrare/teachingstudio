"use client";

/** Upload an academic calendar, see what was read and how, correct it, and publish it. Used by the administrator (institute scope) and by a teacher (their own). */
import { useState } from "react";
import { createCalendar, extractCalendar, type CalScope } from "@/lib/calendar-api";
import { readCalendarFile, type ReadRoute } from "@/lib/calendar-read";
import { CAL_KINDS, type CalEvent, type CalKind } from "@/lib/plan-calendar";

const ROUTE_WORDS: Record<ReadRoute | "by_hand", string> = {
  text: "the file's own text, structured by AI",
  ocr_ai: "OCR (reading the pictures of the pages), then AI",
  ai_vision: "AI looking at the page images (OCR could not read them well)",
  by_hand: "typed by hand",
};
const blank = (): CalEvent => ({ from: "", to: "", kind: "holiday", title: "", noTeaching: true });

export function CalendarUpload({ scope, onSaved }: { scope: CalScope; onSaved: () => void }) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [title, setTitle] = useState("");
  const [source, setSource] = useState("");
  const [route, setRoute] = useState<ReadRoute | "by_hand">("by_hand");
  const [why, setWhy] = useState("");
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<CalEvent[] | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setMsg(null); setRows(null); setBusy("Opening the file…");
    try {
      const read = await readCalendarFile(file, setBusy);
      setRoute(read.route); setWhy(read.why); setSource(file.name);
      setBusy(read.route === "ai_vision" ? "Asking the AI to read the pages…" : "Asking the AI to list the dates…");
      const out = await extractCalendar(scope, { text: read.text || undefined, images: read.images.length ? read.images : undefined });
      setTitle(out.title); setNotes(out.notes); setRows(out.events);
      setMsg({ ok: true, text: `Found ${out.events.length} dates. Check them against your document below: nothing is saved until you press Save.` });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "The file could not be read." });
    } finally { setBusy(""); }
  }
  const edit = (i: number, patch: Partial<CalEvent>) => setRows((r) => (r ? r.map((x, k) => (k === i ? { ...x, ...patch } : x)) : r));
  const problems = (rows ?? []).filter((r) => !r.from || !r.title.trim() || (r.to && r.to < r.from)).length;
  async function save() {
    if (!rows || !rows.length || problems) return;
    setBusy("Saving…");
    const r = await createCalendar(scope, title.trim() || "Academic calendar", source, route, rows.map((e) => ({ ...e, to: e.to || e.from })));
    setBusy("");
    if (!r.ok) { setMsg({ ok: false, text: r.error === "not_allowed" || r.error === "not_admin" || r.error === "two_step" ? "Only the institute administrator who has completed the two-step sign-in can publish the institute calendar." : "The calendar could not be saved." }); return; }
    setMsg({ ok: true, text: scope === "institute" ? "Published. Every teacher will be asked to review their lesson plans." : "Saved. It now applies to your own lesson plans." });
    setRows(null);
    onSaved();
  }
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label className="rounded-lg bg-slate px-3 py-2 text-xs font-bold text-white">
          {rows ? "Read another file" : "Upload a calendar (PDF, Word, text, or a photo)"}
          <input type="file" accept=".pdf,.docx,.txt,image/png,image/jpeg,image/webp" className="sr-only" disabled={Boolean(busy)} onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <button type="button" disabled={Boolean(busy)} onClick={() => { setRows([blank()]); setRoute("by_hand"); setWhy(""); setSource(""); setTitle("Academic calendar"); setMsg(null); }} className="rounded-lg border border-line px-3 py-2 text-xs font-bold">Type the dates by hand</button>
        {busy && <span role="status" className="text-xs font-bold text-slate">{busy}</span>}
      </div>
      {msg && <p role="status" className={`text-xs font-bold ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
      {rows && (
        <div className="space-y-2">
          {why && <p className="text-xs text-muted">Read by: <b>{ROUTE_WORDS[route]}</b>. {why}</p>}
          {notes && <p className="rounded-lg bg-butter-tint px-3 py-2 text-xs">The AI noted: {notes}</p>}
          <label className="block text-xs font-bold">Name of this calendar
            <input value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white px-2 py-1.5 text-sm font-normal dark:bg-dark-bg" />
          </label>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-left text-xs">
              <thead className="bg-mist text-muted"><tr><th className="px-2 py-2">From</th><th className="px-2 py-2">To</th><th className="px-2 py-2">What</th><th className="px-2 py-2">Title</th><th className="px-2 py-2">No teaching</th><th className="px-2 py-2"><span className="sr-only">Remove</span></th></tr></thead>
              <tbody className="divide-y divide-line">
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1"><input type="date" aria-label={`From, row ${i + 1}`} value={r.from} onChange={(e) => edit(i, { from: e.target.value, to: r.to && r.to >= e.target.value ? r.to : e.target.value })} className="rounded border border-line bg-white px-1 py-1 dark:bg-dark-bg" /></td>
                    <td className="px-2 py-1"><input type="date" aria-label={`To, row ${i + 1}`} value={r.to} min={r.from} onChange={(e) => edit(i, { to: e.target.value })} className="rounded border border-line bg-white px-1 py-1 dark:bg-dark-bg" /></td>
                    <td className="px-2 py-1"><select aria-label={`Kind, row ${i + 1}`} value={r.kind} onChange={(e) => { const k = e.target.value as CalKind; edit(i, { kind: k, noTeaching: CAL_KINDS.find((c) => c.id === k)!.noTeaching }); }} className="rounded border border-line bg-white px-1 py-1 dark:bg-dark-bg">{CAL_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></td>
                    <td className="px-2 py-1"><input aria-label={`Title, row ${i + 1}`} value={r.title} maxLength={160} onChange={(e) => edit(i, { title: e.target.value })} className="w-full min-w-40 rounded border border-line bg-white px-1 py-1 dark:bg-dark-bg" /></td>
                    <td className="px-2 py-1"><input type="checkbox" aria-label={`No teaching, row ${i + 1}`} checked={r.noTeaching} onChange={(e) => edit(i, { noTeaching: e.target.checked })} /></td>
                    <td className="px-2 py-1"><button type="button" aria-label={`Remove row ${i + 1}`} onClick={() => setRows(rows.filter((_, k) => k !== i))} className="font-bold text-rose">×</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setRows([...rows, blank()])} className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold">Add a row</button>
            <button type="button" disabled={Boolean(busy) || !rows.length || problems > 0} onClick={() => void save()} className="rounded-lg bg-slate px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{scope === "institute" ? "Save and publish to all teachers" : "Save for my courses"}</button>
            {problems > 0 && <span className="text-xs font-bold text-rose">{problems} row{problems === 1 ? "" : "s"} need a date and a title.</span>}
          </div>
          {scope === "institute" && <p className="text-xs text-muted">This replaces the institute calendar published before. Each teacher sees a note asking them to review their lesson plan; their own plans change only when they accept.</p>}
        </div>
      )}
    </div>
  );
}
