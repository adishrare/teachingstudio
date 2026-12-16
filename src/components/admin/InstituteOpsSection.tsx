"use client";

/** Institute operations (institute admin): AI allowance and queue (IA-7), free-limit dashboard (IA-11, FL-9) and faculty forum administration (IA-8). */
import { useCallback, useEffect, useState } from "react";
import { aiOverview, facultyAct, facultyPosts, freeLimits, limitLevel, saveAiAllowance, saveFreeLimit, type AiOverview, type FacultyPost, type FreeLimit } from "@/lib/admin";
import { btn, card, input, quiet } from "./ui";

const LEVEL = { ok: "bg-sage-tint text-deep-sage", warn: "bg-sand/50 text-clay", high: "bg-peach-tint text-rose", unknown: "bg-mist text-muted" } as const;
const LEVEL_TEXT = { ok: "Within limit", warn: "Above 70%", high: "Above 90%", unknown: "Not set" } as const;

function Allowance({ fail }: { fail: (e: unknown) => void }) {
  const [o, setO] = useState<AiOverview | null>(null);
  const [share, setShare] = useState("");
  const load = useCallback(() => { aiOverview().then((r) => { setO(r); setShare(String(r.share)); }).catch(fail); }, [fail]);
  useEffect(() => { load(); }, [load]);
  if (!o) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <div className={`${card} space-y-3`}>
      <h3 className="font-bold">AI allowance</h3>
      <p className="text-sm text-muted">Each teacher gets a daily share of AI calls so that one heavy user cannot use all of it. Repeated requests answered from the cache are not counted. The day runs on India time.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-bold">Calls per teacher per day<input type="number" min={1} value={share} onChange={(e) => setShare(e.target.value)} className={`${input} mt-1 block w-28 font-normal`} /></label>
        <button type="button" className={btn} onClick={async () => { try { await saveAiAllowance(Number(share)); load(); } catch (e) { fail(e); } }}>Save</button>
      </div>
      <p className="text-sm">Today: {Object.entries(o.providersToday).map(([k, v]) => <span key={k} className="mr-3"><b>{k}</b> {v}</span>)}{Object.keys(o.providersToday).length === 0 && "no AI calls yet"}</p>
      {o.teachers.length > 0 && (
        <table className="rt w-full text-left text-sm">
          <thead><tr className="text-xs text-muted"><th className="py-1">Teacher</th><th>Department</th><th>Today</th><th>Last 7 days</th></tr></thead>
          <tbody>{o.teachers.map((t) => <tr key={t.id}><td className="py-1">{t.name}</td><td>{t.department ?? ""}</td><td className={t.over ? "font-bold text-rose" : ""}>{t.today} of {o.share}{t.over ? " (share used)" : ""}</td><td>{t.week}</td></tr>)}</tbody>
        </table>
      )}
      <p className="text-xs text-muted">The queue of waiting AI jobs is not recorded yet, so it is not shown here.</p>
    </div>
  );
}

function Limits({ fail }: { fail: (e: unknown) => void }) {
  const [items, setItems] = useState<FreeLimit[] | null>(null);
  const [edit, setEdit] = useState<Record<string, { limit: string; used: string }>>({});
  const load = useCallback(() => { freeLimits().then(setItems).catch(fail); }, [fail]);
  useEffect(() => { load(); }, [load]);
  if (!items) return <p className="text-sm text-muted">Loading…</p>;
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  return (
    <div className={`${card} space-y-3`}>
      <h3 className="font-bold">Free-service limits</h3>
      <p className="text-sm text-muted">Database size and AI calls are read automatically. For the others, enter the figure from the provider&apos;s usage page. Amber from 70%, red from 90%. Email alerts are not sent yet.</p>
      <ul className="space-y-2">
        {items.map((f) => {
          const lv = limitLevel(f.used, f.limit);
          const e = edit[f.service] ?? { limit: f.limit == null ? "" : String(f.limit), used: f.used == null ? "" : String(f.used) };
          return (
            <li key={f.service} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="w-56 font-semibold">{f.label}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${LEVEL[lv]}`}>{LEVEL_TEXT[lv]}</span>
              <label className="text-xs">Used {f.auto ? <b className="ml-1 tabular-nums">{f.used ?? "–"}</b> : <input type="number" min={0} aria-label={`${f.label} used`} value={e.used} onChange={(ev) => setEdit({ ...edit, [f.service]: { ...e, used: ev.target.value } })} className={`${input} ml-1 w-24`} />} {f.unit}</label>
              <label className="text-xs">Limit <input type="number" min={0} aria-label={`${f.label} limit`} value={e.limit} onChange={(ev) => setEdit({ ...edit, [f.service]: { ...e, limit: ev.target.value } })} className={`${input} ml-1 w-24`} /></label>
              <button type="button" className={quiet} onClick={async () => { try { await saveFreeLimit(f.service, num(e.limit), num(e.used)); setEdit({}); load(); } catch (x) { fail(x); } }}>Save</button>
              {!f.auto && f.enteredAt && <span className="text-xs text-muted">entered {new Date(f.enteredAt).toLocaleDateString("en-IN")}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Faculty({ fail }: { fail: (e: unknown) => void }) {
  const [posts, setPosts] = useState<FacultyPost[] | null>(null);
  const load = useCallback(() => { facultyPosts().then(setPosts).catch(fail); }, [fail]);
  useEffect(() => { load(); }, [load]);
  const act = async (id: string, a: Parameters<typeof facultyAct>[1]) => { try { await facultyAct(id, a); load(); } catch (e) { fail(e); } };
  if (!posts) return <p className="text-sm text-muted">Loading…</p>;
  return (
    <div className={`${card} space-y-3`}>
      <h3 className="font-bold">Faculty forum</h3>
      <p className="text-sm text-muted">Posts sent to all faculty. Private and targeted messages are not shown here. Deleting a post is recorded.</p>
      {posts.length === 0 ? <p className="text-sm text-muted">No posts to all faculty yet.</p> : (
        <ul className="space-y-2">
          {posts.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-mist p-3 text-sm">
              <span className="min-w-0 flex-1"><b>{p.title}</b><span className="block text-xs text-muted">{p.author} · {p.replies} repl{p.replies === 1 ? "y" : "ies"}{p.reports > 0 ? ` · ${p.reports} report${p.reports === 1 ? "" : "s"}` : ""}{p.pinned ? " · pinned" : ""}{p.locked ? " · locked" : ""}</span></span>
              <button type="button" className={quiet} onClick={() => act(p.id, p.pinned ? "unpin" : "pin")}>{p.pinned ? "Unpin" : "Pin"}</button>
              <button type="button" className={quiet} onClick={() => act(p.id, p.locked ? "unlock" : "lock")}>{p.locked ? "Unlock" : "Lock"}</button>
              <button type="button" className={quiet} onClick={() => { if (window.confirm(`Delete “${p.title}” and its replies? This is recorded and cannot be undone.`)) void act(p.id, "delete"); }}>Delete</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function InstituteOpsSection() {
  const [error, setError] = useState("");
  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  return (
    <section className="space-y-4">
      <div><h2 className="text-xl font-bold">AI, limits and faculty forum</h2></div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      <Allowance fail={fail} />
      <Limits fail={fail} />
      <Faculty fail={fail} />
    </section>
  );
}
