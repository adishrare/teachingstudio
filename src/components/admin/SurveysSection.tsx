"use client";

/** Surveys and curriculum feedback (GA-6 to GA-10). Nothing is mailed from here: the admin copies the link or list and marks it sent. */
import { useCallback, useEffect, useState } from "react";
import { adminStructure, type Programme } from "@/lib/admin";
import { DEFAULT_QUESTIONS, KIND_LABEL, addInvite, createSurvey, deleteFeedback, deleteSurvey, feedbackOf, invitesOf, markInvite, purgeContacts, relinkInvite, saveFeedback, setSurveyStatus, surveysOf, type Feedback, type Invite, type Survey, type SurveyKind } from "@/lib/surveys";
import { Empty, btn, card, input, quiet } from "./ui";

const fmt = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function InviteList({ s, canEdit, onChanged }: { s: Survey; canEdit: boolean; onChanged: () => void }) {
  const [rows, setRows] = useState<Invite[]>([]);
  const [f, setF] = useState({ name: "", org: "", email: "", consent: false });
  const [link, setLink] = useState<{ who: string; url: string } | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => { invitesOf(s.id).then(setRows).catch((e) => setMsg(e.message)); }, [s.id]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<void>) => { setMsg(""); try { await fn(); load(); onChanged(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } };
  const copy = async (url: string) => { try { await navigator.clipboard.writeText(url); setMsg("Link copied."); } catch { setMsg("Copy the link from the box."); } };
  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3">
      <p className="text-xs text-muted">Contact details are encrypted, kept only with the person&apos;s consent, and can be wiped once the survey is closed. The link works once. Nothing is emailed from here: copy the link into your own email, then mark it sent.</p>
      {canEdit && s.status !== "closed" && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await addInvite(s.id, f.name, f.org, f.email, f.consent); setLink({ who: f.name, url: r.link }); setF({ name: "", org: "", email: "", consent: false }); }); }}>
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Name" aria-label="Name" maxLength={120} className={`${input} w-40`} required />
          <input value={f.org} onChange={(e) => setF({ ...f, org: e.target.value })} placeholder="Organisation" aria-label="Organisation" maxLength={160} className={`${input} w-44`} />
          <input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="Email" aria-label="Email" type="email" className={`${input} w-52`} required />
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} /> They agreed to be contacted for this survey</label>
          <button className={btn}>Add and get link</button>
        </form>
      )}
      {link && <div className="rounded-lg bg-sand/50 p-3 text-sm" data-testid="new-link"><p className="font-semibold">Link for {link.who} (shown once)</p><input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label="Survey link" className={`${input} mt-1 w-full`} /><button type="button" className={`${quiet} mt-2`} onClick={() => void copy(link.url)}>Copy</button></div>}
      {msg && <p role="status" className="text-sm text-muted">{msg}</p>}
      {rows.length > 0 && (
        <table className="w-full text-sm"><thead><tr className="text-left"><th scope="col">Person</th><th scope="col">Sent</th><th scope="col">Reminders</th><th scope="col">Answered</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="border-t border-line/60">
              <td className="py-1.5">{r.name ?? <i className="text-muted">wiped</i>} <span className="text-muted">{r.org}{r.email ? `, ${r.email}` : ""}</span></td>
              <td>{r.sentAt ? fmt(r.sentAt) : "-"}</td><td>{r.reminders}{r.lastReminderAt ? ` (${fmt(r.lastReminderAt)})` : ""}</td><td>{r.respondedAt ? "Yes" : "No"}</td>
              <td className="space-x-1 text-right">{canEdit && !r.respondedAt && r.hasLink && s.status !== "closed" && <>
                {!r.sentAt && <button type="button" className={quiet} onClick={() => void act(() => markInvite(r.id, "sent"))}>Mark sent</button>}
                {r.sentAt && <button type="button" className={quiet} onClick={() => void act(() => markInvite(r.id, "reminded"))}>Mark reminded</button>}
                <button type="button" className={quiet} onClick={() => void act(async () => { setLink({ who: r.name ?? "", url: await relinkInvite(r.id) }); })}>New link</button></>}</td>
            </tr>))}</tbody></table>
      )}
      {canEdit && s.status === "closed" && s.invited > 0 && <button type="button" className={quiet} onClick={() => void act(async () => { const n = await purgeContacts(s.id); setMsg(`Wiped the contact details of ${n} people.`); })}>Wipe contact details</button>}
    </div>
  );
}

