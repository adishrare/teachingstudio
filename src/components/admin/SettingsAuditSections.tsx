"use client";

/** Department settings (DA-14) and the audit log (DA-5, IA-12). */
import { useEffect, useState } from "react";
import { AUDIT_LABEL, adminAudit, saveAdminSettings, saveCourseFileSettings, saveFrameworkSettings, type AuditEntry, type Overview } from "@/lib/admin";
import { BAND_NORMS, DEFAULT_BAND_NORMS, DEFAULT_VERB_BANK, VERB_BANK } from "@/lib/assessment-framework";
import { DEFAULT_SECTION_ORDER, SECTION_TITLES } from "@/lib/course-file";
import { Empty, btn, card, fmtTime, input } from "./ui";

const LEVELS = ["1", "2", "3", "4", "5", "6"] as const;
type Norms = NonNullable<Overview["settings"]["band_norms"]>;

/** The department's own verb bank and band norms, and whether course teachers see the speed profiles (3.23, IA-5, DA-18). */
function FrameworkForm({ dept, settings, onSaved }: { dept: string; settings: Overview["settings"]; onSaved: () => void }) {
  const initVerbs = () => Object.fromEntries(LEVELS.map((l) => [l, (settings.verb_bank?.[l] ?? DEFAULT_VERB_BANK[Number(l) as 1]).join(", ")]));
  const initNorms = (): Norms => Object.fromEntries([1, 2, 3, 4, 5].map((y) => [String(y), settings.band_norms?.[String(y)] ?? { locq: DEFAULT_BAND_NORMS[y]!.locq, iocq: DEFAULT_BAND_NORMS[y]!.iocq, hocq: DEFAULT_BAND_NORMS[y]!.hocq }]));
  const [speed, setSpeed] = useState(settings.speed_profiles_visible);
  const [verbs, setVerbs] = useState<Record<string, string>>(initVerbs);
  const [norms, setNorms] = useState<Norms>(initNorms);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setSpeed(settings.speed_profiles_visible); setVerbs(initVerbs()); setNorms(initNorms()); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [settings]);
  void VERB_BANK; void BAND_NORMS;

  const parse = (t: string) => t.split(/[,\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const sameVerbs = LEVELS.every((l) => parse(verbs[l] ?? "").join("|") === DEFAULT_VERB_BANK[Number(l) as 1].join("|"));
  const sameNorms = [1, 2, 3, 4, 5].every((y) => (["locq", "iocq", "hocq"] as const).every((b) => norms[String(y)]![b].join("|") === DEFAULT_BAND_NORMS[y]![b].join("|")));
  const setNorm = (y: number, b: "locq" | "iocq" | "hocq", i: 0 | 1, v: number) =>
    setNorms((n) => ({ ...n, [String(y)]: { ...n[String(y)]!, [b]: i === 0 ? [v, n[String(y)]![b][1]] : [n[String(y)]![b][0], v] } }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveFrameworkSettings(dept, speed, sameVerbs ? null : Object.fromEntries(LEVELS.map((l) => [l, parse(verbs[l] ?? "")])), sameNorms ? null : norms);
      setMsg({ ok: true, text: "Saved. Teachers see the new values the next time they open the app." });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }
  return (
    <form onSubmit={save} className={`${card} max-w-3xl space-y-5`} data-testid="framework-form">
      <div>
        <h3 className="text-base font-bold">Assessment framework and speed profiles</h3>
        <p className="mt-1 text-sm text-muted">Teachers of {dept} read these settings and cannot change them, so every course is measured the same way. Leave a list as it is to keep the standard one.</p>
      </div>
      <label className="flex items-start gap-3 text-sm font-semibold">
        <input type="checkbox" checked={speed} onChange={(e) => setSpeed(e.target.checked)} className="mt-1" />
        <span>Speed and accuracy profiles are visible to course teachers
          <span className="mt-1 block text-xs font-normal text-muted">When off, teachers no longer see the FC, FW, CC and CW profiles of their own course. The profiles stay here, for admins.</span></span>
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Verb bank: the verbs a question may start with, for each Bloom&apos;s level (separate with commas)</legend>
        {LEVELS.map((l) => (
          <label key={l} className="flex items-center gap-3 text-sm">
            <span className="w-16 shrink-0 font-semibold">Level {l}</span>
            <input value={verbs[l] ?? ""} onChange={(e) => setVerbs((v) => ({ ...v, [l]: e.target.value }))} className={`${input} w-full`} aria-label={`Verbs for Bloom's level ${l}`} />
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Band norms: the share of marks (%) each band should carry, by year of study</legend>
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead><tr><th className="pr-3 text-left">Year</th><th className="pr-3 text-left">LOCQ from–to</th><th className="pr-3 text-left">IOCQ from–to</th><th className="text-left">HOCQ from–to</th></tr></thead>
            <tbody>
              {[1, 2, 3, 4, 5].map((y) => (
                <tr key={y}>
                  <td className="py-1 pr-3 font-semibold">{y}</td>
                  {(["locq", "iocq", "hocq"] as const).map((b) => (
                    <td key={b} className="py-1 pr-3">
                      <input type="number" min={0} max={100} value={norms[String(y)]![b][0]} onChange={(e) => setNorm(y, b, 0, Number(e.target.value))} className={`${input} w-16`} aria-label={`Year ${y} ${b} from`} />
                      <span className="mx-1">–</span>
                      <input type="number" min={0} max={100} value={norms[String(y)]![b][1]} onChange={(e) => setNorm(y, b, 1, Number(e.target.value))} className={`${input} w-16`} aria-label={`Year ${y} ${b} to`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </fieldset>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
      <button className={btn}>Save framework settings</button>
    </form>
  );
}

/** The order of the sections in every course file of the department, and the institute's own cover pages (CF-2). */
function CourseFileForm({ dept, settings, onSaved }: { dept: string; settings: Overview["settings"]; onSaved: () => void }) {
  const start = () => {
    const own = settings.course_file_order ?? [];
    return [...own, ...DEFAULT_SECTION_ORDER.filter((x) => !own.includes(x))] as string[];
  };
  const [order, setOrder] = useState<string[]>(start);
  const [covers, setCovers] = useState<{ title: string; text: string }[]>(settings.course_file_covers ?? []);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setOrder(start()); setCovers(settings.course_file_covers ?? []); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [settings]);
  const move = (i: number, d: -1 | 1) => setOrder((o) => { const n = [...o]; const j = i + d; if (j < 0 || j >= n.length) return o; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  const isDefault = order.join("|") === DEFAULT_SECTION_ORDER.join("|");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveCourseFileSettings(dept, isDefault ? null : order, covers.length ? covers : null);
      setMsg({ ok: true, text: "Saved. Course files compiled from now on use this order and these cover pages." });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }
  return (
    <form onSubmit={save} className={`${card} max-w-3xl space-y-5`} data-testid="course-file-form">
      <div>
        <h3 className="text-base font-bold">Course file layout</h3>
        <p className="mt-1 text-sm text-muted">Every teacher of {dept} compiles their course file in this order, with your cover pages in front.</p>
      </div>
      <ol className="space-y-1">
        {order.map((id, i) => (
          <li key={id} className="flex items-center gap-2 text-sm">
            <span className="w-6 text-right text-muted">{i + 1}.</span>
            <span className="flex-1">{SECTION_TITLES[id] ?? id}</span>
            <button type="button" className={btn} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${SECTION_TITLES[id]} up`}>Up</button>
            <button type="button" className={btn} disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${SECTION_TITLES[id]} down`}>Down</button>
          </li>
        ))}
      </ol>
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold">Cover pages (up to 5), printed before the course file</legend>
        {covers.map((c, i) => (
          <div key={i} className="space-y-1 rounded-xl border border-line p-3">
            <input value={c.title} maxLength={120} onChange={(e) => setCovers((l) => l.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} className={`${input} w-full`} aria-label={`Cover page ${i + 1} title`} placeholder="Title" />
            <textarea value={c.text} maxLength={2000} rows={4} onChange={(e) => setCovers((l) => l.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} className={`${input} w-full`} aria-label={`Cover page ${i + 1} text`} placeholder="Text: institute name, department, accreditation line" />
            <button type="button" className="text-xs font-bold text-rose" onClick={() => setCovers((l) => l.filter((_, k) => k !== i))}>Remove this page</button>
          </div>
        ))}
        {covers.length < 5 && <button type="button" className={btn} onClick={() => setCovers((l) => [...l, { title: "", text: "" }])}>Add a cover page</button>}
      </fieldset>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
      <button type="submit" className={btn}>Save</button>
    </form>
  );
}

export function SettingsSection({ dept, settings, onSaved }: { dept: string; settings: Overview["settings"]; onSaved: () => void }) {
  const [slow, setSlow] = useState(settings.slow_percentile);
  const [fast, setFast] = useState(settings.fast_percentile);
  const [min, setMin] = useState(settings.min_subjects);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setSlow(settings.slow_percentile); setFast(settings.fast_percentile); setMin(settings.min_subjects); }, [settings]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await saveAdminSettings(dept, slow, fast, min);
      setMsg({ ok: true, text: "Saved. The lists have been recalculated." });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  }
  return (
    <section className="space-y-4">
      <div><h2 className="text-xl font-bold">Department settings</h2><p className="mt-1 max-w-3xl text-sm text-muted">How slow and fast learners are decided for {dept}. They apply to every course of the department.</p></div>
      <form onSubmit={save} className={`${card} max-w-xl space-y-4`}>
        <label className="block text-sm font-semibold">Slow learner: combined percentile below
          <input type="number" min={1} max={50} value={slow} onChange={(e) => setSlow(Number(e.target.value))} className={`${input} ml-3 w-24`} />
          <span className="mt-1 block text-xs font-normal text-muted">A student who is also below this percentile in two or more subjects is a slow learner.</span>
        </label>
        <label className="block text-sm font-semibold">Fast learner: combined percentile at or above
          <input type="number" min={50} max={99} value={fast} onChange={(e) => setFast(Number(e.target.value))} className={`${input} ml-3 w-24`} />
          <span className="mt-1 block text-xs font-normal text-muted">And no subject below the class median.</span>
        </label>
        <label className="block text-sm font-semibold">Fewest subjects needed to classify a student
          <input type="number" min={1} max={10} value={min} onChange={(e) => setMin(Number(e.target.value))} className={`${input} ml-3 w-24`} />
        </label>
        {msg && <p role={msg.ok ? "status" : "alert"} className={`text-sm font-medium ${msg.ok ? "text-deep-sage" : "text-rose"}`}>{msg.text}</p>}
        <button type="submit" className={btn}>Save</button>
      </form>
      <FrameworkForm dept={dept} settings={settings} onSaved={onSaved} />
      <CourseFileForm dept={dept} settings={settings} onSaved={onSaved} />
      <p className="text-xs text-muted">Sessions end after 30 minutes without activity. Two-step verification is required at every sign-in.</p>
    </section>
  );
}

const describe = (e: AuditEntry) => {
  const d = e.detail as { name?: string; email?: string; role?: string; reason?: string };
  if (e.action === "view_student" || e.action === "view_teacher") return d.name ?? e.subject;
  if (e.action === "appoint" || e.action === "provision") return `${d.email ?? ""} as ${d.role ?? ""}`;
  if (e.action === "refused") return `${e.subject}: ${d.reason ?? ""}`;
  return e.subject;
};

export function AuditSection({ dept }: { dept: string }) {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminAudit(dept).then(setRows).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [dept]);
  return (
    <section className="space-y-4">
      <div><h2 className="text-xl font-bold">Audit log</h2><p className="mt-1 max-w-3xl text-sm text-muted">Who opened which student or teacher, who was appointed or removed, setting changes and refused attempts. Kept for at least one year.</p></div>
      {error && <p role="alert" className="rounded-lg bg-peach-tint p-3 text-sm text-rose">{error}</p>}
      {rows === null ? <p className="text-sm text-muted">Loading…</p> : rows.length === 0 ? <Empty>Nothing recorded yet.</Empty> : (
        <div className={`${card} overflow-x-auto p-0`}>
          <table className="rt w-full text-sm">
            <thead><tr className="border-b border-line text-left text-xs text-muted"><th className="px-4 py-2">When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b border-line last:border-0"><td className="whitespace-nowrap px-4 py-2 text-muted">{fmtTime(r.at)}</td><td>{r.actor}</td><td className={r.action === "refused" ? "font-semibold text-rose" : ""}>{AUDIT_LABEL[r.action] ?? r.action}</td><td className="text-muted">{describe(r)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
