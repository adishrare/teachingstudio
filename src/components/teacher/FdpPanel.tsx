"use client";

/**
 * Faculty Development Programmes (FDP): the teacher's own record of FDPs they took part in (Participation), were
 * invited to speak at (Speaker) or organised (Organized), each with its details and the certificate. The records
 * belong to the teacher alone, not to any course or semester: they live under Teaching profile on the dashboard.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, FileText, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { saveBlob } from "@/lib/material-storage";
import {
  CERTIFICATE_LABEL, KIND_HELP, KIND_LABEL, ORGANIZER_ROLES, SPONSOR_OPTIONS, blankFdp, checkCertificateFile, daysBetween,
  deleteFdp, listFdps, openCertificate, saveFdp, totalDays, validateFdp,
  type FdpInput, type FdpKind, type FdpMode, type FdpRecord,
} from "@/lib/fdp";
import { dangerQuietBtn, inputCls, primaryBtn, quietBtn, secondaryBtn, sectionTitle } from "@/components/course/ui";

const label = "mb-1 block text-xs font-bold";
const fmtDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function FdpPanel({ kind }: { kind: FdpKind }) {
  const [list, setList] = useState<FdpRecord[] | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<{ id?: string; v: FdpInput; existing?: FdpRecord } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await listFdps(kind));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The FDP list could not be loaded.");
      setList([]);
    }
  }, [kind]);

  useEffect(() => {
    setList(null);
    setForm(null);
    setConfirmId(null);
    void load();
  }, [load]);

  const download = async (r: FdpRecord) => {
    try {
      saveBlob(await openCertificate(r), r.certificateName ?? "certificate");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The certificate could not be opened.");
    }
  };
  const remove = async (r: FdpRecord) => {
    try {
      await deleteFdp(r);
      setConfirmId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The FDP could not be deleted.");
    }
  };

  return (
    <section aria-labelledby="fdp-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-muted">Faculty Development Programme</p>
          <h2 id="fdp-title" className={sectionTitle}>{KIND_LABEL[kind]}</h2>
          <p className="mt-0.5 text-sm text-muted">{KIND_HELP[kind]}</p>
        </div>
        {!form && (
          <button type="button" className={primaryBtn} onClick={() => setForm({ v: blankFdp(kind) })}>
            <Plus aria-hidden className="h-4 w-4" /> Add an FDP
          </button>
        )}
      </div>

      {error && <p role="alert" className="rounded-lg bg-peach-tint px-3 py-2 text-sm text-rose">{error}</p>}

      {form && (
        <FdpForm
          key={form.id ?? "new"}
          kind={kind}
          initial={form.v}
          existing={form.existing}
          onCancel={() => setForm(null)}
          onSaved={async () => {
            setForm(null);
            await load();
          }}
          id={form.id}
        />
      )}

      {list === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : list.length === 0 && !form ? (
        <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">
          No FDP recorded here yet. Choose “Add an FDP” to record one with its certificate.
        </p>
      ) : (
        <>
          {list.length > 0 && (
            <p className="text-xs text-muted">{list.length} {list.length === 1 ? "programme" : "programmes"}, {totalDays(list)} days in all</p>
          )}
          <ul className="space-y-3">
            {list.map((r) => (
              <li key={r.id} className="rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-semibold">{r.title}</h3>
                    <p className="text-sm text-muted">
                      {fmtDate(r.startDate)}{r.endDate !== r.startDate ? ` to ${fmtDate(r.endDate)}` : ""} · {r.durationDays} {r.durationDays === 1 ? "day" : "days"}
                      {r.totalHours ? ` · ${r.totalHours} hours` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button type="button" className={quietBtn} onClick={() => setForm({ id: r.id, v: toInput(r), existing: r })}>
                      <Pencil aria-hidden className="h-3.5 w-3.5" /> Edit
                    </button>
                    {confirmId === r.id ? (
                      <>
                        <button type="button" className={dangerQuietBtn} onClick={() => void remove(r)}>Yes, delete</button>
                        <button type="button" className={quietBtn} onClick={() => setConfirmId(null)}>Keep</button>
                      </>
                    ) : (
                      <button type="button" className={dangerQuietBtn} onClick={() => setConfirmId(r.id)}>
                        <Trash2 aria-hidden className="h-3.5 w-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </div>
                <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                  <Item k="Organised by" v={r.organisedBy} />
                  <Item k="Sponsored by" v={r.sponsor} />
                  <Item k={r.mode === "online" ? "Platform" : "Place"} v={`${r.venue} (${r.mode})`} />
                  {kind === "speaker" && <Item k="Topic" v={r.topic} />}
                  {kind === "organized" && <Item k="My role" v={r.myRole} />}
                  {kind === "organized" && r.participantsCount !== null && <Item k="Participants" v={String(r.participantsCount)} />}
                  {r.certificateNumber && <Item k="Certificate no." v={r.certificateNumber} />}
                  {r.notes && <Item k="Notes" v={r.notes} />}
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                  {r.certificatePath ? (
                    <button type="button" className={secondaryBtn} onClick={() => void download(r)}>
                      <Download aria-hidden className="h-4 w-4" /> Certificate: {r.certificateName}
                    </button>
                  ) : (
                    <span className="text-muted">No certificate uploaded. Use Edit to add it.</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Item({ k, v }: { k: string; v: string }) {
  if (!v) return null;
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold text-muted">{k}</dt>
      <dd className="break-words">{v}</dd>
    </div>
  );
}

const toInput = (r: FdpRecord): FdpInput => {
  const { id: _id, certificatePath: _p, certificateName: _n, ...rest } = r;
  void _id; void _p; void _n;
  return rest;
};

function FdpForm({ kind, initial, existing, id, onCancel, onSaved }: {
  kind: FdpKind; initial: FdpInput; existing?: FdpRecord; id?: string; onCancel: () => void; onSaved: () => void | Promise<void>;
}) {
  const [v, setV] = useState<FdpInput>(initial);
  const [daysTouched, setDaysTouched] = useState(Boolean(existing));
  const [file, setFile] = useState<File | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof FdpInput>(k: K, val: FdpInput[K]) => setV((p) => ({ ...p, [k]: val }));
  const setDate = (k: "startDate" | "endDate", val: string) =>
    setV((p) => {
      const next = { ...p, [k]: val };
      const n = daysBetween(next.startDate, next.endDate);
      return !daysTouched && n > 0 ? { ...next, durationDays: n } : next;
    });
  const num = (s: string) => (s.trim() === "" ? null : Number(s));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validateFdp(v);
    if (file) {
      const bad = checkCertificateFile(file);
      if (bad) found.push(bad);
    }
    if (!file && !existing?.certificatePath) found.push(`Upload the ${CERTIFICATE_LABEL[kind].toLowerCase()}.`);
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    try {
      await saveFdp(v, { id, certificate: file, onProgress: setProgress });
      await onSaved();
    } catch (err) {
      setProblems([err instanceof Error ? err.message : "The FDP could not be saved."]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-xl border border-line bg-white p-4 dark:bg-dark-card">
      <h3 className="font-semibold">{id ? "Edit FDP" : `Add an FDP: ${KIND_LABEL[kind].toLowerCase()}`}</h3>

      <div>
        <label htmlFor="fdp-title-in" className={label}>Name of the FDP</label>
        <input id="fdp-title-in" className={`${inputCls} w-full`} value={v.title} maxLength={300} onChange={(e) => set("title", e.target.value)} placeholder="For example: AICTE ATAL FDP on Machine Learning for Engineers" />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="fdp-org" className={label}>{kind === "organized" ? "Organised by (department or body)" : "Organised by (institute or body)"}</label>
          <input id="fdp-org" className={`${inputCls} w-full`} value={v.organisedBy} maxLength={200} onChange={(e) => set("organisedBy", e.target.value)} />
        </div>
        <div>
          <label htmlFor="fdp-sponsor" className={label}>Sponsored by</label>
          <input id="fdp-sponsor" list="fdp-sponsors" className={`${inputCls} w-full`} value={v.sponsor} maxLength={200} onChange={(e) => set("sponsor", e.target.value)} placeholder="Choose or type, for example AICTE ATAL" />
          <datalist id="fdp-sponsors">{SPONSOR_OPTIONS.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
        <div>
          <label htmlFor="fdp-mode" className={label}>Mode</label>
          <select id="fdp-mode" className={`${inputCls} w-full`} value={v.mode} onChange={(e) => set("mode", e.target.value as FdpMode)}>
            <option value="offline">Offline</option>
            <option value="online">Online</option>
            <option value="hybrid">Hybrid</option>
          </select>
        </div>
        <div>
          <label htmlFor="fdp-venue" className={label}>{v.mode === "online" ? "Platform or host institute" : "Place where it took place"}</label>
          <input id="fdp-venue" className={`${inputCls} w-full`} value={v.venue} maxLength={200} onChange={(e) => set("venue", e.target.value)} placeholder={v.mode === "online" ? "For example: Zoom, hosted by NIT Durgapur" : "Institute and city"} />
        </div>
        <div>
          <label htmlFor="fdp-start" className={label}>Start date</label>
          <input id="fdp-start" type="date" className={`${inputCls} w-full`} value={v.startDate} onChange={(e) => setDate("startDate", e.target.value)} />
        </div>
        <div>
          <label htmlFor="fdp-end" className={label}>End date</label>
          <input id="fdp-end" type="date" className={`${inputCls} w-full`} value={v.endDate} min={v.startDate || undefined} onChange={(e) => setDate("endDate", e.target.value)} />
        </div>
        <div>
          <label htmlFor="fdp-days" className={label}>Number of days</label>
          <input id="fdp-days" type="number" min={1} max={366} className={`${inputCls} w-full`} value={v.durationDays} onChange={(e) => { setDaysTouched(true); set("durationDays", Number(e.target.value)); }} />
          <p className="mt-1 text-xs text-muted">Filled in from the dates. Change it if the programme ran on fewer days, for example 5 days spread over two weeks.</p>
        </div>
        <div>
          <label htmlFor="fdp-hours" className={label}>Total hours (if known)</label>
          <input id="fdp-hours" type="number" min={1} className={`${inputCls} w-full`} value={v.totalHours ?? ""} onChange={(e) => set("totalHours", num(e.target.value))} />
        </div>
        {kind === "speaker" && (
          <div className="sm:col-span-2">
            <label htmlFor="fdp-topic" className={label}>Topic or session you took</label>
            <input id="fdp-topic" className={`${inputCls} w-full`} value={v.topic} maxLength={300} onChange={(e) => set("topic", e.target.value)} />
          </div>
        )}
        {kind === "organized" && (
          <>
            <div>
              <label htmlFor="fdp-role" className={label}>My role</label>
              <select id="fdp-role" className={`${inputCls} w-full`} value={v.myRole} onChange={(e) => set("myRole", e.target.value)}>
                <option value="">Choose…</option>
                {ORGANIZER_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="fdp-count" className={label}>Number of participants (if known)</label>
              <input id="fdp-count" type="number" min={0} className={`${inputCls} w-full`} value={v.participantsCount ?? ""} onChange={(e) => set("participantsCount", num(e.target.value))} />
            </div>
          </>
        )}
        <div>
          <label htmlFor="fdp-cert-no" className={label}>Certificate number (if any)</label>
          <input id="fdp-cert-no" className={`${inputCls} w-full`} value={v.certificateNumber} maxLength={100} onChange={(e) => set("certificateNumber", e.target.value)} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="fdp-notes" className={label}>Notes (optional)</label>
          <textarea id="fdp-notes" rows={2} className={`${inputCls} w-full`} value={v.notes} maxLength={1000} onChange={(e) => set("notes", e.target.value)} />
        </div>
      </div>

      <div className="rounded-lg border border-dashed border-line p-3">
        <p className={label}>{CERTIFICATE_LABEL[kind]}</p>
        <input
          ref={fileRef}
          id="fdp-file"
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          className="sr-only"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={secondaryBtn} onClick={() => fileRef.current?.click()}>
            <Upload aria-hidden className="h-4 w-4" /> Browse…
          </button>
          <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
            <FileText aria-hidden className="h-4 w-4 shrink-0" />
            <span className="truncate">{file ? file.name : existing?.certificateName ? `${existing.certificateName} (current)` : "No file chosen"}</span>
          </span>
        </div>
        <p className="mt-1 text-xs text-muted">PDF, JPG or PNG, up to 5 MB.{existing?.certificatePath ? " Choose a new file only to replace the current one." : ""}</p>
        {busy && file && <progress className="mt-2 w-full" value={progress} max={1} aria-label="Upload progress" />}
      </div>

      {problems.length > 0 && (
        <ul role="alert" className="list-disc space-y-0.5 rounded-lg bg-peach-tint py-2 pl-7 pr-3 text-sm text-rose">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}

      <div className="flex gap-2">
        <button type="submit" className={primaryBtn} disabled={busy}>{busy ? "Saving…" : id ? "Save changes" : "Save FDP"}</button>
        <button type="button" className={secondaryBtn} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}