function SurveyCard({ s, canEdit, onChanged }: { s: Survey; canEdit: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const act = async (fn: () => Promise<void>) => { setErr(""); try { await fn(); onChanged(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } };
  const r = s.results;
  return (
    <div className={card} data-testid="survey-card">
      <div className="flex flex-wrap items-center gap-3">
        <h4 className="text-base font-bold">{s.title}</h4>
        <span className="rounded-full bg-mist px-2.5 py-0.5 text-xs font-semibold">{KIND_LABEL[s.kind]}, {s.year}</span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.status === "open" ? "bg-sage-tint text-deep-sage" : "bg-mist"}`}>{s.status === "draft" ? "Not open yet" : s.status === "open" ? "Open" : "Closed"}</span>
        <span className="ml-auto text-sm">{r.responses} {r.responses === 1 ? "response" : "responses"}{s.kind !== "exit" ? ` of ${s.invited} invited (${s.sent} sent, ${s.reminders} reminders)` : ""}</span>
        {r.lowResponse && <span className="rounded-full bg-peach-tint px-2.5 py-0.5 text-xs font-semibold text-rose">Low response (under {r.limit})</span>}
      </div>
      {s.kind === "exit" && <p className="mt-1 text-xs text-muted">Students whose semester is {s.finalSemester} or later see this in the app, once, anonymously.</p>}
      {r.responses > 0 && (
        <table className="mt-3 text-sm"><thead><tr className="text-left"><th scope="col" className="pr-4">Outcome</th><th scope="col" className="pr-4">Ratings</th><th scope="col">Mean (1 to 3)</th></tr></thead>
          <tbody>{r.outcomes.map((o) => <tr key={o.code} className="border-t border-line/60"><th scope="row" className="pr-4 text-left">{o.code}</th><td className="pr-4">{o.n}</td><td>{o.mean ?? "-"}</td></tr>)}</tbody></table>
      )}
      {r.comments.length > 0 && <details className="mt-2 text-sm"><summary className="cursor-pointer font-semibold">Comments ({r.comments.length})</summary><ul className="mt-1 list-disc space-y-1 pl-5">{r.comments.map((c, i) => <li key={i}>{c.text}</li>)}</ul></details>}
      <div className="mt-3 flex flex-wrap gap-2">
        {canEdit && s.status !== "open" && s.status === "draft" && <button type="button" className={btn} onClick={() => void act(() => setSurveyStatus(s.id, "open"))}>Open the survey</button>}
        {canEdit && s.status === "open" && <button type="button" className={quiet} onClick={() => void act(() => setSurveyStatus(s.id, "closed"))}>Close the survey</button>}
        {canEdit && s.status === "closed" && <button type="button" className={quiet} onClick={() => void act(() => setSurveyStatus(s.id, "open"))}>Reopen</button>}
        {canEdit && r.responses === 0 && <button type="button" className={quiet} onClick={() => void act(() => deleteSurvey(s.id))}>Remove</button>}
        {s.kind !== "exit" && canEdit && <button type="button" className={quiet} onClick={() => setOpen(!open)}>{open ? "Hide invitations" : "Invitations"}</button>}
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-rose">{err}</p>}
      {open && <InviteList s={s} canEdit={canEdit} onChanged={onChanged} />}
    </div>
  );
}

function NewSurvey({ programme, onDone }: { programme: string; onDone: () => void }) {
  const y = new Date().getMonth() >= 5 ? new Date().getFullYear() : new Date().getFullYear() - 1;
  const [kind, setKind] = useState<SurveyKind>("exit");
  const [year, setYear] = useState(`${y}-${y + 1}`);
  const [title, setTitle] = useState("");
  const [intro, setIntro] = useState("");
  const [sem, setSem] = useState(8);
  const [qs, setQs] = useState(DEFAULT_QUESTIONS.exit.join("\n"));
  const [err, setErr] = useState("");
  return (
    <details className={card}>
      <summary className="cursor-pointer text-base font-bold">New survey</summary>
      <form className="mt-3 space-y-3" onSubmit={async (e) => { e.preventDefault(); setErr(""); try { await createSurvey(programme, kind, year, title || `${KIND_LABEL[kind].split(" (")[0]} ${year}`, intro, kind === "exit" ? sem : null, qs.split("\n").map((x) => x.trim()).filter(Boolean)); onDone(); } catch (x) { setErr(x instanceof Error ? x.message : String(x)); } }}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-bold">Survey<select value={kind} onChange={(e) => { const k = e.target.value as SurveyKind; setKind(k); setQs(DEFAULT_QUESTIONS[k].join("\n")); }} className={`${input} mt-1 block font-normal`}>{(Object.keys(KIND_LABEL) as SurveyKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
          <label className="text-xs font-bold">Academic year<input value={year} onChange={(e) => setYear(e.target.value)} className={`${input} mt-1 block w-32 font-normal`} /></label>
          {kind === "exit" && <label className="text-xs font-bold">Students from semester<input type="number" min={1} max={12} value={sem} onChange={(e) => setSem(Number(e.target.value))} className={`${input} mt-1 block w-24 font-normal`} /></label>}
          <label className="text-xs font-bold">Title<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="optional" className={`${input} mt-1 block w-64 font-normal`} /></label>
        </div>
        <label className="block text-xs font-bold">Introduction shown to the respondent<textarea value={intro} onChange={(e) => setIntro(e.target.value)} maxLength={1500} rows={2} className={`${input} mt-1 block w-full font-normal`} /></label>
        <label className="block text-xs font-bold">Your own questions (one per line, up to 8). Every PO and PSO is rated 1 to 3 as well.<textarea value={qs} onChange={(e) => setQs(e.target.value)} rows={3} className={`${input} mt-1 block w-full font-normal`} /></label>
        <button className={btn}>Create survey</button>
        {err && <p role="alert" className="text-sm text-rose">{err}</p>}
      </form>
    </details>
  );
}

function FeedbackPanel({ programme, canEdit }: { programme: Programme; canEdit: boolean }) {
  const [list, setList] = useState<Feedback[]>([]);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ heldOn: new Date().toISOString().slice(0, 10), forum: "Board of Studies", participants: "", points: "", poCodes: "" });
  const load = useCallback(() => { feedbackOf(programme.id).then(setList).catch((e) => setErr(e.message)); }, [programme.id]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className={`${card} space-y-3`} data-testid="feedback">
      <h3 className="text-base font-bold">Curriculum feedback</h3>
      <p className="text-sm text-muted">Points raised by faculty, industry experts, the Board of Studies or a programme committee. They become candidate gaps in the next step.</p>
      {canEdit && (
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault(); setErr(""); try { await saveFeedback(programme.id, { ...f, poCodes: f.poCodes.split(/[ ,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean) }); setF({ ...f, participants: "", points: "", poCodes: "" }); load(); } catch (x) { setErr(x instanceof Error ? x.message : String(x)); } }}>
          <label className="text-xs font-bold">Date<input type="date" value={f.heldOn} onChange={(e) => setF({ ...f, heldOn: e.target.value })} className={`${input} mt-1 block w-full font-normal`} required /></label>
          <label className="text-xs font-bold">Forum<input value={f.forum} onChange={(e) => setF({ ...f, forum: e.target.value })} maxLength={120} className={`${input} mt-1 block w-full font-normal`} required /></label>
          <label className="text-xs font-bold sm:col-span-2">Participants<input value={f.participants} onChange={(e) => setF({ ...f, participants: e.target.value })} maxLength={600} className={`${input} mt-1 block w-full font-normal`} /></label>
          <label className="text-xs font-bold sm:col-span-2">Points raised<textarea value={f.points} onChange={(e) => setF({ ...f, points: e.target.value })} maxLength={3000} rows={3} className={`${input} mt-1 block w-full font-normal`} required /></label>
          <label className="text-xs font-bold">POs / PSOs concerned (e.g. PO3, PSO1)<input value={f.poCodes} onChange={(e) => setF({ ...f, poCodes: e.target.value })} className={`${input} mt-1 block w-full font-normal`} /></label>
          <div className="self-end"><button className={btn}>Record</button></div>
        </form>
      )}
      {err && <p role="alert" className="text-sm text-rose">{err}</p>}
      <ul className="divide-y divide-line/60 text-sm">{list.map((x) => (
        <li key={x.id} className="py-2"><p className="font-semibold">{fmt(x.heldOn)}, {x.forum}{x.poCodes.length ? <span className="font-normal text-muted"> ({x.poCodes.join(", ")})</span> : null}</p>{x.participants && <p className="text-muted">With {x.participants}</p>}<p className="whitespace-pre-line">{x.points}</p>
          {canEdit && <button type="button" className={`${quiet} mt-1`} onClick={async () => { try { await deleteFeedback(x.id); load(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } }}>Remove</button>}</li>))}</ul>
    </div>
  );
}

export function SurveysSection({ dept, canEdit }: { dept: string; canEdit: boolean }) {
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [pid, setPid] = useState("");
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [error, setError] = useState("");
  useEffect(() => { adminStructure(dept).then((r) => { setProgrammes(r.programmes); setPid(r.programmes[0]?.id ?? ""); }).catch((e) => setError(e.message)); }, [dept]);
  const load = useCallback(() => { if (pid) surveysOf(pid).then(setSurveys).catch((e) => setError(e.message)); }, [pid]);
  useEffect(() => { load(); }, [load]);
  if (programmes.length === 0 && !error) return <Empty>Add a programme with its POs and PSOs under “Institute and structure” first.</Empty>;
  const prog = programmes.find((p) => p.id === pid);
  return (
    <section className="space-y-4" data-testid="surveys-section">
      <label className="text-xs font-bold">Programme<select value={pid} onChange={(e) => setPid(e.target.value)} className={`${input} ml-2 font-normal`}>{programmes.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}</select></label>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {canEdit && pid && <NewSurvey programme={pid} onDone={load} />}
      {surveys.length === 0 ? <Empty>No survey yet. Create the exit, alumni and employer surveys for each year.</Empty> : surveys.map((s) => <SurveyCard key={s.id} s={s} canEdit={canEdit} onChanged={load} />)}
      {prog && <FeedbackPanel programme={prog} canEdit={canEdit} />}
    </section>
  );
}
