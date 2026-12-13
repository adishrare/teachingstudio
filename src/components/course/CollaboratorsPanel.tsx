"use client";

/**
 * Collaborations (3.21): the teacher invites guests from another department, another institution or industry to
 * work with the same class. A guest sees class-level figures only and can add study material, Mastery checks,
 * messages and awards. Everything a guest adds waits for the teacher.
 */
import { useCallback, useEffect, useState } from "react";
import { Award, Mail, Pencil, Trash2, UserPlus } from "lucide-react";
import type { Course } from "@/lib/store";
import { getSupabaseClient } from "@/lib/supabase";
import {
  AGREEMENT_HINT, CONTRIBUTION_LABEL, DETAIL_FIELDS, PARTNER_LABEL,
  listAwards, listCollaborators, removeAward, removeCollaborator, saveCollaborator,
  type AwardRow, type Collaborator, type CollaboratorInput, type Contribution, type PartnerType,
} from "@/lib/collab";

const input = "w-full rounded-xl border border-line bg-white px-3 py-2 text-sm dark:bg-dark-bg";
const label = "block text-xs font-bold";
const btn = "rounded-lg bg-slate px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const quiet = "rounded-lg border border-line px-3 py-1.5 text-sm font-semibold hover:bg-mist";

const blank = (): CollaboratorInput => ({
  name: "", email: "", partnerType: "industry", organisation: "", designation: "", department: "", phone: "", city: "", country: "India", website: "",
  expertise: "", contributions: ["guest_lecturer"], details: {}, agreementRef: "", startsOn: "", endsOn: "", notes: "",
});

