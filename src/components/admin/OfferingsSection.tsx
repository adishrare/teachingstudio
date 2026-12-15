"use client";

/** Academic setup (IA-4, DA-7): the department's course offerings, and the teachers' courses not yet linked to one. */
import { useCallback, useEffect, useState } from "react";
import { adminOfferings, adminStructure, deleteOffering, rolloverApply, rolloverPreview, rolloverUndo, saveOffering, type Offering, type Programme, type RolloverPreview, type UnlinkedCourse } from "@/lib/admin";
import { Empty, btn, card, input, quiet } from "./ui";

function Rollover({ dept, years, onDone }: { dept: string; years: string[]; onDone: () => void }) {
  const [from, setFrom] = useState(years[0] ?? "");
  const next = (y: string) => { const m = y.match(/^(\d{4})-(\d{4})$/); return m ? `${Number(m[1]) + 1}-${Number(m[2]) + 1}` : ""; };
  const [to, setTo] = useState(next(years[0] ?? ""));
  const [prev, setPrev] = useState<RolloverPreview | null>(null);
  const [batch, setBatch] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fail = (e: unknown) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
  return (
    <div className={`${card} max-w-4xl space-y-3`} data-testid="rollover">
      <h3 className="text-base font-bold">Roll over to a new year</h3>
      <p className="text-sm text-muted">Copies a year&apos;s offerings to the next, so you do not type them again. You see the list first, and can undo for 7 days (offerings a teacher has already used stay).</p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">From<select value={from} onChange={(e) => { setFrom(e.target.value); setTo(next(e.target.value)); setPrev(null); }} className={`${input} mt-1 block`}>{years.map((y) => <option key={y}>{y}</option>)}</select></label>
        <label className="text-sm font-semibold">To<input value={to} onChange={(e) => { setTo(e.target.value); setPrev(null); }} className={`${input} mt-1 block w-32`} /></label>
        <button type="button" className={quiet} onClick={async () => { setMsg(null); setBatch(null); try { setPrev(await rolloverPreview(dept, from, to)); } catch (e) { fail(e); } }}>Preview</button>
      </div>
      {prev && (
        <div className="space-y-2 text-sm">
          <p><b>{prev.create.length}</b> offerings will be added to {to}{prev.existing ? `; ${prev.existing} already exist there and are skipped` : ""}.</p>
          {prev.create.length > 0 && <p className="text-muted">{prev.create.slice(0, 12).map((c) => `${c.code}${c.section ? ` ${c.section}` : ""}`).join(", ")}{prev.create.length > 12 ? ", …" : ""}</p>}
          <button type="button" className={btn} disabled={prev.create.length === 0} onClick={async () => { try { const r = await rolloverApply(dept, from, to); setBatch(r.batch); setPrev(null); setMsg({ ok: true, text: `${r.created} offerings added to ${to}.` }); onDone(); } catch (e) { fail(e); } }}>Add them to {to}</button>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
      {batch && <button type="button" className={quiet} data-testid="rollover-undo" onClick={async () => { try { const r = await rolloverUndo(dept, batch); setBatch(null); setMsg({ ok: true, text: `Undone: ${r.removed} removed${r.kept ? `, ${r.kept} kept because a course uses them` : ""}.` }); onDone(); } catch (e) { fail(e); } }}>Undo this rollover</button>}
    </div>
  );
}

export function OfferingsSection({ dept, canEdit }: { dept: string; canEdit: boolean }) {
  const [data, setData] = useState<{ offerings: Offering[]; unlinked: UnlinkedCourse[] } | null>(null);
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [error, setError] = useState("");
  const thisYear = new Date().getMonth() >= 5 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const [f, setF] = useState({ academicYear: `${thisYear}-${thisYear + 1}`, semester: 1, code: "", name: "", section: "", programmeId: "" });

  const load = useCallback(async () => {
    try {
      setData(await adminOfferings(dept));
      setProgrammes((await adminStructure(dept)).programmes);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [dept]);
  useEffect(() => { void load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await saveOffering(dept, { ...f, programmeId: f.programmeId || null });
      setF({ ...f, code: "", name: "" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  return (
    <section className="space-y-6" data-testid="offerings-section">
      <div>
        <h2 className="text-xl font-bold">Academic setup</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">The courses {dept} offers each year. Teachers pick one of these when they create a course, so every course is counted in the right programme and semester.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {canEdit && (
        <form onSubmit={add} className={`${card} grid max-w-4xl gap-3 sm:grid-cols-3`} data-testid="offering-form">
          <label className="text-sm font-semibold">Academic year<input value={f.academicYear} onChange={(e) => setF({ ...f, academicYear: e.target.value })} className={`${input} mt-1 w-full`} placeholder="2026-2027" /></label>
          <label className="text-sm font-semibold">Semester (1 to 12)<input type="number" min={1} max={12} value={f.semester} onChange={(e) => setF({ ...f, semester: Number(e.target.value) })} className={`${input} mt-1 w-full`} /></label>
          <label className="text-sm font-semibold">Section<input value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} className={`${input} mt-1 w-full`} placeholder="A" /></label>
          <label className="text-sm font-semibold">Course code<input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} className={`${input} mt-1 w-full`} /></label>
          <label className="text-sm font-semibold sm:col-span-2">Course name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={`${input} mt-1 w-full`} /></label>
          <label className="text-sm font-semibold sm:col-span-2">Programme
            <select value={f.programmeId} onChange={(e) => setF({ ...f, programmeId: e.target.value })} className={`${input} mt-1 w-full`}>
              <option value="">Not set</option>
              {programmes.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
            </select>
          </label>
          <div className="flex items-end"><button type="submit" className={btn}>Add offering</button></div>
        </form>
      )}
      {canEdit && data && data.offerings.length > 0 && <Rollover dept={dept} years={[...new Set(data.offerings.map((o) => o.academicYear))].sort().reverse()} onDone={load} />}
      {data && data.offerings.length === 0 && <Empty>No offerings yet.</Empty>}
      {data && data.offerings.length > 0 && (
        <div className={`${card} overflow-x-auto p-0`}>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="px-4 py-2">Year</th><th>Sem</th><th>Code</th><th>Name</th><th>Section</th><th>Programme</th><th>Taken by</th><th /></tr></thead>
            <tbody>
              {data.offerings.map((o) => (
                <tr key={o.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2">{o.academicYear}</td><td>{o.semester}</td><td className="font-semibold">{o.code}</td><td>{o.name}</td><td>{o.section || "–"}</td><td>{o.programme ?? "–"}</td>
                  <td>{o.teachers.length ? o.teachers.join(", ") : <span className="text-clay">Nobody yet</span>}</td>
                  <td className="pr-3 text-right">{canEdit && <button type="button" className={quiet} onClick={async () => { if (!window.confirm(`Remove ${o.code} (${o.academicYear})? Courses linked to it stay, but become unlinked.`)) return; try { await deleteOffering(dept, o.id); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div data-testid="unlinked">
        <h3 className="text-base font-bold">Courses not linked to an offering</h3>
        {data && data.unlinked.length === 0 ? <p className="mt-1 text-sm text-muted">Every course is linked.</p> : (
          <ul className="mt-2 space-y-1 text-sm">
            {data?.unlinked.map((u) => <li key={u.id}><b>{u.code}</b> {u.name}{u.section ? `, section ${u.section}` : ""}, semester {u.semester}. <span className="text-muted">{u.teacher}</span></li>)}
          </ul>
        )}
      </div>
    </section>
  );
}
