"use client";

/** Institute profile and programme structure (IA-1, IA-2, GA-23): name, logo, address, affiliating University, programmes, POs and PSOs. */
import { useCallback, useEffect, useState } from "react";
import { adminStructure, deleteProgramme, saveInstitute, saveProgramme, saveProgrammeOutcomes, type InstituteProfile, type Programme } from "@/lib/admin";
import { parseOutcomes } from "@/lib/programme-outcomes";
import { Empty, btn, card, input, quiet } from "./ui";

const LEVELS = ["UG", "PG", "Diploma", "Other"] as const;
const outcomesToText = (p: Programme) => p.outcomes.map((o) => `${o.code}: ${o.statement}`).join("\n");
function InstituteForm({ initial, onSaved }: { initial: InstituteProfile; onSaved: () => void }) {
  const [i, setI] = useState(initial);
  const [regs, setRegs] = useState(initial.regulation_codes.join(", "));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setI(initial); setRegs(initial.regulation_codes.join(", ")); }, [initial]);
  const set = <K extends keyof InstituteProfile>(k: K, v: InstituteProfile[K]) => setI((x) => ({ ...x, [k]: v }));
  function pickLogo(f: File | undefined) {
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type) || f.size > 150_000) return setMsg({ ok: false, text: "The logo must be a PNG or JPEG under 150 KB." });
    const r = new FileReader();
    r.onload = () => set("logo_data", String(r.result));
    r.readAsDataURL(f);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveInstitute({ ...i, regulation_codes: regs.split(",").map((x) => x.trim()).filter(Boolean) });
      setMsg({ ok: true, text: "Saved. Exports and course files now use these details." });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }
  const row = "block text-sm font-semibold";
  return (
    <form onSubmit={save} className={`${card} max-w-3xl space-y-4`} data-testid="institute-form">
      <h3 className="text-base font-bold">Institute</h3>
      <label className={row}>Name<input value={i.name} onChange={(e) => set("name", e.target.value)} className={`${input} mt-1 w-full`} /></label>
      <label className={row}>Short name<input value={i.short_name} onChange={(e) => set("short_name", e.target.value)} className={`${input} mt-1 w-40`} /></label>
      <label className={row}>Address<textarea value={i.address} rows={2} onChange={(e) => set("address", e.target.value)} className={`${input} mt-1 w-full`} /></label>
      <div className="flex items-center gap-4">
        {i.logo_data && /* eslint-disable-next-line @next/next/no-img-element */ <img src={i.logo_data} alt="Institute logo" className="h-14 w-14 object-contain" />}
        <label className={row}>Logo (PNG or JPEG, under 150 KB)<input type="file" accept="image/png,image/jpeg" onChange={(e) => pickLogo(e.target.files?.[0])} className="mt-1 block text-sm" /></label>
        {i.logo_data && <button type="button" className={quiet} onClick={() => set("logo_data", null)}>Remove logo</button>}
      </div>
      <h3 className="pt-2 text-base font-bold">Affiliating University</h3>
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={i.autonomous} onChange={(e) => set("autonomous", e.target.checked)} /> We are autonomous: the institute is its own curriculum authority</label>
      <label className={row}>University name<input value={i.university_name} onChange={(e) => set("university_name", e.target.value)} className={`${input} mt-1 w-full`} /></label>
      <label className={row}>Short name<input value={i.university_short} onChange={(e) => set("university_short", e.target.value)} className={`${input} mt-1 w-40`} /></label>
      <label className={row}>Address<textarea value={i.university_address} rows={2} onChange={(e) => set("university_address", e.target.value)} className={`${input} mt-1 w-full`} /></label>
      <label className={row}>Curriculum regulation codes (separate with commas)<input value={regs} onChange={(e) => setRegs(e.target.value)} className={`${input} mt-1 w-full`} placeholder="R20, R22" /></label>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
      <button type="submit" className={btn}>Save institute</button>
    </form>
  );
}

function ProgrammeCard({ p, departments, onChanged }: { p: Programme | null; departments: string[]; onChanged: () => void }) {
  const [f, setF] = useState({ department: p?.department ?? departments[0] ?? "", name: p?.name ?? "", code: p?.code ?? "", level: p?.level ?? "UG", regulation: p?.regulation ?? "" });
  const [text, setText] = useState(p ? outcomesToText(p) : "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      const list = parseOutcomes(text);
      const id = await saveProgramme({ id: p?.id, ...f });
      await saveProgrammeOutcomes(id, list);
      setMsg({ ok: true, text: "Saved." });
      if (!p) { setF({ ...f, name: "", code: "" }); setText(""); }
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }
  return (
    <form onSubmit={save} className={`${card} space-y-3`} data-testid={p ? `programme-${p.code}` : "programme-new"}>
      <h4 className="text-sm font-black">{p ? `${p.code}: ${p.name}` : "Add a programme"}</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm font-semibold">Department
          <input list="dept-list" value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} className={`${input} mt-1 w-full`} />
        </label>
        <label className="text-sm font-semibold">Programme name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={`${input} mt-1 w-full`} /></label>
        <label className="text-sm font-semibold">Code<input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} className={`${input} mt-1 w-full`} /></label>
        <label className="text-sm font-semibold">Level
          <select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value as Programme["level"] })} className={`${input} mt-1 w-full`}>{LEVELS.map((l) => <option key={l}>{l}</option>)}</select>
        </label>
        <label className="text-sm font-semibold">Regulation<input value={f.regulation} onChange={(e) => setF({ ...f, regulation: e.target.value })} className={`${input} mt-1 w-full`} placeholder="R22" /></label>
      </div>
      <label className="block text-sm font-semibold">POs and PSOs, one per line, like PO1: Engineering knowledge
        <textarea value={text} rows={6} onChange={(e) => setText(e.target.value)} className={`${input} mt-1 w-full font-normal`} />
      </label>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
      <div className="flex gap-2">
        <button type="submit" className={btn}>{p ? "Save programme" : "Add programme"}</button>
        {p && <button type="button" className={quiet} onClick={async () => { if (!window.confirm(`Remove ${p.name}? Its POs and PSOs go with it.`)) return; try { await deleteProgramme(p.id); onChanged(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } }}>Remove</button>}
      </div>
    </form>
  );
}

export function StructureSection({ departments }: { departments: string[] }) {
  const [data, setData] = useState<{ institute: InstituteProfile; programmes: Programme[] } | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await adminStructure(null)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return (
    <section className="space-y-6" data-testid="structure-section">
      <div>
        <h2 className="text-xl font-bold">Institute and structure</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">The institute&apos;s details, its affiliating University, and the programmes with their POs and PSOs. Every course of a programme uses the same outcomes.</p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {!data ? <p className="text-sm text-muted">Loading…</p> : (
        <>
          <InstituteForm initial={data.institute} onSaved={load} />
          <datalist id="dept-list">{departments.map((d) => <option key={d} value={d} />)}</datalist>
          <h3 className="text-base font-bold">Programmes</h3>
          {data.programmes.length === 0 && <Empty>No programmes yet. Add the first one below.</Empty>}
          <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
            {data.programmes.map((p) => <ProgrammeCard key={`${p.id}${p.outcomes.length}`} p={p} departments={departments} onChanged={load} />)}
            <ProgrammeCard p={null} departments={departments} onChanged={load} />
          </div>
        </>
      )}
    </section>
  );
}
