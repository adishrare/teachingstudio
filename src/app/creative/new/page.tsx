"use client";

/** Share an idea (students), or edit one the student leads. */
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CreativeShell, field, primary } from "@/components/creative/CreativeShell";
import { NeedsEditor } from "@/components/creative/NeedsEditor";
import { FIELDS, SPONSORS, loadProject, loadTeachers, problemWith, saveNeeds, saveProject, type Need, type Sponsor, type TeacherOption, type Who } from "@/lib/creative-design";

function Form({ who }: { who: Who }) {
  const router = useRouter();
  const id = useSearchParams().get("id") ?? "";
  const [ready, setReady] = useState(!id);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [fld, setFld] = useState("");
  const [dept, setDept] = useState(who.department);
  const [sponsor, setSponsor] = useState<Sponsor>("self");
  const [sponsorName, setSponsorName] = useState("");
  const [visibility, setVisibility] = useState<"private" | "institute">("institute");
  const [months, setMonths] = useState("");
  const [needs, setNeeds] = useState<Need[]>([]);
  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [find, setFind] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void (async () => {
      setTeachers(await loadTeachers());
      if (!id) return;
      const v = await loadProject(id);
      if (!v || !v.project.owner) { setMsg("Only the person who started this project can edit it."); setReady(true); return; }
      const p = v.project;
      setTitle(p.title); setSummary(p.summary); setDescription(p.description); setFld(p.field); setDept(p.department); setSponsor(p.sponsorType); setSponsorName(p.sponsorName);
      setVisibility(p.visibility); setMonths(p.months ? String(p.months) : ""); setNeeds(v.needs); setPicked(v.supervisors.map((s) => s.userId));
      setReady(true);
    })();
  }, [id]);
  const byDept = useMemo(() => {
    const n = find.trim().toLowerCase();
    const groups = new Map<string, TeacherOption[]>();
    // The teachers who teach this student come first, in a group of their own; everyone else follows by department.
    for (const t of teachers) {
      if (n && !`${t.name} ${t.department}`.toLowerCase().includes(n) && !picked.includes(t.id)) continue;
      const k = t.teachesMe ? "Your teachers: they teach you this semester" : t.department || "Department not set";
      groups.set(k, [...(groups.get(k) ?? []), t]);
    }
    return [...groups.entries()];
  }, [teachers, find, picked]);
  const toggle = (t: string) => setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const m = months.trim() === "" ? null : Number(months);
    const input = { id: id || undefined, title, summary, description, field: fld, department: dept, sponsorType: sponsor, sponsorName, visibility, months: m, teachers: picked };
    const bad = problemWith(input);
    if (bad) { setMsg(bad); return; }
    setBusy(true); setMsg("");
    try {
      const pid = await saveProject(input);
      await saveNeeds(pid, needs.filter((n) => n.item.trim()));
      router.push(`/creative/project/?id=${pid}${!id && who.role === "teacher" ? "&tab=members" : ""}`);
    } catch (err) { setMsg(err instanceof Error ? err.message : String(err)); setBusy(false); }
  }
  const teacher = who.role === "teacher";
  if (!ready) return <p className="text-sm text-muted">Loading…</p>;
  const sec = "space-y-3 rounded-2xl border border-line bg-white p-5 dark:bg-dark-card";
  return (
    <form onSubmit={submit} className="space-y-5" data-testid="creative-form">
      <h1 className="text-3xl font-black">{id ? "Edit the project" : teacher ? "Create a design project" : "Share an idea"}</h1>
      <section className={sec}>
        <h2 className="text-lg font-black">{teacher ? "The project" : "The idea"}</h2>
        <label className="block text-sm font-bold">Project title<input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className={`${field} mt-1 font-normal`} data-testid="cd-title" placeholder="Solar panel that follows the sun" /></label>
        <label className="block text-sm font-bold">In one or two lines<input value={summary} maxLength={400} onChange={(e) => setSummary(e.target.value)} className={`${field} mt-1 font-normal`} data-testid="cd-summary" /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-bold">Field of engineering
            <select value={fld} onChange={(e) => setFld(e.target.value)} className={`${field} mt-1 font-normal`}><option value="">Choose a field</option>{FIELDS.map((f) => <option key={f}>{f}</option>)}</select>
          </label>
          <label className="block text-sm font-bold">{teacher ? "Department" : "Your department"}<input value={dept} maxLength={60} onChange={(e) => setDept(e.target.value)} className={`${field} mt-1 font-normal`} placeholder="ECE" /></label>
        </div>
        <label className="block text-sm font-bold">Details: what you want to build and why<textarea value={description} maxLength={3000} rows={5} onChange={(e) => setDescription(e.target.value)} className={`${field} mt-1 font-normal`} /></label>
        <label className="block max-w-xs text-sm font-bold">Time needed, in months (optional)<input type="number" min={1} max={36} value={months} onChange={(e) => setMonths(e.target.value)} className={`${field} mt-1 font-normal`} /></label>
      </section>
      <section className={sec}>
        <h2 className="text-lg font-black">Parts, equipment and instruments</h2>
        <p className="text-sm text-muted">List what the project needs. The group and its supervisors can change this list later.</p>
        <NeedsEditor needs={needs} onChange={setNeeds} />
      </section>
      <section className={sec}>
        <h2 className="text-lg font-black">Who pays for it</h2>
        <div role="radiogroup" aria-label="Sponsor" className="grid gap-2 sm:grid-cols-3">
          {SPONSORS.map((s) => (
            <label key={s.id} className={`cursor-pointer rounded-xl border p-3 text-sm ${sponsor === s.id ? "border-slate bg-mist" : "border-line"}`}>
              <input type="radio" name="sponsor" value={s.id} checked={sponsor === s.id} onChange={() => setSponsor(s.id)} className="mr-2" data-testid={`cd-sponsor-${s.id}`} />
              <b>{s.label}</b><span className="mt-1 block text-xs text-muted">{s.hint}</span>
            </label>
          ))}
        </div>
        {sponsor !== "self" && (
          <label className="block text-sm font-bold">{sponsor === "industry" ? "Company name" : "Which department or cell (optional)"}
            <input value={sponsorName} maxLength={120} onChange={(e) => setSponsorName(e.target.value)} className={`${field} mt-1 font-normal`} data-testid="cd-sponsor-name" /></label>
        )}
      </section>
      <section className={sec}>
        <h2 className="text-lg font-black">Supervisors</h2>
        <p className="text-sm text-muted">{teacher ? "You are a supervisor of this project automatically. Tag other teachers, from any department, to supervise it with you." : "Every teacher you tag becomes a supervisor of this project and sees it under Creative Design on their side. You can choose teachers from any department."}</p>
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a teacher or a department" aria-label="Find a teacher" className={field} />
        <div className="max-h-64 space-y-3 overflow-auto rounded-xl border border-line p-3" data-testid="cd-teachers">
          {byDept.length === 0 && <p className="text-sm text-muted">No teacher matches.</p>}
          {byDept.map(([d, list]) => (
            <fieldset key={d}><legend className="text-xs font-black text-muted">{d}</legend>
              <div className="mt-1 grid gap-1 sm:grid-cols-2">
                {list.map((t) => (<label key={t.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={picked.includes(t.id)} onChange={() => toggle(t.id)} /> {t.name}</label>))}
              </div>
            </fieldset>
          ))}
        </div>
        <p className="text-xs text-muted">{picked.length} {picked.length === 1 ? "teacher" : "teachers"} tagged (up to 8).</p>
      </section>
      <section className={sec}>
        <h2 className="text-lg font-black">Who can see it</h2>
        <label className="flex items-start gap-2 text-sm"><input type="radio" name="vis" checked={visibility === "institute"} onChange={() => setVisibility("institute")} className="mt-1" />
          <span><b>Open to the institute.</b> Students from any department can read it and ask to join; teachers can offer to supervise.</span></label>
        <label className="flex items-start gap-2 text-sm"><input type="radio" name="vis" checked={visibility === "private"} onChange={() => setVisibility("private")} className="mt-1" />
          <span><b>Only the group and the supervisors.</b> You can open it up later.</span></label>
      </section>
      {msg && <p role="alert" className="rounded-xl bg-red-50 px-4 py-2 text-sm font-semibold text-red-800">{msg}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className={primary} data-testid="cd-save">{busy ? "Saving…" : id ? "Save changes" : teacher ? "Create project and add students" : "Share this idea"}</button>
        <Link href={id ? `/creative/project/?id=${id}` : "/creative/"} className="inline-flex min-h-9 items-center rounded-lg border border-line px-3 py-1.5 text-sm font-semibold">Cancel</Link>
      </div>
    </form>
  );
}

export default function NewCreativePage() {
  return <CreativeShell title="Share an idea" back="/creative/">{({ who }) => (who ? <Suspense fallback={null}><Form who={who} /></Suspense> : null)}</CreativeShell>;
}