export function CollaboratorsPanel({ course }: { course: Course }) {
  const online = Boolean(getSupabaseClient());
  const [list, setList] = useState<Collaborator[] | null>(null);
  const [awards, setAwards] = useState<AwardRow[]>([]);
  const [form, setForm] = useState<{ id?: string; v: CollaboratorInput } | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([listCollaborators(course.id), listAwards(course.id)]);
      setList(l);
      setAwards(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setList((x) => x ?? []);
    }
  }, [course.id]);
  useEffect(() => {
    if (online) void load();
    else setList([]);
  }, [online, load]);

  function edit(c: Collaborator) {
    const { id, status, registered, materials, checks, awards: _a, ...rest } = c;
    void status; void registered; void materials; void checks; void _a;
    setForm({ id, v: { ...blank(), ...rest, startsOn: rest.startsOn ?? "", endsOn: rest.endsOn ?? "", details: rest.details ?? {} } });
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold">Collaborations</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Invite someone from another department, another institution or industry to teach or guide this class with you. They sign in with the email you enter, see class-level figures only (never a student&apos;s own marks), and cannot change anything of yours.
          They can add study material and Mastery checks, which stay hidden until you share or release them, send messages in the forum, and give students awards that show on the leaderboard.
        </p>
      </div>
      {!online && <p className="rounded-lg bg-mist p-3 text-sm text-muted">Collaborations work when Wingfold Edu is connected to its database.</p>}
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {note && <p role="status" className="rounded-lg bg-sage-tint p-3 text-sm font-medium text-deep-sage">{note}</p>}

      {form ? (
        <CollabForm
          course={course}
          start={form}
          onCancel={() => setForm(null)}
          onSaved={async (status, email) => {
            setForm(null);
            setError("");
            setNote(status === "invited" ? `Saved. Ask ${email} to open the Guest collaborator sign-in link on the Wingfold Edu login page and sign in with that email.` : "Saved.");
            await load();
          }}
        />
      ) : (
        online && (
          <button type="button" className={`${btn} inline-flex items-center gap-2`} onClick={() => { setNote(""); setForm({ v: blank() }); }}>
            <UserPlus className="h-4 w-4" aria-hidden /> Add a collaborator
          </button>
        )
      )}

      {online && list === null && <p className="text-sm text-muted">Loading…</p>}
      {list && list.length === 0 && !form && <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">No collaborators for this course yet.</p>}
      <ul className="space-y-3">
        {(list ?? []).map((c) => (
          <li key={c.id} className="rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
            <div className="flex flex-wrap items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{c.name}{c.designation ? `, ${c.designation}` : ""}</p>
                <p className="text-sm">{[c.organisation, c.department, c.city, c.country].filter(Boolean).join(" · ")}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted">
                  <span className="inline-flex items-center gap-1"><Mail className="h-3 w-3" aria-hidden /> {c.email}</span>
                  <span>{PARTNER_LABEL[c.partnerType]}</span>
                  <span className={c.registered ? "font-semibold text-deep-sage" : "font-semibold text-clay"}>{c.registered ? "Signed in" : "Invited, not signed in yet"}</span>
                </p>
                {c.contributions.length > 0 && <p className="mt-1 text-xs text-muted">{c.contributions.map((x) => CONTRIBUTION_LABEL[x] ?? x).join(", ")}</p>}
                {c.expertise && <p className="mt-1 text-xs">{c.expertise}</p>}
                <p className="mt-1 text-xs text-muted">
                  {c.startsOn || c.endsOn ? `${c.startsOn ?? "…"} to ${c.endsOn ?? "…"} · ` : ""}
                  {c.materials} materials · {c.checks} Mastery checks · {c.awards} awards
                  {c.agreementRef ? ` · Ref ${c.agreementRef}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <button type="button" className={quiet} aria-label={`Edit ${c.name}`} onClick={() => { setNote(""); edit(c); }}><Pencil className="h-4 w-4" /></button>
                <button
                  type="button"
                  className={quiet}
                  aria-label={`Remove ${c.name}`}
                  onClick={async () => {
                    if (!window.confirm(`Remove ${c.name}? Their access ends and their contact details are deleted. What they added stays, still marked with their name.`)) return;
                    try { await removeCollaborator(c.id); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
                    await load();
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {awards.length > 0 && (
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-base font-bold"><Award className="h-4 w-4" aria-hidden /> Awards given by collaborators</h3>
          <ul className="space-y-2">
            {awards.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white p-3 text-sm dark:bg-dark-card">
                <div className="min-w-0 flex-1"><strong>{a.title}</strong> to {a.student} ({a.rollNo}) by {a.by}{a.org ? `, ${a.org}` : ""}{a.note ? <span className="block text-xs text-muted">{a.note}</span> : null}</div>
                <button type="button" className={quiet} onClick={async () => { if (window.confirm("Remove this award from the leaderboard?")) { await removeAward(a.id).catch(() => undefined); await load(); } }}>Remove</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted">
        A collaborator&apos;s contact details are personal data. They are used only for this collaboration, never sent to AI, and deleted when you remove the collaborator.
      </p>
    </div>
  );
}

function CollabForm({ course, start, onCancel, onSaved }: { course: Course; start: { id?: string; v: CollaboratorInput }; onCancel: () => void; onSaved: (status: string, email: string) => void | Promise<void> }) {
  const [v, setV] = useState<CollaboratorInput>(start.v);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof CollaboratorInput>(k: K, x: CollaboratorInput[K]) => setV((p) => ({ ...p, [k]: x }));
  const extras = DETAIL_FIELDS[v.partnerType];
  const org = v.partnerType === "department" ? "Department of this institute" : v.partnerType === "industry" ? "Company" : v.partnerType === "institution" ? "Institution" : "Organisation";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const keep = new Set(extras.map((f) => f.key));
      const details = Object.fromEntries(Object.entries(v.details).filter(([k, x]) => keep.has(k) && x.trim()));
      const r = await saveCollaborator(course.id, { ...v, details }, start.id);
      await onSaved(r.status, v.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }
  const toggle = (c: Contribution) => set("contributions", v.contributions.includes(c) ? v.contributions.filter((x) => x !== c) : [...v.contributions, c]);

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-line bg-white p-5 dark:bg-dark-card">
      <h3 className="text-base font-bold">{start.id ? "Edit collaborator" : "Add a collaborator"} · {course.code}</h3>
      <fieldset className="space-y-1">
        <legend className={label}>Who is this?</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {(Object.keys(PARTNER_LABEL) as PartnerType[]).map((t) => (
            <label key={t} className="inline-flex items-center gap-2"><input type="radio" name="ptype" checked={v.partnerType === t} onChange={() => set("partnerType", t)} /> {PARTNER_LABEL[t]}</label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Full name<input required value={v.name} onChange={(e) => set("name", e.target.value)} className={`${input} mt-1 font-normal`} /></label>
        <label className={label}>Email they will sign in with<input required type="email" value={v.email} onChange={(e) => set("email", e.target.value)} disabled={Boolean(start.id)} className={`${input} mt-1 font-normal`} /></label>
        <label className={label}>{org}<input value={v.organisation} onChange={(e) => set("organisation", e.target.value)} className={`${input} mt-1 font-normal`} /></label>
        <label className={label}>Designation<input value={v.designation} onChange={(e) => set("designation", e.target.value)} placeholder="For example Senior engineer, Professor" className={`${input} mt-1 font-normal`} /></label>
        {v.partnerType !== "industry" && <label className={label}>Department<input value={v.department} onChange={(e) => set("department", e.target.value)} className={`${input} mt-1 font-normal`} /></label>}
        <label className={label}>Phone<input type="tel" value={v.phone} onChange={(e) => set("phone", e.target.value)} className={`${input} mt-1 font-normal`} /></label>
        <label className={label}>City<input value={v.city} onChange={(e) => set("city", e.target.value)} className={`${input} mt-1 font-normal`} /></label>
        <label className={label}>Country<input value={v.country} onChange={(e) => set("country", e.target.value)} className={`${input} mt-1 font-normal`} /></label>
        <label className={`${label} sm:col-span-2`}>Website or profile<input type="url" value={v.website} onChange={(e) => set("website", e.target.value)} placeholder="https://" className={`${input} mt-1 font-normal`} /></label>
        {extras.map((f) => (
          <label key={f.key} className={label}>{f.label}<input value={v.details[f.key] ?? ""} onChange={(e) => set("details", { ...v.details, [f.key]: e.target.value })} placeholder={f.hint} className={`${input} mt-1 font-normal`} /></label>
        ))}
        <label className={`${label} sm:col-span-2`}>Area of expertise<input value={v.expertise} onChange={(e) => set("expertise", e.target.value)} placeholder="For example RF circuit design, power electronics" className={`${input} mt-1 font-normal`} /></label>
      </div>
      <fieldset>
        <legend className={label}>What will they do?</legend>
        <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {(Object.keys(CONTRIBUTION_LABEL) as Contribution[]).map((c) => (
            <label key={c} className="inline-flex items-center gap-2"><input type="checkbox" checked={v.contributions.includes(c)} onChange={() => toggle(c)} /> {CONTRIBUTION_LABEL[c]}</label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label}>Starts<input type="date" value={v.startsOn} onChange={(e) => set("startsOn", e.target.value)} className={`${input} mt-1 font-normal`} /></label>
        <label className={label}>Ends (access stops after this day)<input type="date" value={v.endsOn} onChange={(e) => set("endsOn", e.target.value)} className={`${input} mt-1 font-normal`} /></label>
        <label className={label}>Agreement reference<input value={v.agreementRef} onChange={(e) => set("agreementRef", e.target.value)} placeholder={AGREEMENT_HINT} className={`${input} mt-1 font-normal`} /></label>
      </div>
      <label className={label}>Notes for yourself (the collaborator never sees them)<textarea value={v.notes} onChange={(e) => set("notes", e.target.value)} rows={2} className={`${input} mt-1 font-normal`} /></label>
      {error && <p role="alert" className="text-sm text-rose">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={quiet} onClick={onCancel}>Cancel</button>
        <button type="submit" className={btn} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
